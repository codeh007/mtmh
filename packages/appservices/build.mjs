import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const { name, dsh } = JSON.parse(
	await readFile(new URL("./package.json", import.meta.url), "utf8"),
);
execFileSync("tsc", [], { stdio: "inherit" });
await Promise.all([
	build({
		entryPoints: ["src/host.ts", "src/navigation.ts", "src/server.ts"],
		bundle: true,
		format: "esm",
		platform: "neutral",
		target: "es2022",
		outdir: "dist",
		minify: true,
		external: ["zod"],
	}),
	build({
		entryPoints: ["src/client/index.tsx"],
		bundle: true,
		format: "iife",
		globalName: "client",
		platform: "browser",
		target: "es2022",
		jsx: "automatic",
		external: dsh.client.external,
		loader: { ".css": "text" },
		define: { "process.env.NODE_ENV": '"production"' },
		banner: {
			js: `window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory:(require)=>{`,
		},
		footer: { js: "return client;}});" },
		minify: true,
		outfile: "dist/client.js",
	}),
]);
