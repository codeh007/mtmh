import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const { name } = JSON.parse(
	await readFile(new URL("./package.json", import.meta.url), "utf8"),
);
execFileSync("tsc", [], { stdio: "inherit" });
await build({
	entryPoints: ["src/host.ts"],
	bundle: true,
	format: "esm",
	platform: "neutral",
	target: "es2022",
	outfile: "dist/host.js",
});
await build({
	entryPoints: ["src/client/index.tsx"],
	bundle: true,
	format: "iife",
	globalName: "client",
	platform: "browser",
	target: "es2022",
	jsx: "automatic",
	external: [
		"react",
		"react/jsx-runtime",
		"@deepseek-ai/dsh-client-ui-primitives/client",
	],
	loader: { ".css": "text" },
	define: { "process.env.NODE_ENV": '"production"' },
	banner: {
		js: `window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory:(require)=>{`,
	},
	footer: { js: "return client;}});" },
	minify: true,
	outfile: "dist/client.js",
});
await build({
	entryPoints: ["src/client/components.tsx"],
	bundle: true,
	format: "esm",
	platform: "browser",
	target: "es2022",
	jsx: "automatic",
	external: [
		"react",
		"react/jsx-runtime",
		"@deepseek-ai/dsh-client-ui-primitives/client",
	],
	loader: { ".css": "text" },
	outfile: "dist/components.js",
});
