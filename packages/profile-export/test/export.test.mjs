import assert from "node:assert/strict";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import * as Connection from "@deepseek-ai/dsh-client-connection";
import * as profileExport from "../dist/host.js";

async function serve(t, descriptions = []) {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.use(Connection);
	ctx.provide("configEditor", {
		entries: () =>
			descriptions.map(({ ns, module }) => ({
				options: { id: ns, name: module },
			})),
	});
	ctx.provide("settings", {
		describe: ({ redactSecrets }) =>
			descriptions.map(({ module, ...descriptor }) => ({
				...descriptor,
				user: redactSecrets ? descriptor.user : { raw: "unredacted" },
			})),
	});
	ctx.provide("llm", {
		listConfigurableProviders: () => [{ settingsNs: "custom-model" }],
	});
	ctx.provide("pluginManager", {
		listBundles: async () => [
			{
				name: "zeta",
				enabled: true,
				source: "file:/private",
				rows: [
					{ rowId: "main", moduleName: "zeta", entryId: "profile/main" },
					{ rowId: "locked", moduleName: "locked", entryId: "profile/locked" },
					{
						rowId: "local",
						moduleName: "file:///private/user.mjs",
						entryId: "profile/local",
					},
				],
			},
			{
				name: "broken",
				enabled: true,
				error: { code: "not-bundle" },
				rows: [],
			},
			{ name: "alpha", enabled: true, rows: [] },
			{ name: "/private/local", enabled: true, rows: [] },
			{ name: "unselected", enabled: false, optional: true, rows: [] },
			{ name: "inactive", enabled: false, installed: true, rows: [] },
			{
				name: "protected",
				enabled: true,
				readOnlyReason: "management-required",
				rows: [],
			},
		],
		listPlugins: async () => [
			{
				entryId: "profile/main",
				patchId: "main",
				moduleName: "zeta",
				enabled: false,
			},
			{
				entryId: "profile/locked",
				readOnlyReason: "unaddressable",
				moduleName: "locked",
				enabled: true,
			},
			{
				entryId: "profile/local",
				patchId: "local",
				moduleName: "file:///private/user.mjs",
				enabled: true,
			},
		],
	});
	const plugin = ctx.use(profileExport);
	await plugin;
	const handler = ctx.connection.createSharedFetchHandler("/api");
	return {
		ctx,
		plugin,
		download: (peer = ctx.connection.browserPeer, method = "GET") =>
			handler.fetch(
				new Request("https://web.invalid/api/customization/export", { method }),
				peer,
			),
	};
}

test("only owners can download while the serving activation is live", async (t) => {
	const { ctx, download, plugin } = await serve(t);
	assert.equal((await download({ principal: { kind: "guest" } })).status, 403);
	assert.equal((await download(undefined, "POST")).status, 404);
	const bundles = Promise.withResolvers();
	ctx.pluginManager.listBundles = () => bundles.promise;
	const pending = download();
	await plugin.restart();
	bundles.resolve([]);
	assert.equal((await pending).status, 503);
	assert.equal((await download()).status, 200);
	await plugin.dispose();
	assert.equal((await download()).status, 404);
});

test("the download preserves selection order but not source paths, diagnostics or runtime ids", async (t) => {
	const { download } = await serve(t);
	const response = await download();
	assert.equal(response.headers.get("cache-control"), "no-store");
	assert.equal(
		response.headers.get("content-disposition"),
		'attachment; filename="mtmharness-customization-v1.json"',
	);
	assert.deepEqual(await response.json(), {
		kind: "mtmharness.customization",
		schemaVersion: 1,
		bundleOrder: ["zeta", "alpha"],
		bundles: [
			{ name: "alpha", enabled: true },
			{ name: "inactive", enabled: false },
			{ name: "zeta", enabled: true },
		],
		plugins: [
			{ bundle: "zeta", rowId: "main", module: "zeta", enabled: false },
		],
		settings: [],
	});
});

test("only redacted explicit literals survive, including false, null and empty collections", async (t) => {
	const { download } = await serve(t, [
		{
			ns: "custom-model",
			module: "other-provider",
			user: { endpoint: "private" },
		},
		{ ns: "local", module: "/private/user.mjs", user: { size: 2 } },
		{ ns: "drive", module: "C:\\private\\user.mjs", user: { size: 3 } },
		{
			ns: "models",
			module: "@deepseek-ai/dsh-llm-pi-ai/provider",
			user: { models: ["private"] },
		},
		{
			ns: "defaults",
			module: "defaults",
			value: { level: 1 },
			base: { level: 1 },
			user: {},
		},
		{
			ns: "unsafe",
			module: "unsafe",
			user: {
				constructor: 1,
				expr: { __jsExpr: "token" },
				invalid: [Infinity],
			},
		},
		{
			ns: "editor",
			module: "example",
			value: { label: "effective" },
			user: {
				view: { hidden: false, size: 0, label: null },
				items: [],
				colors: {},
				accounts: [{ label: "one" }],
				token: { nested: true },
			},
			secrets: [{ path: ["accounts", "0", "key"] }, { path: ["token"] }],
		},
	]);
	assert.deepEqual((await (await download()).json()).settings, [
		{
			entryId: "editor",
			module: "example",
			fields: [
				{ path: ["view", "hidden"], value: false },
				{ path: ["view", "size"], value: 0 },
				{ path: ["view", "label"], value: null },
				{ path: ["items"], value: [] },
				{ path: ["colors"], value: {} },
			],
		},
	]);
});

test("explicit overrides replace inventory defaults and preserve safe deletions until reset", async (t) => {
	const { ctx, download } = await serve(t, [
		{
			ns: "editor",
			module: "example",
			user: {},
			secrets: [{ path: ["auth", "secret"] }],
		},
	]);
	const overrides = {
		bundles: [
			{ name: "alpha", enabled: true },
			{ name: "zeta", enabled: false },
		],
		plugins: [
			{ bundle: "zeta", rowId: "main", moduleName: "zeta", enabled: true },
		],
		removed: new Map([
			["editor", [["old"], ["auth"], ["__proto__"]]],
			["stale", [["old"]]],
		]),
	};
	ctx.on("profile/overrides", () => overrides);
	const snapshot = await (await download()).json();
	assert.deepEqual(snapshot.bundleOrder, ["alpha"]);
	assert.deepEqual(snapshot.bundles, [
		{ name: "alpha", enabled: true },
		{ name: "zeta", enabled: false },
	]);
	assert.deepEqual(snapshot.plugins, [
		{ bundle: "zeta", rowId: "main", module: "zeta", enabled: true },
	]);
	assert.deepEqual(snapshot.settings, [
		{ entryId: "editor", module: "example", fields: [{ path: ["old"] }] },
	]);
	overrides.plugins.length = 0;
	overrides.removed.clear();
	const reset = await (await download()).json();
	assert.deepEqual(reset.plugins, []);
	assert.deepEqual(reset.settings, []);
});
