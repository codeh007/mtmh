import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import RemoteAccessService from "@deepseek-ai/dsh-api-remote-access";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import LlmRuntime, {
	type LlmModelDiscoveryRequest,
} from "@deepseek-ai/dsh-llm";
import * as Providers from "@deepseek-ai/dsh-llm-pi-ai";
import type { SettingsPathOp } from "@deepseek-ai/dsh-settings";
import { WorkspaceId } from "@deepseek-ai/dsh-workspace";
import z from "@deepseek-ai/schemastery";
import { admit } from "../src/admission.ts";
import { mount } from "../src/profile.ts";
import { browser, configure } from "../src/settings.ts";

function storage() {
	const values = new Map<string, string>();
	const kv: SyncKvStorage = {
		get: (key) => JSON.parse(values.get(key) ?? "null"),
		put: (key, value) => values.set(key, JSON.stringify(value)),
		delete: (key) => values.delete(key),
		*list({ prefix = "" } = {}) {
			for (const [key, value] of values)
				if (key.startsWith(prefix)) yield [key, JSON.parse(value)];
		},
	};
	return { kv, transactionSync: (commit) => commit() } as DurableObjectStorage;
}

async function context(t: TestContext, startedBundles: string[] = []) {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(Loader);
	const home = `${import.meta.dirname}/.tmp/${crypto.randomUUID()}`;
	ctx.provide("profileContext", {
		name: "web",
		home,
		dir: home,
		cwd: home,
		patchPath: "",
		installAnchor: "",
		startedBundles,
		overlayPaths: [],
	});
	return ctx;
}

test("a row's settings belong to its package installation and are private to managers", async (t) => {
	const name = "@team/notes";
	const store = storage();
	const start = async (generation: number, manage = true, title = "A") => {
		const ctx = await context(t, [name]);
		const PROFILE = {
			revision: generation,
			installed: {
				[name]: { digest: "a".repeat(64), enabled: true, generation },
			},
		};
		const grant = { space: "one", generation: 1, manage, actions: [] };
		const row = { name, id: "welcome", config: { pinned: false, title } };
		const { adapters } = configure(store, { PROFILE, grant }, [row]);
		assert.equal(ctx.get("configEditor"), undefined);
		await mount(
			ctx,
			[
				{ name: "@deepseek-ai/dsh-config-editor", id: "editor" },
				{ name: "@deepseek-ai/dsh-settings", id: "forms" },
				row,
			],
			{
				"@deepseek-ai/dsh-config-editor": adapters["kv-editor"],
				"@deepseek-ai/dsh-settings": adapters["kv-settings"],
				[name]: {
					Config: z.object({
						pinned: z.boolean().volatile(),
						title: z.string().volatile(),
					}),
					apply() {},
				},
			},
		);
		return ctx;
	};
	const first = await start(1);
	assert.equal(first.configEditor.configuration()[0].inserted, true);
	await first.settings.mutate(
		"welcome",
		[{ op: "set", path: ["pinned"], value: true }],
		0,
	);
	first.loader.remove("editor");
	await first.loader.await();
	assert.equal(first.get("configEditor"), undefined);
	assert.partialDeepStrictEqual(
		(await start(1, true, "B")).settings.describe(),
		[{ ns: "welcome", value: { pinned: true, title: "B" }, revision: 1 }],
	);
	assert.partialDeepStrictEqual((await start(2)).settings.describe(), [
		{ ns: "welcome", value: { pinned: false }, revision: 0 },
	]);
	const viewer = await start(2, false);
	assert.deepEqual(viewer.settings.describe(), []);
	await assert.rejects(viewer.settings.update("welcome", { pinned: true }));
});

async function models(t: TestContext, store: DurableObjectStorage) {
	const ctx = await context(t);
	const PROFILE = { revision: 1, installed: {} };
	const grant = { space: "one", generation: 1, manage: false, actions: [] };
	const row = {
		name: "@deepseek-ai/dsh-llm-pi-ai",
		id: Providers.name,
		config: {},
	};
	const { adapters, matchesTarget } = configure(store, { PROFILE, grant }, [
		row,
	]);
	await mount(
		ctx,
		[
			{ name: "@deepseek-ai/dsh-config-editor", id: "editor" },
			{ name: "@deepseek-ai/dsh-settings", id: "forms" },
			{ name: "cordis:browser-keys", id: "browser-keys" },
			{ name: "@deepseek-ai/dsh-llm", id: "llm" },
			row,
		],
		{
			"@deepseek-ai/dsh-config-editor": adapters["kv-editor"],
			"@deepseek-ai/dsh-settings": adapters["kv-settings"],
			"cordis:browser-keys": adapters["browser-keys"],
			"@deepseek-ai/dsh-llm": LlmRuntime,
			[row.name]: Providers,
		},
	);
	return { ctx, grant, matchesTarget };
}

const sample = {
	apiKeyEnv: "SAMPLE_API_KEY",
	api: "openai-completions",
	baseURL: "https://example.test/v1",
	models: [{ id: "a" }],
};

