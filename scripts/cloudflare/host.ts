import { hash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import pkg from "../../packages/mtm-cf-host/package.json" with { type: "json" };
import { blobStore } from "./blobs.ts";
import { buildBrowser } from "./browser.ts";
import { buildHost } from "./bundle.ts";
import { buildProfile, hostRoot } from "./profile.ts";

const dist = join(hostRoot, "dist");
const { clients, composition, reserved } = buildProfile();
const entries = [...clients.values()];
const [{ files, template, graph }, plain, modules] = await Promise.all([
	buildBrowser(entries),
	buildBrowser(entries.filter(({ id }) => id !== "ui-brand-official")),
	buildHost(composition),
]);
if (!graph.release?.version) throw new Error("Missing DSH release version");
if (plain.graph.entries.length !== graph.entries.length - 1)
	throw new Error("Expected one optional ui-brand-official client");
for (const [path, contents] of plain.files) files.set(path, contents);
modules["distribution.js"] =
	`export const template=${JSON.stringify(template)},graph=${JSON.stringify(graph)},unbranded=${JSON.stringify(plain.graph)},reserved=${JSON.stringify(reserved)};`;
const host = JSON.stringify(modules);
const store = await blobStore(dist);
const code = await store(host);
const assets: Record<string, string> = {};
for (const path of [...files.keys()].sort()) {
	const contents = files.get(path);
	if (!contents) throw new Error(`Missing asset: ${path}`);
	assets[path] = await store(contents);
}
for (const { url, rev } of graph.entries)
	assets[`/${url}`] = assets[`/plugins/${rev}.js`];
const release = {
	format: 2,
	name: "mtm-cf-host",
	version: pkg.version,
	mainModule: "runtime.js",
	className: "Workbench",
	settings: { "ui-brand-official": true },
	code,
	assets,
	capabilities: ["sockets", "objects", "https", "children", "catalog"],
};
const manifest = JSON.stringify(release);
await writeFile(join(dist, "release.json"), manifest);
await writeFile(
	join(dist, "cordis.patch.yml"),
	`- insert:\n    - id: runtime\n      name: ${release.name}\n      source: ./release.json\n      digest: '${hash("sha256", manifest)}'\n`,
);
console.log(
	`${release.name}@${pkg.version} (DSH ${graph.release.version}): ${graph.entries.length} clients, ${files.size} files, ${Buffer.byteLength(host)} Host bytes, ${code}`,
);
