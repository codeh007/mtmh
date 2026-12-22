import assert from "node:assert/strict";
import { hash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import { packTar } from "modern-tar";
import { npmPlugin } from "../src/import.ts";

const name = "@team/notes";
const version = "1.2.3-rc.1";
const spec = `${name}@${version}`;
const runtime = "0.3.0-rc.4";
const metadata = `https://registry.npmjs.org/@team%2fnotes/${version}`;
const tarball = `https://registry.npmjs.org/${name}/-/notes-${version}.tgz`;
const host =
	'throw new Error("not during import"); function apply() {} export { apply };';
const client = `window.__ModuleLoader__.load({id:"${name}",factory:require=>require("react")});`;
const pkg = {
	name,
	version,
	exports: { ".": "./entry.mjs", "./client": "./web/main.js" },
	engines: { dsh: ">=0.2.0 <0.4.0" },
	dsh: {
		bundle: { patch: "./notes.yml" },
		client: { platform: "web", external: ["react"] },
	},
};

async function registry(
	t: TestContext,
	overrides: Record<string, string> = {},
	dist = {},
) {
	const files = {
		"package.json": JSON.stringify(pkg),
		"notes.yml": `- insert:\n    - name: '${name}'\n      config: {pinned: false}`,
		"entry.mjs": host,
		"web/main.js": client,
		...overrides,
	};
	const entries = Object.entries(files).map(([path, body]) => ({
		header: { name: `package/${path}`, size: Buffer.byteLength(body) },
		body,
	}));
	const archive = gzipSync(await packTar(entries));
	const integrity = `sha512-${hash("sha512", archive, "base64")}`;
	return t.mock.method(
		globalThis,
		"fetch",
		async (url: URL, init: RequestInit) => {
			assert.equal(init.redirect, "manual");
			if (url.href === metadata)
				return Response.json({
					name,
					version,
					dist: { tarball, integrity, ...dist },
				});
			assert.equal(url.href, tarball);
			return new Response(archive);
		},
	);
}

test("an exact scoped DSH package yields the original compiled modules without evaluating them", async (t) => {
	await registry(t);
	const result = await npmPlugin(spec, runtime);
	assert.partialDeepStrictEqual(result.manifest, {
		name,
		rowId: name,
		version,
		dsh: runtime,
		actions: [],
		settings: { pinned: false },
		external: ["react"],
		immediately: false,
	});
	assert.equal(new TextDecoder().decode(result.host), host);
	assert.equal(new TextDecoder().decode(result.client), client);
});

for (const web of [
	{ import: "./node.js", default: "./web/main.js" },
	{ default: "./web/main.js", import: "./node.js" },
]) {
	test(`the web client uses default with ${Object.keys(web)[0]} first and retains its declared row`, async (t) => {
		const exports = {
			".": { import: "./entry.mjs", default: "./absent.js" },
			"./client": web,
		};
		await registry(t, {
			"package.json": JSON.stringify({ ...pkg, exports }),
			"notes.yml": `- insert: [{name: '${name}', id: welcome, config: {pinned: false}}]`,
			"node.js": "export default {};",
		});
		const result = await npmPlugin(spec, runtime);
		assert.equal(new TextDecoder().decode(result.host), host);
		assert.equal(new TextDecoder().decode(result.client), client);
		assert.partialDeepStrictEqual(result.manifest, {
			name,
			rowId: "welcome",
			settings: { pinned: false },
		});
	});
}

test("an import-only condition cannot supply the web client", async (t) => {
	const exports = { ...pkg.exports, "./client": { import: "./web/main.js" } };
	await registry(t, { "package.json": JSON.stringify({ ...pkg, exports }) });
	await assert.rejects(npmPlugin(spec, runtime), /export/);
});

test("neither a non-exact request nor an npm tarball override can select a different source", async (t) => {
	const fetch = await registry(
		t,
		{},
		{ tarball: "https://example.org/plugin.tgz" },
	);
	await assert.rejects(npmPlugin(`${name}@^1.2.3`, runtime));
	assert.equal(fetch.mock.callCount(), 0);
	await assert.rejects(npmPlugin(spec, runtime), /tarball/);
	assert.equal(fetch.mock.callCount(), 1);
});

test("a tarball with the wrong integrity is not admitted even when its package matches", async (t) => {
	await registry(
		t,
		{},
		{ integrity: `sha512-${Buffer.alloc(64).toString("base64")}` },
	);
	await assert.rejects(npmPlugin(spec, runtime), /integrity/);
});

test("a matching bundle cannot introduce an unresolved Host dependency", async (t) => {
	await registry(t, { "entry.mjs": `import "./other.js"; ${host}` });
	await assert.rejects(npmPlugin(spec, runtime), /Host dependency/);
});

test("a registered web factory cannot load an undeclared dependency", async (t) => {
	await registry(t, { "web/main.js": client.replace("react", "unlisted") });
	await assert.rejects(npmPlugin(spec, runtime), /client dependency/);
});
