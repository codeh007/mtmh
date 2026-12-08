import { build } from "esbuild";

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
	entryPoints: ["src/server.ts"],
	bundle: true,
	format: "esm",
	platform: "node",
	target: "es2022",
	packages: "external",
	outfile: "dist/server.js",
});
