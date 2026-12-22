import { hash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import pkg from "../../packages/harness-identity/package.json" with {
	type: "json",
};
import { blobStore } from "./blobs.ts";

const { name, version, description } = pkg;
const root = resolve(import.meta.dirname, "../../packages/harness-identity");
const dist = resolve(root, "dist");
const settings = "@deepseek-ai/dsh-client-ui-settings";
const external = ["react"];

async function compile(entry: string, allowed: string[]) {
	const { metafile, outputFiles } = await build({
		absWorkingDir: root,
		entryPoints: [`src/${entry}.ts`],
		bundle: true,
		packages: "external",
		platform: "neutral",
		target: "es2022",
		format: entry === "client" ? "cjs" : "esm",
		...(entry === "client" && {
			banner: {
				js: `window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory:(require)=>{var module={exports:{}},exports=module.exports;`,
			},
			footer: { js: "return module.exports;}});" },
		}),
		metafile: true,
		write: false,
	});
	if (outputFiles.length !== 1) throw new Error(`Expected one ${entry} module`);
	for (const { path } of Object.values(metafile.outputs)[0].imports)
		if (!allowed.includes(path))
			throw new Error(`Unsupported ${entry} dependency: ${path}`);
	return store(outputFiles[0].contents);
}

const store = await blobStore(dist);
const [host, client, authority] = await Promise.all([
	compile("host", []),
	compile("client", external),
	compile("authority", ["cloudflare:workers", "node:crypto"]),
]);
const dsh = pkg.devDependencies[settings];
const manifest = {
	name,
	version,
	description,
	dsh,
	inject: [settings],
	external,
	actions: [],
	host,
	client,
	authority,
};
const bytes = JSON.stringify(manifest);
await writeFile(resolve(dist, "plugin.json"), bytes);
console.log(
	`${name}@${version} (DSH ${dsh}) dist/plugin.json ${hash("sha256", bytes)}`,
);
