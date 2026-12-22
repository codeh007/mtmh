import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { applyPatch } from "../src/plugins.ts";
import type { Catalog, Manifest } from "../src/release.ts";

const distribution = registerHooks({
	resolve(specifier, context, next) {
		if (specifier !== "./distribution.js") return next(specifier, context);
		const source = `export const unbranded={rev:"plain",entries:[],batches:[],release:{version:"1.0.0"}},graph={...unbranded,rev:"official",entries:[{id:"ui-brand-official"}]},reserved=[],template="";`;
		return {
			shortCircuit: true,
			url: `data:text/javascript,${encodeURIComponent(source)}`,
		};
	},
});
const {
	checkArtifact,
	ClientDependencyError,
	compose,
	permissions,
	prepareProfile,
} = await import("../src/release.ts");
distribution.deregister();

const empty = { revision: 1, installed: {}, brand: false };

function candidates() {
	const files = new Map<string, ArrayBuffer>();
	const put = (text: string) => {
		const id = hash("sha256", text);
		files.set(id, new TextEncoder().encode(text).buffer);
		return id;
	};
	const unavailable = () =>
		assert.fail("Only candidate files are available before approval");
	const catalog: Catalog = {
		get: async (id) => files.get(id) ?? null,
		list: unavailable,
		current: unavailable,
		commit: unavailable,
		confirm: unavailable,
	};
	const plugin = (name: string, fields: Partial<Manifest> = {}) => {
		const manifest = {
			name,
			version: "2.0.0",
			dsh: "1.0.0",
			actions: [],
			host: put("export function apply(){}"),
			client: put(`window.__ModuleLoader__.load({id:"${name}",factory(){}});`),
			...fields,
		};
		return {
			id: fields.rowId ?? name,
			name,
			digest: put(JSON.stringify(manifest)),
		};
	};
	return { catalog, put, plugin };
}

test("first protection stages only approved ordinary rows and never inherits the public installation", async () => {
	const { catalog, put, plugin } = candidates();
	const identity = plugin("identity", {
		authority: put("export class Authority {}"),
	});
	const notes = {
		...plugin("notes", { rowId: "welcome" }),
		config: { title: "Reviewed" },
	};
	const tools = { ...plugin("tools"), disabled: true };
	const visitor = {
		revision: 7,
		brand: false,
		installed: {
			notes: { digest: "f".repeat(64), generation: 2, enabled: false },
		},
		lastInstall: { requestId: "public", spec: "notes@1.0.0", result: {} },
	};
	const selected = { ...notes, source: "https://example.org/notes.json" };
	const staged = await prepareProfile(catalog, visitor, [
		selected,
		identity,
		tools,
	]);
	assert.deepEqual(staged, {
		revision: 7,
		brand: false,
		authority: { name: "identity", active: false },
		installed: {
			identity: { digest: identity.digest, generation: 7, enabled: true },
		},
		pending: [notes, tools],
	});
	assert.deepEqual(
		(await compose(catalog, staged)).graph.entries.map(({ id }) => id),
		["identity"],
	);
	await assert.rejects(prepareProfile(catalog, staged, []), /pending/i);
	const { pending, ...base } = staged;
	assert.ok(pending);
	const claimed = {
		...base,
		revision: 9,
		protectedOrigin: "https://site.test",
		authority: { name: "identity", active: true },
	};
	await assert.rejects(
		prepareProfile(catalog, { ...claimed, pending }, [identity]),
		/pending/i,
	);
	const delivered = await prepareProfile(catalog, claimed, pending);
	assert.partialDeepStrictEqual(delivered.installed, {
		notes: { generation: 9, enabled: true, patch: { config: notes.config } },
		tools: { generation: 9, enabled: false },
	});
	assert.deepEqual(
		await prepareProfile(catalog, delivered, [identity, notes, tools]),
		delivered,
	);
	assert.deepEqual(await prepareProfile(catalog, delivered, []), claimed);
	const replacement = plugin("identity", {
		authority: put("export class Authority {}"),
		version: "3.0.0",
	});
	await assert.rejects(
		prepareProfile(catalog, delivered, [replacement]),
		/authority/i,
	);
});

