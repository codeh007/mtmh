import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { Context } from "@deepseek-ai/cordis";
import WebServer from "@deepseek-ai/dsh-host-webserver";
import { waitFor } from "@testing-library/dom";
import { JSDOM } from "jsdom";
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
	await ctx.use(WebServer, { host: "127.0.0.1", port: 0 });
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
		const fiber = ctx.use(docs);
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
	const { get, origin, activate } = await start(t);
	await activate();
	const guide = await get("/docs");
	assert.equal(guide.status, 200);
	const { window } = new JSDOM(guide.body, { url: `${origin}/ui/docs` });
	t.after(() => window.close());
	assert.equal(
		window.document.querySelector("main a").pathname,
		"/ui/docs/api/",
	);
	const api = await get("/docs/api/");
	assert.equal(api.status, 200);
	assert.match(api.body, /data-api-index/);
	const operationShell = await get("/docs/api/createBucket");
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
		assert.equal(asset.headers["cache-control"], "no-cache");
		const head = await get(path, "HEAD");
		assert.equal(head.headers["content-type"], asset.headers["content-type"]);
		assert.equal(head.body, "");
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
	const shell = await get("/docs/api/newOperation");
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

test("bookmarks retain queries when canonicalized", async (t) => {
	const { get, origin, activate } = await start(t);
	await activate();
	const query = "?from=bookmark&q=a%2Bb";
	for (const [path, target] of [
		["/docs/index.html", "/docs/"],
		["/docs/api/index.html", "/docs/api/"],
		["/docs/api/createBucket/index.html", "/docs/api/createBucket"],
		["/docs/api/createBucket/", "/docs/api/createBucket"],
	]) {
		const response = await get(path + query);
		assert.equal(response.status, 308, path);
		for (const prefix of ["", "/ui"]) {
			assert.equal(
				new URL(response.headers.location, origin + prefix + path + query).href,
				origin + prefix + target + query,
			);
		}
	}
});

test("public search opens a live operation without loading external page assets", async (t) => {
	const { get, origin, activate, setContract } = await start(t);
	await activate();
	const requests = [];
	const open = async (path) => {
		assert.ok(path.startsWith("/ui/docs"), path);
		const { body } = await get(path.slice("/ui".length));
		const { window } = new JSDOM(body, {
			url: origin + path,
			runScripts: "dangerously",
			beforeParse(window) {
				window.fetch = (path, options) => {
					const url = new URL(path, window.document.baseURI);
					requests.push(url.pathname);
					return fetch(url, options);
				};
			},
		});
		t.after(() => window.close());
		assert.equal(
			window.document.querySelector("script[src],link[rel=stylesheet]"),
			null,
		);
		const links = window.document.querySelectorAll(".brand, nav a");
		assert.deepEqual(
			Array.from(links, (link) => link.pathname),
			["/ui/docs/", "/ui/docs", "/ui/docs/api"],
		);
		return window.document;
	};
	const page = await open("/ui/docs/?q=fixtureExisting");
	assert.equal(page.querySelector("input").value, "fixtureExisting");
	const result = await waitFor(
		() => {
			const link = page.querySelector("[data-search-results] a");
			assert.equal(link?.textContent, "fixtureExisting · Existing");
			return link.pathname;
		},
		{ container: page },
	);
	assert.equal(result, "/ui/docs/api/fixtureExisting");
	const api = await open(`${page.querySelector("main a").pathname}?q=DeepSeek`);
	assert.equal(api.querySelector("main a").pathname, "/openapi.json");
	await waitFor(
		() => {
			assert.equal(api.querySelector("[data-api-index] a")?.pathname, result);
			assert.equal(
				api.querySelector("[data-search-results] a")?.pathname,
				"/ui/docs",
			);
		},
		{ container: api },
	);
	const operation = await open(result);
	await waitFor(
		() =>
			assert.equal(
				operation.querySelector("h1").textContent,
				"GET /api/existing",
			),
		{ container: operation },
	);
	setContract({ ...initialContract, paths: {} });
	const missing = await open(result);
	await waitFor(
		() =>
			assert.match(
				missing.querySelector("main").textContent,
				/该操作当前未提供/,
			),
		{ container: missing },
	);
	const empty = await open("/ui/docs/api");
	await waitFor(
		() =>
			assert.equal(
				empty.querySelector("[data-api-index]").childNodes.length,
				0,
			),
		{ container: empty },
	);
	assert.deepEqual(requests, Array(5).fill("/openapi.json"));
});

test("the Web command lists only routable operations, opens a direct link and unregisters", async (t) => {
	const { origin, activate, setContract } = await start(t);
	setContract({
		...initialContract,
		paths: {
			...initialContract.paths,
			"/api/anonymous": operation(undefined, "No operation ID"),
			"/api/index": operation("index.html", "Reserved"),
			"/api/search": operation("search.json", "Reserved"),
		},
	});
	await activate();
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	let command;
	ctx.provide("commandUi", {
		register(value) {
			command = value;
			return () => {
				command = undefined;
			};
		},
	});
	let plugin;
	const opened = [];
	const requests = [];
	const location = new URL(origin);
	runInNewContext(
		await readFile(new URL("../dist/client.js", import.meta.url), "utf8"),
		{
			URL,
			window: {
				location,
				open: (path, ...args) =>
					opened.push([new URL(path, location).href, ...args]),
				__ModuleLoader__: {
					load({ id, factory }) {
						assert.equal(id, "@mtmh/docs");
						plugin = factory();
					},
				},
			},
			fetch: (path, options) => {
				const url = new URL(path, location);
				requests.push(url.pathname);
				url.pathname = url.pathname.replace(/^\/ui\//, "/");
				return fetch(url, options);
			},
		},
	);
	const fiber = ctx.use(plugin);
	await fiber;
	assert.equal(command.name, "docs");
	for (const entry of ["/", "/ui/", "/ui/index.html"]) {
		location.pathname = entry;
		const prefix = entry === "/" ? "" : "/ui";
		const options = await command.ui.options({}, new AbortController().signal);
		assert.deepEqual(requests.splice(0), [
			`${prefix}/docs/search.json`,
			"/openapi.json",
		]);
		assert.ok(options.some(({ id }) => id === "/docs/"));
		assert.deepEqual(
			Array.from(options, ({ id }) => id).filter((id) =>
				id.startsWith("/docs/api/"),
			),
			["/docs/api/fixtureExisting"],
		);
		const selected = options.find(({ label }) =>
			label.includes("fixtureExisting"),
		);
		await command.ui.onSelect(selected);
		assert.deepEqual(opened.splice(0), [
			[`${origin}${prefix}/docs/api/fixtureExisting`, "_blank", "noopener"],
		]);
	}
	await fiber.dispose();
	assert.equal(command, undefined);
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
		"/docs/api//",
		"/docs/api/invalid!id",
		"/docs/api/search.json",
		"/docs/api/%73earch.json",
		"/docs/api/%69ndex.html",
	]) {
		assert.equal((await get(path)).status, 404, path);
	}
	assert.equal((await get("/docs-other")).status, 418);
	const post = await docs.route.resource(
		new Request("https://example.org/docs", { method: "POST" }),
	);
	assert.equal(post.status, 404);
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
