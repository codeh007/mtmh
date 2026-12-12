import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { Context } from "@deepseek-ai/cordis";
import {
	parseResources,
	tasksHref,
	tasksLabel,
	tasksPanel,
} from "mtm-ui-tasks/navigation";

const id = "282de350-9812-4b92-bfa2-00ae3f0e65f6";
const taskRow = {
	id,
	model: "example/video",
	operation: "future-operation",
	state: "future-state",
	origin: "future-origin",
	created_at: 0,
};
const taskDetail = {
	...taskRow,
	agent_id: null,
	progress: 0,
	updated_at: 0,
	finished_at: null,
	result: null,
	error: null,
	archive: "new_archive_status",
	billing: {
		status: "new_billing_status",
		cost: 0,
		settled_at: null,
		pricing: {
			pricing_mode: "new_price_mode",
			unit_prices: { default: 5 },
		},
	},
};
const manifest = await readFile(
	new URL(import.meta.resolve("mtm-ui-tasks/package.json")),
	"utf8",
).then(JSON.parse);
const client = await readFile(
	new URL(import.meta.resolve("mtm-ui-tasks/client")),
	"utf8",
);

test("public navigation validates canonical GoMTM bookmarks in Node", () => {
	assert.equal(tasksPanel, "gomtm-tasks");
	assert.deepEqual(tasksLabel, { en: "Tasks", zh: "任务" });
	assert.equal(tasksHref(), "/harness/?panel=tasks");
	const view = {
		operation: "video.generate",
		state: "succeeded",
		origin: "agent",
		cursor: "opaque_A-9",
		task: id,
	};
	const url = new URL(tasksHref(view), "https://gomtm.example");
	assert.deepEqual(parseResources(url.searchParams), {
		panel: "tasks",
		...view,
	});
	for (const invalid of [
		"panel=tasks&panel=tasks",
		"panel=tasks&state=running&%73tate=failed",
		"panel=tasks&cursor=bad%2Bcursor",
		"panel=tasks&cursor=",
		`panel=tasks&cursor=${"A".repeat(513)}`,
		"panel=tasks&task=0000",
		"panel=tasks&origin=unknown",
		"panel=tasks&operation=unknown",
		"panel=tasks&state=unknown",
		"panel=tasks&settings=tokens",
		"panel=tasks&__proto__=hidden",
		"panel=another",
	])
		assert.equal(parseResources(new URLSearchParams(invalid)), null, invalid);
});

test("distribution declares a native bundle and resolves its public files", async () => {
	const host = await import("mtm-ui-tasks");
	assert.deepEqual(Object.keys(host).sort(), ["Config", "apply"]);
	assert.equal(host.Config.dict.sidebar.meta.volatile, true);
	assert.equal(host.Config({}).sidebar.get(), false);
	assert.equal(
		manifest.exports["./client"].import,
		manifest.exports["./client"].default,
	);
	assert.equal(manifest.dsh.client.platform, "web");
	assert.equal(manifest.engines.dsh, "0.2.3-alpha.4");
	const patch = await readFile(
		new URL(`../${manifest.dsh.bundle.patch}`, import.meta.url),
		"utf8",
	);
	assert.match(patch, /id: harness-resources\s+name: mtm-ui-tasks/);
	for (const language of ["en", "zh"]) {
		const { meta } = JSON.parse(
			await readFile(
				new URL(import.meta.resolve(`mtm-ui-tasks/locale/${language}.json`)),
				"utf8",
			),
		);
		assert.ok(meta.title && meta.description);
	}
	assert.match(
		await readFile(new URL(import.meta.resolve("mtm-ui-tasks/icon")), "utf8"),
		/<svg\b/,
	);
});

const require = createRequire(import.meta.url);

