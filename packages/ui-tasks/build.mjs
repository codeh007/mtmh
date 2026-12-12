import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const { name } = JSON.parse(
	await readFile(new URL("./package.json", import.meta.url), "utf8"),
);
execFileSync("tsc", [], { stdio: "inherit" });
await Promise.all([
	build({
		entryPoints: ["src/host.ts", "src/navigation.ts"],
		outdir: "dist",
		bundle: true,
		format: "esm",
		platform: "neutral",
		external: ["@deepseek-ai/schemastery", "zod"],
		target: "es2022",
		minify: true,
	}),
	build({
		entryPoints: ["src/client/index.tsx"],
		outfile: "dist/client.js",
		bundle: true,
		format: "iife",
		globalName: "client",
		target: "es2022",
		jsx: "automatic",
		external: ["react", "zod"],
		loader: { ".css": "text" },
		define: { "process.env.NODE_ENV": '"production"' },
		banner: {
			js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(name)}, factory: (require) => {`,
		},
		footer: { js: "return client; } });" },
		minify: true,
	}),
]);
