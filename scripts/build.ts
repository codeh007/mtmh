import { readFile, rm } from "node:fs/promises";
import { build } from "esbuild";

const pkg = JSON.parse(await readFile("package.json", "utf8"));
if (!pkg.dsh?.bundle) throw new Error(`Not a DSH plugin: ${pkg.name}`);
const client = pkg.dsh.client;
const shared = { bundle: true, outdir: "dist", target: "es2022" };
const entryPoints = ["src/host.ts"];
if (pkg.exports["./typert"]) entryPoints.push("src/typert.ts");
if (pkg.bin) entryPoints.push("src/cli.ts");

await rm(shared.outdir, { recursive: true, force: true });
const define: Record<string, string> = {};
if (process.argv.includes("--docs")) {
	const { docsSite } = await import("./docs.ts");
	define.SITE = JSON.stringify(await docsSite());
}

await Promise.all([
	build({
		...shared,
		entryPoints,
		external: Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies }),
		format: "esm",
		platform: "node",
		define,
	}),
	client?.platform === "web" &&
		build({
			...shared,
			entryPoints: ["./src/client"],
			format: "iife",
			globalName: "client",
			platform: "browser",
			external: [
				"react",
				"zod",
				"@deepseek-ai/dsh-client-store",
				"@deepseek-ai/dsh-client-ui-primitives/client",
				...(client.external ?? []),
			],
			banner: {
				js: `window.__ModuleLoader__.load({id:${JSON.stringify(pkg.name)},factory:(require)=>{`,
			},
			footer: { js: "return client;}});" },
			minify: true,
		}),
]);
