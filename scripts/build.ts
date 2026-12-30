import { readFile, rm } from "node:fs/promises";
import { build } from "esbuild";

export async function buildPlugin(define?: Record<string, string>) {
	const pkg = JSON.parse(await readFile("package.json", "utf8"));
	if (!pkg.dsh?.bundle) throw new Error(`Not a DSH plugin: ${pkg.name}`);
	const client = pkg.dsh.client;
	const shared = { bundle: true, outdir: "dist", target: "es2022" };
	const entryPoints = ["src/host.ts"];
	if (pkg.exports["./typert"]) entryPoints.push("src/typert.ts");
	if (pkg.bin) entryPoints.push("src/cli.ts");

	await rm(shared.outdir, { recursive: true, force: true });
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
}

if (import.meta.main) await buildPlugin();
