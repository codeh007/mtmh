import assert from "node:assert/strict";
import test from "node:test";
import { Context } from "@deepseek-ai/cordis";
import BrowserUseRegistry from "@deepseek-ai/dsh-browser-use";
import Tools from "@deepseek-ai/dsh-tools";
import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
import LocalBrowserUse from "../dist/host.js";

async function host(t) {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	const viewers = new Set();
	ctx.provide("webServer", {
		registerUpgrade(route) {
			viewers.add(route);
			return () => viewers.delete(route);
		},
	});
	ctx.provide("agents", {});
	ctx.provide("systemPrompt", { tools() {} });
	await ctx.use(Tools);
	ctx.tools.setRoot(new NativeToolRegistry());
	return { ctx, viewers };
}

test("browser tools and viewer follow the shared provider slot across reloads", async (t) => {
	const { ctx, viewers } = await host(t);
	const registry = ctx.use(BrowserUseRegistry);
	await registry;
	const browser = ctx.use(LocalBrowserUse);
	await browser;
	assert.equal(ctx.browserUse.providerName, "local-browser-use");
	assert.ok(ctx.tools.get("browser_open"));
	assert.equal(viewers.size, 1);
	await registry.dispose();
	assert.equal(ctx.tools.getAll().length, 0);
	assert.equal(viewers.size, 0);
	await ctx.use(BrowserUseRegistry);
	assert.equal(ctx.browserUse.providerName, "local-browser-use");
	assert.ok(ctx.tools.get("browser_open"));
	assert.equal(viewers.size, 1);
	await browser.dispose();
	assert.equal(ctx.browserUse.providerName, undefined);
	assert.equal(ctx.tools.getAll().length, 0);
	assert.equal(viewers.size, 0);
});

test("an installation without a browser registry owns one until unload", async (t) => {
	const { ctx } = await host(t);
	const browser = ctx.use(LocalBrowserUse);
	await browser;
	assert.equal(ctx.browserUse.providerName, "local-browser-use");
	assert.ok(ctx.tools.get("browser_open"));
	await browser.dispose();
	assert.equal(ctx.get("browserUse"), undefined);
});