test("model discovery without a new key requires the provider's current endpoint and protocol", async (t) => {
	const { ctx, grant, matchesTarget } = await models(t, storage());
	await ctx.plugin(RemoteAccessService);
	ctx.provide("workspaceRegistry", {
		get: () => ({ getSessionHeaders: () => [] }),
	});
	const principal = admit(
		ctx,
		WorkspaceId("one"),
		{ grant, managementActions: [] },
		[],
		({ space, generation }, actions) => ({
			...actions,
			principal: { kind: "account", space, generation },
		}),
		matchesTarget,
	);
	const access = {
		principal,
		action: "llm/discoverModels",
		resources: [{ kind: "global" }],
	} as const;
	const discover = (request: LlmModelDiscoveryRequest) =>
		ctx.remoteAccess.decide({ ...access, args: { request } });
	const { baseURL, api } = sample;
	const target = { provider: "sample", baseURL, api };
	const changed = { ...target, baseURL: `${baseURL}/` };
	const path = ["providers", target.provider];
	const denied = { kind: "deny", reason: "enter-key-for-new-endpoint" };
	assert.equal(ctx.remoteAccess.decide(access).kind, "allow");
	assert.equal(discover({ baseURL, api }).kind, "allow");
	assert.deepEqual(discover({ provider: "constructor" }), denied);
	await ctx.settings.mutate(Providers.name, [
		{ op: "set", path, value: sample },
	]);
	assert.equal(discover(target).kind, "allow");
	assert.deepEqual(discover({ ...target, api: "openai-responses" }), denied);
	assert.deepEqual(discover(changed), denied);
	assert.equal(discover({ ...changed, apiKey: "new" }).kind, "allow");
	await ctx.settings.mutate(Providers.name, [
		{ op: "set", path: [...path, "baseURL"], value: changed.baseURL },
	]);
	assert.deepEqual(discover(target), denied);
	assert.equal(discover(changed).kind, "allow");
});

test("the account provider ID cannot be created again after removing an existing custom provider", async (t) => {
	const store = storage();
	const account = { ...sample, apiKeyEnv: "DEEPSEEK_ACCOUNT_API_KEY" };
	store.kv.put(`settings:${Providers.name}:0`, {
		config: { providers: { "deepseek-account": account } },
		revision: 1,
	});
	const { settings } = (await models(t, store)).ctx;
	const path = ["providers", "deepseek-account"];
	await settings.mutate(Providers.name, [
		{ op: "set", path: ["providers", "sample"], value: sample },
	]);
	await settings.mutate(Providers.name, [{ op: "unset", path }]);
	await assert.rejects(
		settings.mutate(Providers.name, [{ op: "set", path, value: account }]),
		/reserved/,
	);
});

test("a member's browser keys expire when a provider is removed or its endpoint or protocol changes", async (t) => {
	const store = storage();
	let { ctx } = await models(t, store);
	const ref = credentialRef("SAMPLE_API_KEY");
	const other = credentialRef("OTHER_API_KEY");
	const path = ["providers", "sample"];
	const mutate = (...ops: SettingsPathOp[]) =>
		browser.run("two", () => ctx.settings.mutate(Providers.name, ops));
	const resolve = (owner: string, key = ref) =>
		browser.run(owner, async () => (await ctx.credentials.resolve(key))?.value);
	await mutate(
		{ op: "set", path, value: sample },
		{
			op: "set",
			path: ["providers", "other"],
			value: { ...sample, apiKeyEnv: other },
		},
	);
	await browser.run("one", () => ctx.credentials.set(other, "keep"));
	await mutate(
		{
			op: "set",
			path: ["providers", "other", "displayName"],
			value: "Renamed",
		},
		{ op: "set", path: ["providers", "other", "models"], value: [{ id: "b" }] },
	);
	await assert.rejects(
		mutate({
			op: "set",
			path: ["providers", "other", "api"],
			value: "invalid",
		}),
	);
	for (const change of [
		{ op: "unset", path },
		{ op: "set", path: [...path, "baseURL"], value: "https://another.test/v1" },
		{ op: "set", path: [...path, "api"], value: "openai-responses" },
	] satisfies SettingsPathOp[]) {
		await browser.run("one", () => ctx.credentials.set(ref, "first"));
		assert.equal(await resolve("two"), undefined);
		await browser.run("two", () => ctx.credentials.set(ref, "second"));
		assert.equal(await resolve("one"), "first");
		assert.equal(await resolve("two"), "second");
		await mutate(change);
		assert.equal(
			(await browser.run("two", () => ctx.credentials.describe(ref)))
				.configured,
			false,
		);
		ctx = (await models(t, store)).ctx;
		await mutate({ op: "set", path, value: sample });
		assert.equal(await resolve("one"), undefined);
		assert.equal(await resolve("two"), undefined);
		assert.equal(await resolve("one", other), "keep");
	}
});
