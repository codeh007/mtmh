import assert from "node:assert/strict";
import test from "node:test";
import {
	applyPatch,
	type Bundle,
	type Profile,
	plan,
	validatePlugin,
} from "../src/plugins.ts";

const name = "@team/notes";
const bundle = {
	name,
	rowId: name,
	version: "1.2.0",
	digest: "a".repeat(64),
	settings: { title: "Notes", pinned: false },
};
const spec = `${name}@1.2.0`;
const notes = { ...bundle, rowId: "welcome" };
const row = { id: notes.rowId, name, digest: notes.digest };

async function rpc(
	method: string,
	args: object,
	profile: Profile = { revision: 0, installed: {} },
	catalog: readonly Bundle[] = [bundle],
	endpoint = method,
	unavailable?: ReadonlyMap<string, string>,
) {
	const request = new Request(`https://site.test/api/${endpoint}`, {
		method: "POST",
		headers: { "content-type": "application/json; charset=utf-8" },
		body: JSON.stringify({
			type: "client-request",
			rpcId: "rpc-1",
			method,
			payload: { args },
		}),
	});
	const { response, next } = await plan(
		request,
		catalog,
		profile,
		true,
		unavailable,
	);
	assert.equal(response.status, 200);
	const reply = await response.json();
	assert.partialDeepStrictEqual(reply, {
		type: "server-response",
		rpcId: "rpc-1",
	});
	assert.ok(reply && typeof reply === "object" && "result" in reply);
	return { result: reply.result, next };
}

test("a patch updates defaults without undoing a manager's switch or reinstalling the plugin", async () => {
	const first = applyPatch(
		{ revision: 4, installed: {} },
		[{ ...row, config: { title: "A" } }],
		[notes],
	);
	const disabled = await rpc(
		"pluginManager/setPluginEnabled",
		{ id: row.id, enabled: false },
		first,
		[notes],
	);
	assert.ok(disabled.next);
	const second = applyPatch(
		{ ...disabled.next, revision: 6 },
		[{ ...row, config: { title: "B" } }],
		[notes],
	);
	assert.partialDeepStrictEqual(second.installed[name], {
		enabled: false,
		generation: 4,
		patch: { config: { title: "B" } },
	});
	assert.equal(first.installed[name].enabled, true);
	assert.deepEqual(first.installed[name].patch?.config, { title: "A" });
	const enabled = await rpc(
		"pluginManager/setBundleEnabled",
		{ name, enabled: true },
		second,
		[notes],
	);
	assert.ok(enabled.next);
	const latest = applyPatch(
		enabled.next,
		[{ ...row, disabled: true }],
		[notes],
	);
	assert.equal(latest.installed[name].enabled, true);
	assert.equal(latest.installed[name].patch?.config, undefined);
	const removed = await rpc("pluginManager/removeBundle", { name }, latest, [
		notes,
	]);
	assert.deepEqual(removed.next?.installed, {});
});

test("an untouched pin follows patch switches, but only a new artifact gets a new generation", () => {
	const first = applyPatch(
		{ revision: 2, installed: {} },
		[{ ...row, disabled: true }],
		[notes],
	);
	assert.equal(first.installed[name].enabled, false);
	const second = applyPatch({ ...first, revision: 3 }, [row], [notes]);
	assert.partialDeepStrictEqual(second.installed[name], {
		enabled: true,
		generation: 2,
	});
	const next = { ...notes, digest: "b".repeat(64), version: "2.0.0" };
	const updated = applyPatch(
		{ ...second, revision: 4 },
		[{ ...row, digest: next.digest }],
		[next],
	);
	assert.partialDeepStrictEqual(updated.installed[name], {
		generation: 4,
		digest: next.digest,
	});
});

test("a complete patch orders its rows before manual pins and drops only omitted site rows", async () => {
	const manual = {
		...bundle,
		name: "local",
		rowId: "tools",
		digest: "c".repeat(64),
	};
	const numeric = {
		...bundle,
		name: "2",
		rowId: "second",
		digest: "b".repeat(64),
	};
	const catalog = [manual, numeric, notes];
	const local = { digest: manual.digest, enabled: true, generation: 1 };
	const current = { revision: 5, installed: { local } };
	const rows = [
		row,
		{ id: numeric.rowId, name: numeric.name, digest: numeric.digest },
	];
	const seeded = applyPatch(current, rows, catalog);
	const list = await rpc("pluginManager/listPlugins", {}, seeded, catalog);
	assert.partialDeepStrictEqual(list.result, {
		value: [
			{ entryId: "welcome" },
			{ entryId: "second" },
			{ entryId: "tools" },
		],
	});
	assert.deepEqual(applyPatch(seeded, [], []), current);
});

