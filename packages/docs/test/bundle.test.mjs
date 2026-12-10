import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { Context } from "@deepseek-ai/cordis";
import WebServer from "@deepseek-ai/dsh-host-webserver";
import * as docs from "../dist/host.js";

const operation = (operationId, summary) => ({
	get: {
		operationId,
		summary,
		tags: ["Runtime fixture"],
		security: [],
		responses: { 200: { description: "OK" } },
	},
});

const initialContract = {
	openapi: "3.1.0",
	info: { title: "Runtime fixture", version: "1" },
	paths: { "/api/existing": operation("fixtureExisting", "Existing") },
};

async function start(t) {
	const ctx = new Context();
	let contract = initialContract;
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(WebServer, { host: "127.0.0.1", port: 0 });
	ctx.webServer.registerFallback({
		auth: "anonymous",
		resource: async (request) => {
			if (new URL(request.url).pathname === "/openapi.json") {
				return new Response(JSON.stringify(contract), {
					headers: { "content-type": "application/json" },
				});
			}
			return new Response("fallback", { status: 418 });
		},
	});
	const get = (path, method = "GET") =>
		new Promise((resolve, reject) => {
			const req = request(
				ctx.webServer.getOrigin(),
				{ path, method },
				(res) => {
					const chunks = [];
					res.on("data", (chunk) => chunks.push(chunk));
					res.on("error", reject);
					res.on("end", () =>
						resolve({
							status: res.statusCode,
							headers: res.headers,
							body: Buffer.concat(chunks).toString("utf8"),
						}),
					);
				},
			);
			req.on("error", reject);
			req.end();
		});
	const activate = async () => {
		const fiber = ctx.plugin(docs);
		await fiber;
		return () => fiber.dispose();
	};
	return {
		origin: ctx.webServer.getOrigin(),
		get,
		activate,
		setContract: (value) => (contract = value),
	};
}

test("guides and runtime API assets serve their generated content", async (t) => {
	const { get, activate } = await start(t);
	await activate();
	const guide = await get("/docs/first-request");
	assert.equal(guide.status, 200);
	assert.match(guide.body, /href="\/docs\/api\/walletBalanceGet"/);
	assert.match(guide.body, /href="\/harness\/\?settings=tokens&amp;create=1"/);
	const api = await get("/docs/api/");
	assert.equal(api.status, 200);
	assert.match(api.body, /data-api-index/);
	const operationShell = await get("/docs/api/createBucket/");
	assert.equal(operationShell.status, 200);
	assert.match(operationShell.body, /data-api-operation/);
	for (const [path, type] of [
		["/docs/site.css", "text/css"],
		["/docs/search.js", "text/javascript"],
		["/docs/api.js", "text/javascript"],
		["/docs/search.json", "application/json"],
	]) {
		const asset = await get(path);
		assert.equal(asset.status, 200);
		assert.equal(asset.headers["content-type"].split(";")[0], type);
		assert.equal(asset.headers["x-content-type-options"], "nosniff");
	}
	assert.equal((await get("/docs/openapi.json")).status, 404);
});

test("new operation IDs resolve to the same shell after the archive is built", async (t) => {
	const { get, activate, setContract } = await start(t);
	await activate();
	setContract({
		...initialContract,
		paths: {
			...initialContract.paths,
			"/api/new-operation": operation("newOperation", "New operation"),
		},
	});
	const liveContract = await get("/openapi.json");
	assert.equal(liveContract.status, 200);
	assert.match(liveContract.body, /newOperation/);
	const shell = await get("/docs/api/newOperation/");
	assert.equal(shell.status, 200);
	assert.match(shell.body, /data-api-operation/);
	const head = await get("/docs/api/newOperation", "HEAD");
	assert.equal(head.status, 200);
	assert.equal(head.body, "");
	const post = await get("/docs/api/newOperation", "POST");
	assert.equal(post.status, 405);
	assert.equal(post.headers.allow, "GET, HEAD");
	const guideIndex = await get("/docs/search.json");
	assert.equal(guideIndex.status, 200);
	assert.doesNotMatch(guideIndex.body, /newOperation/);
});

test("a valid empty OpenAPI contract renders an empty API index", {
	timeout: 10_000,
}, async (t) => {
	const { origin, get, activate, setContract } = await start(t);
	await activate();
	setContract({ ...initialContract, paths: {} });
	const { status, body } = await get("/docs/api.js");
	assert.equal(status, 200);

	const rendered = Promise.withResolvers();
	let loading = true;
	const mount = {
		replaceChildren(node) {
			if (!loading) rendered.resolve(node);
			loading = false;
		},
	};
	const location = new URL("/docs/api/", origin);
	runInNewContext(body, {
		URL,
		location,
		window: { location },
		fetch: (path, options) => fetch(new URL(path, location), options),
		document: {
			querySelector: () => ({
				querySelector: (selector) =>
					selector === "[data-api-index]" ? mount : null,
			}),
			createElement: () => ({
				setAttribute(name, value) {
					this[name] = value;
				},
			}),
			createDocumentFragment: () => ({ childNodes: [] }),
		},
	});

	const index = await rendered.promise;
	assert.equal(index.role, undefined, index.textContent);
	assert.deepEqual(index.childNodes, []);
});

test("the docs mount rejects unknown files and traversal-shaped paths", async (t) => {
	const { get, activate } = await start(t);
	await activate();
	for (const path of [
		"/docs/missing",
		"/docs/routes.json",
		"/docs/%2e%2e%2fpackage.json",
		"/docs/api/%2F..%2Ffirst-request",
		"/docs/api/%",
	]) {
		assert.equal((await get(path)).status, 404, path);
	}
	assert.equal((await get("/docs-other")).status, 418);
});

test("unloading the docs scope returns its URL to the existing fallback", async (t) => {
	const { get, activate } = await start(t);
	assert.equal((await get("/docs")).status, 418);
	const deactivate = await activate();
	assert.equal((await get("/docs")).status, 200);
	await deactivate();
	assert.equal((await get("/docs")).status, 418);
	assert.equal((await get("/")).body, "fallback");
	await activate();
	assert.equal((await get("/docs/")).status, 200);
});