test("only one matching, enabled, unconfigured authority with its own intact module can be selected", async () => {
	const { catalog, put, plugin } = candidates();
	const authority = put("export class Authority {}");
	const identity = plugin("identity", { authority });
	const single = await prepareProfile(catalog, empty, [identity]);
	assert.equal(single.pending, undefined);
	assert.deepEqual(single.authority, { name: "identity", active: false });
	const notes = plugin("notes");
	const selected = {
		...single,
		lastInstall: { requestId: "visitor", spec: "identity@2.0.0", result: {} },
	};
	assert.deepEqual(await prepareProfile(catalog, selected, [notes]), {
		...single,
		pending: [notes],
	});
	for (const rows of [
		[identity, plugin("other", { authority })],
		[{ ...identity, name: "other" }],
		[{ ...identity, id: "alias" }],
		[{ ...identity, config: {} }],
		[{ ...identity, disabled: true }],
		[plugin("identity", { authority, settings: { mode: "unsafe" } })],
	])
		await assert.rejects(
			prepareProfile(catalog, empty, rows),
			/authority|incompatible/i,
		);
	await assert.rejects(
		prepareProfile(catalog, empty, [
			plugin("identity", { authority: "a".repeat(64) }),
		]),
		/artifact/i,
	);
	await assert.rejects(
		prepareProfile(catalog, empty, [
			plugin("identity", { authority: put("export default {}") }),
		]),
		/authority/i,
	);
	await assert.rejects(
		prepareProfile(catalog, empty, [
			identity,
			plugin("notes", { rowId: "identity" }),
		]),
		/conflict/i,
	);
	await assert.rejects(
		prepareProfile(catalog, empty, [
			identity,
			{ ...plugin("notes"), config: { invalid: NaN } },
		]),
		/settings/i,
	);
});

test("disabled candidates require intact, compatible modules but do not join the running graph", async () => {
	const { catalog, put, plugin } = candidates();
	const trial = (fields: Partial<Manifest>) =>
		prepareProfile(catalog, empty, [
			{
				...plugin("notes", {
					host: put('throw new Error("disabled"); export function apply(){}'),
					...fields,
				}),
				disabled: true,
			},
		]);
	await assert.rejects(trial({ host: "a".repeat(64) }), /artifact/);
	await assert.rejects(trial({ client: "b".repeat(64) }), /artifact/);
	await assert.rejects(
		trial({ host: put('import "missing"; export function apply(){}') }),
		/Host dependency/,
	);
	await assert.rejects(
		trial({
			client: put('window.__ModuleLoader__.load({id:"other",factory(){}});'),
		}),
		/registration/,
	);
	await assert.rejects(trial({ inject: ["./invalid"] }), /inject/);
	await assert.rejects(trial({ external: ["../invalid/client"] }), /external/);
	const next = await trial({ inject: ["missing"] });
	const release = await compose(catalog, next);
	assert.deepEqual(release.graph.entries, []);
	assert.deepEqual(Object.keys(await release.modules()), ["extensions.js"]);
	const notes = { ...next.installed.notes, enabled: true };
	await assert.rejects(
		compose(catalog, { ...next, installed: { notes } }),
		(error) =>
			error instanceof ClientDependencyError &&
			/notes.*missing/.test(error.message),
	);
	await assert.rejects(
		checkArtifact(
			catalog,
			plugin("missing", { client: "a".repeat(64) }).digest,
		),
		/artifact/,
	);
});