test("a matching manual install takes its template position without giving up its switch or ownership", async () => {
	const local = {
		revision: 5,
		installed: {
			[name]: { digest: notes.digest, enabled: false, generation: 1 },
		},
	};
	const tools = {
		...bundle,
		name: "tools",
		rowId: "tools",
		digest: "b".repeat(64),
	};
	const catalog = [tools, notes];
	const rows = [
		{ ...row, config: { pinned: false, title: "Notes" } },
		{ name: tools.name, id: tools.rowId, digest: tools.digest },
	];
	const seeded = applyPatch(local, rows, catalog);
	assert.equal(seeded.installed[name].enabled, false);
	assert.deepEqual(applyPatch(seeded, [], []), local);
	const enabled = await rpc(
		"pluginManager/setBundleEnabled",
		{ name, enabled: true },
		seeded,
		catalog,
	);
	assert.ok(enabled.next);
	const refreshed = applyPatch(
		enabled.next,
		[{ ...row, disabled: true }, rows[1]],
		catalog,
	);
	const list = await rpc("pluginManager/listPlugins", {}, refreshed, catalog);
	assert.partialDeepStrictEqual(list.result, {
		value: [{ entryId: "welcome" }, { entryId: "tools" }],
	});
	assert.deepEqual(applyPatch(refreshed, [], []).installed, {
		[name]: { ...local.installed[name], enabled: true },
	});
	assert.throws(() => applyPatch(local, [row, row], catalog), /conflict/i);
	assert.throws(
		() =>
			applyPatch(seeded, [{ ...row, config: { title: "Changed" } }], catalog),
		/conflict.*config|config.*conflict/i,
	);
});

test("disabled rows cannot take over a manual pin, reuse a row or duplicate a package", () => {
	const existing = {
		revision: 2,
		installed: {
			[name]: { digest: notes.digest, enabled: false, generation: 1 },
		},
	};
	for (const [other, id] of [
		[name, "another"],
		["other", row.id],
		[row.id, "another"],
		["other", name],
	]) {
		const conflict = {
			...bundle,
			name: other,
			rowId: id,
			digest: "b".repeat(64),
		};
		const rows = [{ id, name: other, digest: conflict.digest, disabled: true }];
		const catalog = [notes, conflict];
		assert.throws(() => applyPatch(existing, rows, catalog), /conflict/i);
		assert.throws(
			() => applyPatch({ revision: 1, installed: {} }, [row, ...rows], catalog),
			/conflict/i,
		);
	}
});

test("a patch selects an exact ordinary artifact and accepts only flat configuration", () => {
	const current = { revision: 1, installed: {} };
	for (const item of [
		{ ...notes, rowId: "other" },
		{ ...notes, name: "other" },
		{ ...notes, digest: "b".repeat(64) },
		{ ...notes, authority: "c".repeat(64) },
	]) {
		assert.throws(() => applyPatch(current, [row], [item]));
	}
	assert.throws(
		() =>
			applyPatch(current, [{ ...row, config: { number: Infinity } }], [notes]),
		/settings/i,
	);
});

test("the manager enables a disabled pin even after a new publication", async () => {
	const inspected = await rpc("pluginManager/inspect", {
		spec,
		options: { registry: null },
	});
	assert.partialDeepStrictEqual(inspected.result, {
		ok: true,
		value: { status: "accepted", name, bundle: true },
	});
	const install = await rpc("pluginManager/installBundle", {
		spec,
		options: { enabled: false, requestId: "dialog" },
	});
	assert.partialDeepStrictEqual(install.result, {
		ok: true,
		value: { bundle: name, version: "1.2.0", enabled: false },
	});
	assert.ok(install.next);
	const catalog = [
		{ ...bundle, version: "2.0.0", digest: "b".repeat(64) },
		bundle,
	];
	const enabled = await rpc(
		"pluginManager/setBundleEnabled",
		{ name, enabled: true },
		install.next,
		catalog,
	);
	assert.ok(enabled.next);
	assert.equal(install.next.installed[name].enabled, false);
	assert.partialDeepStrictEqual(enabled.next.installed[name], {
		digest: bundle.digest,
		enabled: true,
	});
	const list = await rpc(
		"pluginManager/listBundles",
		{ options: { names: [name] } },
		enabled.next,
		catalog,
	);
	assert.partialDeepStrictEqual(list.result, {
		ok: true,
		value: [
			{
				name,
				version: "1.2.0",
				enabled: true,
				removable: true,
				rows: [{ entryId: name }],
			},
		],
	});
	const plugins = await rpc(
		"pluginManager/listPlugins",
		{},
		enabled.next,
		catalog,
	);
	assert.partialDeepStrictEqual(plugins.result, {
		ok: true,
		value: [{ entryId: name, fiberPhase: "active" }],
	});
});

