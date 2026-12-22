import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const manifestUrl = new URL(
	import.meta.resolve("mtmh-connections/package.json"),
);
const manifest = await readFile(manifestUrl, "utf8").then(JSON.parse);

test("the package publishes one typed DSH bundle with display resources", async () => {
	const host = await import("mtmh-connections");
	assert.deepEqual(Object.keys(host).sort(), ["Config", "apply"]);
	assert.equal(host.Config({}).sidebar.get(), false);
	assert.equal(manifest.exports["./server"].default, "./dist/server.js");
	assert.equal(manifest.exports["./service"].default, "./dist/service.js");
	assert.equal(manifest.dsh.client.platform, "web");
	assert.equal(manifest.publishConfig.access, "public");
	assert.ok(manifest.files.includes("README.md"));
	assert.ok(manifest.files.includes("cordis.patch.yml"));
	assert.ok(manifest.files.includes("dist"));
	assert.ok(manifest.files.includes("icon.svg"));
	assert.ok(manifest.files.includes("locale"));
	assert.equal(manifest.exports["./locale/*.json"], "./locale/*.json");
	assert.equal(manifest.exports["./icon"], "./icon.svg");
	assert.ok(manifest.exports["./package.json"]);

	const patch = await readFile(
		new URL(manifest.dsh.bundle.patch, manifestUrl),
		"utf8",
	);
	assert.match(patch, /id: harness-connections\s+name: mtmh-connections/);
	for (const language of ["en", "zh"]) {
		const locale = await readFile(
			new URL(import.meta.resolve(`mtmh-connections/locale/${language}.json`)),
			"utf8",
		).then(JSON.parse);
		assert.ok(locale.meta.title && locale.meta.description);
	}
	assert.match(
		await readFile(
			new URL(import.meta.resolve("mtmh-connections/icon")),
			"utf8",
		),
		/<svg\b/,
	);

	const server = await import("mtmh-connections/server");
	const service = await import("mtmh-connections/service");
	assert.equal(typeof server.createConnectionsServer, "function");
	assert.equal(typeof service.connectionsList, "function");
	assert.equal(typeof service.connectionGet, "function");

	const clientSource = await readFile(
		new URL(manifest.exports["./client"].default, manifestUrl),
		"utf8",
	);
	let registration;
	runInNewContext(clientSource, {
		window: {
			__ModuleLoader__: {
				load(value) {
					registration = value;
				},
			},
		},
	});
	assert.equal(registration.id, manifest.name);
	assert.equal(typeof registration.factory, "function");
});
