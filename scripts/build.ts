import { build } from "esbuild";
import { docsSite } from "./docs.ts";

const dir = process.cwd();
const site = await docsSite(dir);
const shared = { absWorkingDir: dir, bundle: true, sourcemap: true } as const;
await Promise.all([
	build({
		...shared,
		entryPoints: ["src/host.ts"],
		outfile: "dist/host.js",
		format: "esm",
		platform: "node",
		define: { SITE: JSON.stringify(site) },
	}),
	build({
		...shared,
		entryPoints: ["src/client.ts"],
		outfile: "dist/client.js",
		format: "iife",
		globalName: "client",
		platform: "browser",
		banner: {
			js: 'window.__ModuleLoader__.load({id:"mtmh-docs",factory:()=>{',
		},
		footer: { js: "return client;}});" },
		minify: true,
	}),
]);