test("only the mounted row can switch its pinned package off", async () => {
	const rowId = "welcome";
	const catalog = [
		{ ...bundle, rowId },
		{ ...bundle, rowId: "future", version: "2.0.0", digest: "b".repeat(64) },
	];
	const { next } = await rpc(
		"pluginManager/installBundle",
		{ spec },
		undefined,
		catalog,
	);
	assert.ok(next);
	const call = (method: string, args = {}) =>
		rpc(`pluginManager/${method}`, args, next, catalog);
	const row = { moduleName: name, rowId };
	assert.partialDeepStrictEqual((await call("listBundles")).result, {
		value: [{ name, rows: [{ ...row, entryId: rowId }] }],
	});
	const entries = [
		{ entryId: rowId, moduleName: name, patchId: rowId, enabled: true },
	];
	assert.partialDeepStrictEqual((await call("listPlugins")).result, {
		value: entries,
	});
	const inventory = await rpc("pluginInventory/list", {}, next, catalog);
	assert.partialDeepStrictEqual(inventory.result, { value: { entries } });
	for (const id of [name, "future"])
		assert.equal(
			(await call("setPluginEnabled", { id, enabled: false })).next,
			undefined,
		);
	const disabled = await call("setPluginEnabled", {
		id: rowId,
		enabled: false,
	});
	assert.ok(disabled.next);
	assert.partialDeepStrictEqual(disabled.result, {
		value: { target: rowId, enabled: false },
	});
	assert.deepEqual(disabled.next.installed, {
		[name]: { digest: bundle.digest, enabled: false, generation: 1 },
	});
	const list = await rpc(
		"pluginManager/listBundles",
		{},
		disabled.next,
		catalog,
	);
	assert.deepEqual(
		(list.result as { value: { rows: unknown[] }[] }).value[0].rows,
		[row],
	);
	const plugins = await rpc(
		"pluginManager/listPlugins",
		{},
		disabled.next,
		catalog,
	);
	assert.deepEqual(plugins.result, { ok: true, value: [] });
	const stale = await rpc(
		"pluginManager/setPluginEnabled",
		{ id: rowId, enabled: true },
		disabled.next,
		catalog,
	);
	assert.equal(stale.next, undefined);
	const restored = await rpc(
		"pluginManager/setBundleEnabled",
		{ name, enabled: true },
		disabled.next,
		catalog,
	);
	assert.deepEqual(restored.next?.installed, next.installed);
});

test("an ambiguous entry id cannot select the first matching pin", async () => {
	const catalog = [
		{ ...bundle, rowId: "welcome" },
		{ ...bundle, rowId: "welcome", name: "other", digest: "b".repeat(64) },
	];
	const installed = Object.fromEntries(
		catalog.map(({ name, digest }, i) => [
			name,
			{ digest, enabled: true, generation: i + 1 },
		]),
	);
	const attempt = await rpc(
		"pluginManager/setPluginEnabled",
		{ id: "welcome", enabled: false },
		{ revision: 2, installed },
		catalog,
	);
	assert.equal(attempt.next, undefined);
});

test("an installed package reserves its name and row even when disabled", async () => {
	const owner = { ...bundle, rowId: "welcome" };
	const { next } = await rpc(
		"pluginManager/installBundle",
		{ spec, options: { enabled: false } },
		undefined,
		[owner],
	);
	assert.ok(next);
	for (const [other, rowId] of [
		["other", "welcome"],
		["other", name],
		["welcome", "other"],
	]) {
		const conflict = { ...bundle, name: other, rowId, digest: "b".repeat(64) };
		const args = { spec: `${other}@${bundle.version}` };
		const check = await rpc("pluginManager/inspect", args, next, [
			owner,
			conflict,
		]);
		assert.partialDeepStrictEqual(check.result, {
			value: { status: "refused", problem: "invalid-spec" },
		});
		const attempt = await rpc("pluginManager/installBundle", args, next, [
			owner,
			conflict,
		]);
		assert.equal(attempt.next, undefined);
		assert.partialDeepStrictEqual(attempt.result, {
			value: { application: "failed", error: { code: "invalid-spec" } },
		});
	}
});

