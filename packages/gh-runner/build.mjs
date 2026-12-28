import { build } from "esbuild";

await Promise.all([
	build({
		entryPoints: { host: "src/host.ts", typert: "src/remote.ts" },
		outdir: "dist",
		bundle: true,
		packages: "external",
		platform: "node",
		format: "esm",
		target: "es2022",
	}),
	build({
		entryPoints: ["src/client.ts"],
		outfile: "dist/client.js",
		bundle: true,
		format: "iife",
		globalName: "client",
		platform: "browser",
		external: [
			"react",
			"zod",
			"@deepseek-ai/cordis",
			"@deepseek-ai/dsh-client-*",
		],
		minify: true,
		banner: {
			js: 'window.__ModuleLoader__.load({id:"mtmh-gh-runner",factory:(require)=>{',
		},
		footer: { js: "return client;}});" },
	}),
]);