test("enabled clients load in dependency order and a disabled or missing provider blocks the target", async () => {
	const { catalog, put, plugin } = candidates();
	const notes = plugin("notes", { inject: ["tools"] });
	const tools = plugin("tools", {
		external: ["react", "react/jsx-runtime", "@site/menu/client", "sidebar"],
	});
	const menu = plugin("@site/menu", { rowId: "navigation" });
	const sidebar = plugin("sidebar");
	const enabled = await prepareProfile(catalog, empty, [
		notes,
		tools,
		menu,
		sidebar,
	]);
	const { graph } = await compose(catalog, enabled);
	assert.deepEqual(
		graph.entries.map(({ id }) => id),
		["@site/menu", "sidebar", "tools", "notes"],
	);
	assert.deepEqual(
		graph.batches.map(({ entries }) => entries),
		[["@site/menu"], ["sidebar"], ["tools"], ["notes"]],
	);
	const identity = plugin("identity", {
		authority: put("class Authority {}; export { Authority };"),
	});
	await assert.rejects(
		prepareProfile(catalog, empty, [identity, notes]),
		/notes.*tools/,
	);
	await assert.rejects(
		prepareProfile(catalog, empty, [
			tools,
			{ ...menu, disabled: true },
			sidebar,
		]),
		/tools.*@site\/menu/,
	);
	await assert.rejects(
		prepareProfile(catalog, empty, [tools, menu]),
		/tools.*sidebar/,
	);
	await assert.rejects(
		prepareProfile(catalog, empty, [
			notes,
			plugin("tools", { external: ["notes/client"] }),
		]),
		/cycle.*notes.*tools/i,
	);
});

test("client dependencies and cache identity follow the chosen base graph", async () => {
	const { catalog, plugin } = candidates();
	const branded = { ...empty, brand: true };
	const badge = plugin("badge", { inject: ["ui-brand-official"] });
	const valid = await prepareProfile(catalog, branded, [badge]);
	assert.deepEqual(
		(await compose(catalog, valid)).graph.entries.map(({ id }) => id),
		["ui-brand-official", "badge"],
	);
	await assert.rejects(
		compose(catalog, { ...valid, brand: false }),
		/badge.*ui-brand-official/,
	);
	assert.notEqual(
		(await compose(catalog, empty)).key,
		(await compose(catalog, branded)).key,
	);
});

test("only declared client settings reach the browser or change its cache identity", async () => {
	const { catalog, plugin } = candidates();
	const notes = plugin("notes", {
		settings: { title: "Default", token: "private" },
		clientSettings: ["title", "pinned", "count"],
	});
	const hidden = plugin("private", { settings: { token: "secret" } });
	const release = async (config?: Record<string, string | boolean | number>) =>
		compose(
			catalog,
			await prepareProfile(catalog, empty, [{ ...notes, config }, hidden]),
		);
	const defaults = await release();
	assert.deepEqual(defaults.graph.entries[0].config, { title: "Default" });
	assert.equal(defaults.graph.entries[1].config, undefined);
	const fields = { title: "Reviewed", pinned: false, count: 0 };
	const changed = await release({ ...fields, token: "host only" });
	assert.deepEqual(changed.graph.entries[0].config, fields);
	assert.notEqual(changed.graph.rev, defaults.graph.rev);
	assert.equal(
		changed.graph.rev,
		(await release({ ...fields, token: "other" })).graph.rev,
	);
	assert.equal((await release({})).graph.entries[0].config, undefined);
	await assert.rejects(
		prepareProfile(catalog, empty, [
			plugin("invalid", { clientSettings: ["*"] }),
		]),
		/clientSettings/,
	);
});

test("an action grant does not follow another plugin installed in the same revision", () => {
	const action = "notes/read";
	const plugins = ["a", "b"].map((name) => ({
		name,
		rowId: name,
		digest: name.repeat(64),
		version: "1.0.0",
		dsh: "1.0.0",
		host: "host",
		client: "client",
		actions: [action],
	}));
	const scope = (owner: string) => {
		const rows = plugins.map(({ name, digest }) => ({
			name,
			id: name,
			digest,
			disabled: name !== owner,
		}));
		const profile = applyPatch({ revision: 1, installed: {} }, rows, plugins);
		return permissions(profile, plugins).scopes[action];
	};
	assert.notEqual(scope("a"), scope("b"));
});
