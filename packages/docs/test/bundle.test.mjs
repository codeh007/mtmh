import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import WebServer from "@deepseek-ai/dsh-host-webserver";
import * as docs from "../dist/host.js";

async function start(t) {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.plugin(WebServer, { host: "127.0.0.1", port: 0 });
	ctx.webServer.registerFallback({
		auth: "anonymous",
		resource: async () => new Response("fallback", { status: 418 }),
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
	return { get, activate };
}

test("anonymous guide, operation, CSS, script and contract URLs serve their generated content", async (t) => {
	const { get, activate } = await start(t);
	await activate();
	const guide = await get("/docs/first-request");
	assert.equal(guide.status, 200);
	assert.match(guide.body, /href="\/docs\/api\/walletBalanceGet"/);
	assert.match(
		guide.body,
		/href="https:\/\/(?:beta|prod)\.yuepa8\.com\/harness\/\?settings=tokens&amp;create=1"/,
	);
	const operation = await get("/docs/api/createBucket/");
	assert.equal(operation.status, 200);
	assert.match(operation.body, /POST \/api\/files\/buckets/);
	assert.match(operation.body, /<code>files:write<\/code>/);
	assert.match(operation.body, /<h2>请求主体<\/h2>/);
	assert.match(operation.body, /<code>201<\/code>/);
	for (const [path, type] of [
		["/docs/site.css", "text/css"],
		["/docs/search.js", "text/javascript"],
		["/docs/search.json", "application/json"],
	]) {
		const asset = await get(path);
		assert.equal(asset.status, 200);
		assert.equal(asset.headers["content-type"].split(";")[0], type);
		assert.equal(asset.headers["x-content-type-options"], "nosniff");
	}
	const contract = await get("/docs/openapi.json");
	assert.equal(contract.headers["content-type"], "application/json");
	assert.equal(
		contract.body,
		await readFile(new URL("../openapi.json", import.meta.url), "utf8"),
	);
});

test("personal-token cURL examples show the required request inputs", async (t) => {
	const { get, activate } = await start(t);
	await activate();
	const upload = await get("/docs/api/uploadFile");
	assert.equal(upload.status, 200);
	const uploadSample = upload.body.match(
		/<pre><code>(curl --request PUT [\s\S]*?)<\/code><\/pre>/,
	)?.[1];
	assert.match(
		uploadSample,
		/content\?bucket=&lt;bucket&gt;&amp;path=&lt;path&gt;/,
	);
	assert.match(uploadSample, /Content-Type: application\/octet-stream/);
	assert.match(uploadSample, /--data-binary ['"]?@/);
	const rename = await get("/docs/api/renameBucket");
	assert.equal(rename.status, 200);
	const renameSample = rename.body.match(
		/<pre><code>(curl --request PATCH [\s\S]*?)<\/code><\/pre>/,
	)?.[1];
	assert.match(renameSample, /buckets\/&lt;bucket&gt;/);
	assert.match(renameSample, /Content-Type: application\/json/);
});

test("the docs mount rejects unknown files and traversal-shaped paths", async (t) => {
	const { get, activate } = await start(t);
	await activate();
	for (const path of [
		"/docs/missing",
		"/docs/routes.json",
		"/docs/%2e%2e%2fpackage.json",
		"/docs/api/%2F..%2Ffirst-request",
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