async function loadRegistry() {
	// Exercise the shipped registry without mounting the React DOM renderer.
	const modules = new Map([
		["react-dom", {}],
		["react-dom/client", {}],
	]);
	for (const id of [
		"@deepseek-ai/dsh-client-ui-slots/client",
		"@deepseek-ai/dsh-client-ui-renderer/client",
	]) {
		runInNewContext(await readFile(require.resolve(id), "utf8"), {
			queueMicrotask,
			window: {
				__ModuleLoader__: {
					load({ factory }) {
						modules.set(
							id,
							factory((key) => modules.get(key) ?? require(key)),
						);
					},
				},
			},
		});
	}
	return modules.get("@deepseek-ai/dsh-client-ui-renderer/client").SlotRegistry;
}

const SlotRegistry = await loadRegistry();

function profile(config) {
	const registered = [];
	const downloads = [];
	const removed = [];
	const checks = new Set(["react", "react/jsx-runtime", "zod"]);
	const url = {
		parse: URL.parse,
		createObjectURL(blob) {
			downloads.push({ blob });
			return "blob:fixture";
		},
		revokeObjectURL(href) {
			removed.push(href);
		},
	};
	runInNewContext(client, {
		window: Object.assign(new EventTarget(), {
			__ModuleLoader__: {
				load(registration) {
					registered.push(registration);
				},
			},
		}),
		Event,
		EventTarget,
		AbortController,
		AbortSignal,
		URLSearchParams,
		URL: url,
		setTimeout: (task) => task(),
		document: {
			createElement: () => ({
				click() {
					downloads.at(-1).clicked = this.download;
				},
			}),
		},
		location: { pathname: "/", search: "" },
	});
	assert.equal(registered.length, 1);
	assert.equal(registered[0].id, manifest.name);
	const plugin = registered[0].factory((id) => {
		assert.ok(checks.has(id), `unexpected DSH module dependency ${id}`);
		return require(id);
	});
	assert.ok(plugin.inject.includes("gomtmSession"));
	const ctx = new Context();
	const slots = new SlotRegistry(ctx);
	slots.register(
		{
			name: "root",
			children: {
				main: { kind: "keyed", scope: "root" },
				"sidebar.panellist": { kind: "list", scope: "root" },
			},
		},
		() => null,
	);
	ctx.provide("locale", { register: () => () => {} });
	ctx.provide("layout", {
		panelInfo: {
			getSnapshot: () => ({ activePanelId: null }),
			subscribe: () => () => {},
		},
	});
	const fiber = ctx.plugin({
		inject: Array.from(plugin.inject),
		apply: (ctx) => plugin.apply(ctx, config),
	});
	return {
		slots,
		async grant(fetch) {
			const grant = new AbortController();
			const remove = ctx.provide("gomtmSession", {
				fetch,
				signal: grant.signal,
			});
			await fiber.await();
			const face = slots.entries("main")[0].inject();
			return { ...face, grant, remove, downloads, removed };
		},
	};
}

test("Cordis removes both Tasks slots on withdrawal and reactivates with fresh state", async () => {
	const { Config } = await import("mtm-ui-tasks");
	const { slots, grant } = profile(Config({ sidebar: true }));
	const checkSlots = (present) => {
		const expected = present ? [tasksPanel] : [];
		assert.deepEqual(
			Array.from(slots.entries("main"), (entry) => entry.options.key),
			expected,
		);
		assert.deepEqual(
			Array.from(
				slots.entries("sidebar.panellist"),
				(entry) => entry.options.id,
			),
			expected,
		);
	};
	checkSlots(false);
	const late = Promise.withResolvers();
	const reading = Promise.withResolvers();
	const first = await grant(async (_, { signal }) => ({
		ok: true,
		json() {
			reading.resolve(signal);
			return late.promise;
		},
	}));
	checkSlots(true);
	first.queries.setQueryData(["task", id], taskRow);
	const detail = first.requests.detail(id, new AbortController().signal);
	const signal = await reading.promise;
	first.grant.abort();
	assert.ok(signal.aborted);
	assert.equal(first.queries.getQueryData(["task", id]), undefined);
	// Cancellation stops work, not the Cordis registrations.
	checkSlots(true);
	await first.remove();
	checkSlots(false);
	const second = await grant(async () =>
		Response.json({ ...taskDetail, model: "new grant" }),
	);
	checkSlots(true);
	assert.notEqual(second.queries, first.queries);
	assert.equal(second.queries.getQueryData(["task", id]), undefined);
	const next = await second.requests.detail(id, new AbortController().signal);
	assert.equal(next.model, "new grant");
	late.resolve(taskDetail);
	await assert.rejects(detail, { name: "AbortError" });
	second.grant.abort();
	await second.remove();
	checkSlots(false);
});

