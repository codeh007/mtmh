import assert from "node:assert/strict";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import * as http from "../dist/http.js";

const request = (path) =>
	new Request(`https://worker.test${path}`, {
		headers: { host: "worker.test" },
	});

test("a matching exact handler owns even a 404 until its registration is disposed", async (t) => {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(http);
	ctx.workerHttp.register({
		kind: "prefix",
		path: "/guides",
		fetch: () => new Response("guide"),
	});
	const remove = ctx.workerHttp.register({
		kind: "exact",
		path: "/guides/item",
		fetch: () => new Response(null, { status: 404 }),
	});
	assert.equal(
		(await ctx.workerApp.fetch(request("/guides/item"))).status,
		404,
	);
	remove();
	assert.equal(
		await (await ctx.workerApp.fetch(request("/guides/item"))).text(),
		"guide",
	);
});

test("anonymous Fetch resources cannot register under a protected route", async (t) => {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(http);
	ctx.workerHttp.register({
		kind: "prefix",
		path: "/tools",
		fetch: () => new Response(null, { status: 401 }),
	});
	assert.throws(
		() =>
			ctx.webServer.register({
				kind: "exact",
				path: "/tools/read",
				auth: "anonymous",
				resource: async () => new Response("anonymous"),
			}),
		/overlap/,
	);
	assert.equal((await ctx.workerApp.fetch(request("/tools/read"))).status, 401);
});
