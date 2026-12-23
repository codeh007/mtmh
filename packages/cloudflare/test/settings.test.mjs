import assert from "node:assert/strict";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import Loader, { Group } from "@deepseek-ai/cordis-plugin-loader";
import Presets from "@deepseek-ai/dsh-agent-preset-registry";
import settings from "../dist/settings.js";

test("headless Settings restore keeps surviving volatile fields from a previous deployment", async (t) => {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	const name = "cordis:fixture";
	const row = { id: "test:presets", name, config: { default: "shipped" } };
	const kv = new Map([
		[
			`settings:${JSON.stringify([row.id, name])}`,
			[
				{ path: ["default"], value: "retired" },
				{ path: ["selectedDefault"], value: "operator" },
			],
		],
	]);
	ctx.provide("durableObject", { storage: { kv } });
	ctx.provide("workerManifest", [row]);
	await ctx.plugin(Loader);
	let live;
	Object.assign(ctx.loader.builtins, {
		group: Group,
		settings,
		fixture: {
			Config: Presets.Config,
			apply: (_, config) => {
				live = config;
			},
		},
	});
	await ctx.loader.root.update([
		{ id: "settings", name: "cordis:settings" },
		{
			id: "group",
			name: "cordis:group",
			group: true,
			config: [structuredClone(row)],
		},
	]);
	await ctx.loader.await();
	await ctx.parallel("worker/ready");
	assert.equal(live.default, "shipped");
	assert.equal(live.selectedDefault.get(), "operator");
});