test("packed panel uses only task endpoints, allows new labels, and preserves cursor and archive name", async () => {
	const paths = [];
	const blob = new Blob(["video archive"]);
	const { slots, grant } = profile({ sidebar: true });
	const fixture = await grant(async (path, init) => {
		paths.push(path);
		assert.ok(init.signal instanceof AbortSignal);
		if (path.startsWith("/api/tasks?"))
			return Response.json({
				tasks: [{ ...taskRow, new_field: true }],
				next: "opaque+cursor",
			});
		if (path === `/api/tasks/${id}`) return Response.json(taskDetail);
		return new Response(blob);
	});
	assert.equal(slots.entries("sidebar.panellist")[0]?.options.id, tasksPanel);
	const signal = new AbortController().signal;
	const list = await fixture.requests.list(
		{ origin: "agent" },
		"initial",
		signal,
	);
	assert.equal(list.tasks[0].state, "future-state");
	await fixture.requests.list({ origin: "agent" }, list.next, signal);
	assert.equal((await fixture.requests.detail(id, signal)).billing.cost, 0);
	await fixture.requests.download(
		{ bucket: "babcdefghijklmnopqrst", path: "videos/测试 & clip.mp4" },
		signal,
	);
	assert.deepEqual(paths, [
		"/api/tasks?origin=agent&cursor=initial",
		"/api/tasks?origin=agent&cursor=opaque%2Bcursor",
		`/api/tasks/${id}`,
		"/api/files/content?bucket=babcdefghijklmnopqrst&path=videos%2F%E6%B5%8B%E8%AF%95+%26+clip.mp4",
	]);
	assert.equal(fixture.downloads[0].clicked, "测试 & clip.mp4");
	assert.equal(await fixture.downloads[0].blob.text(), "video archive");
	assert.deepEqual(fixture.removed, ["blob:fixture"]);
	await fixture.remove();
});

for (const pendingAt of ["response", "list body", "file body"]) {
	test(`a revoked grant discards a delayed ${pendingAt}`, async () => {
		const late = Promise.withResolvers();
		const reading = Promise.withResolvers();
		const fixture = await profile().grant(async (_, init) => {
			if (pendingAt === "response") {
				reading.resolve(init.signal);
				return late.promise;
			}
			return {
				ok: true,
				[pendingAt === "file body" ? "blob" : "json"]() {
					reading.resolve(init.signal);
					return late.promise;
				},
			};
		});
		const signal = new AbortController().signal;
		const pending =
			pendingAt === "file body"
				? fixture.requests.download(
						{ bucket: "babcdefghijklmnopqrst", path: "videos/old.mp4" },
						signal,
					)
				: fixture.requests.list({}, undefined, signal);
		const combined = await reading.promise;
		fixture.grant.abort();
		assert.ok(combined.aborted);
		late.resolve(
			pendingAt === "response"
				? Response.json({ tasks: [taskRow], next: null })
				: pendingAt === "file body"
					? new Blob(["old account"])
					: { tasks: [taskRow], next: null },
		);
		await assert.rejects(pending, { name: "AbortError" });
		assert.deepEqual(fixture.downloads, []);
		await fixture.remove();
	});
}
