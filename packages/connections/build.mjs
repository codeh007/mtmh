import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const { name } = JSON.parse(
	await readFile(new URL("./package.json", import.meta.url), "utf8"),
);

await build({
	entryPoints: ["src/index.tsx"],
	bundle: true,
	format: "esm",
	platform: "browser",
	target: "es2022",
	jsx: "automatic",
	packages: "external",
	loader: { ".css": "text" },
	outfile: "dist/index.js",
});

await build({
	entryPoints: {
		server: "src/server.ts",
		service: "src/service.ts",
		host: "src/plugin.ts",
		navigation: "src/navigation.ts",
	},
	bundle: true,
	format: "esm",
	platform: "node",
	target: "es2022",
	external: ["zod", "@deepseek-ai/schemastery"],
	outdir: "dist",
});

await build({
	entryPoints: ["src/client/index.tsx"],
	bundle: true,
	format: "iife",
	globalName: "client",
	platform: "browser",
	target: "es2022",
	jsx: "automatic",
	external: ["react", "zod", "@deepseek-ai/dsh-client-ui-primitives/client"],
	loader: { ".css": "text" },
	define: { "process.env.NODE_ENV": '"production"' },
	banner: {
		js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(name)}, factory: (require) => {`,
	},
	footer: { js: "return client; } });" },
	minify: true,
	outfile: "dist/client.js",
});
