import assert from "node:assert/strict";
import test from "node:test";
import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import { mount } from "../src/profile.ts";

test("a root entry that exits during startup rejects the composition", async (t) => {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(Loader);
	const rows = [{ id: "welcome", name: "@team/hello" }];
	const modules = { "@team/hello": (ctx: Context) => void ctx.fiber.dispose() };
	await assert.rejects(mount(ctx, rows, modules), /welcome/);
});

test("an active plugin left under a reused row id cannot stand in for the requested module", async (t) => {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(Loader);
	ctx.loader.builtins.old = () => {};
	await ctx.loader.root.update([{ id: "welcome", name: "cordis:old" }]);
	await ctx.loader.await();
	const rows = [{ id: "welcome", name: "@team/hello" }];
	await assert.rejects(
		mount(ctx, rows, { "@team/hello": () => {} }),
		/welcome/,
	);
});

test("startup rejects a root entry the Loader dropped during validation", async (t) => {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(Loader);
	const rows = [
		{ id: "welcome", name: "@team/hello", group: true, config: {} },
	];
	await assert.rejects(
		mount(ctx, rows, { "@team/hello": () => {} }),
		/welcome/,
	);
});