test("manually selecting an authority isolates the claim from visitor installations", async () => {
	const provider = {
		name: "identity",
		rowId: "identity",
		version: "1.0.0",
		digest: "b".repeat(64),
		authority: "c".repeat(64),
	};
	const catalog = [notes, provider];
	const visitor = {
		revision: 3,
		brand: false,
		installed: {
			[name]: { digest: notes.digest, generation: 2, enabled: true },
		},
	};
	for (const enabled of [false, true]) {
		const { next } = await rpc(
			"pluginManager/installBundle",
			{
				spec: "identity@1.0.0",
				options: { enabled, requestId: "public" },
			},
			visitor,
			catalog,
		);
		assert.ok(next);
		const selected = enabled
			? next
			: (
					await rpc(
						"pluginManager/setBundleEnabled",
						{ name: provider.name, enabled: true },
						next,
						catalog,
					)
				).next;
		assert.deepEqual(selected, {
			revision: enabled ? 4 : 5,
			brand: false,
			authority: { name: provider.name, active: false },
			installed: {
				identity: { digest: provider.digest, generation: 4, enabled: true },
			},
		});
	}
});

test("an authority cannot take a Loader row when replacing its own package", () => {
	const authority = {
		name,
		rowId: name,
		version: "2.0.0",
		authority: "b".repeat(64),
	};
	validatePlugin(authority, new Set());
	const replacement = { ...authority, rowId: "welcome" };
	assert.throws(() => validatePlugin(replacement, new Set()), /row/i);
});

test("reserved and malformed row ids are not installable", () => {
	for (const rowId of [
		"",
		" ",
		"a:b",
		"a#b",
		"__proto__",
		"constructor",
		"react",
		"@deepseek-ai/dsh-settings",
		"llm-pi-ai",
	]) {
		const plugin = { ...bundle, rowId };
		assert.throws(() => validatePlugin(plugin, new Set(["llm-pi-ai"])), /row/i);
	}
});

test("install cannot bypass the catalog or override the source or approved build policy", async () => {
	for (const args of [
		{ spec: "https://example.org/plugin.tgz" },
		{ spec: `${name}@latest` },
		{ spec: `${name}@2.0.0` },
		{ spec, options: { registry: "https://example.org" } },
		{ spec, options: { approvedBuilds: [name] } },
		{ spec, options: { expected: { name, version: "2.0.0" } } },
	]) {
		const attempt = await rpc("pluginManager/installBundle", args);
		assert.equal(attempt.next, undefined);
		assert.partialDeepStrictEqual(attempt.result, {
			ok: true,
			value: { application: "failed", changed: false },
		});
	}
});

test("a mismatched request method never executes a mutation", async () => {
	const attempt = await rpc(
		"pluginManager/installBundle",
		{ spec },
		undefined,
		[bundle],
		"pluginManager/listBundles",
	);
	assert.equal(attempt.next, undefined);
	assert.partialDeepStrictEqual(attempt.result, {
		ok: false,
		error: { code: "gateway/bad-request" },
	});
});

test("only an unavailable exact release gets its catalog diagnostic", async () => {
	const old = `${name}@1.0.0`;
	const reason = "Requires a different DSH version";
	const unavailable = new Map([
		[spec, "Incompatible plugin artifact"],
		[old, reason],
	]);
	const check = (method: string, spec: string) =>
		rpc(method, { spec }, undefined, [bundle], method, unavailable);
	const inspect = await check("pluginManager/inspect", old);
	assert.partialDeepStrictEqual(inspect.result, {
		ok: true,
		value: { status: "refused", reason },
	});
	const install = await check("pluginManager/installBundle", old);
	assert.equal(install.next, undefined);
	assert.partialDeepStrictEqual(install.result, {
		ok: true,
		value: {
			changed: false,
			application: "failed",
			error: { diagnostic: reason },
		},
	});
	assert.ok((await check("pluginManager/installBundle", spec)).next);
});
