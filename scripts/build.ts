import { execFileSync } from "node:child_process";
import { access, glob, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type BuildOptions, build } from "esbuild";
import { docsSite } from "./docs.ts";

type Export = string | { types?: string; import?: string; default?: string };

interface Manifest {
	name: string;
	exports: Record<string, Export>;
	dsh?: {
		client?: { platform: string; inject?: string[]; external?: string[] };
	};
	dependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
}

const platformModules = [
	"react",
	"react/jsx-runtime",
	"react-dom",
	"react-dom/client",
	"@deepseek-ai/cordis",
	"zod",
	"@tanstack/react-virtual",
	"@deepseek-ai/dsh-client-store",
	"@deepseek-ai/dsh-client-ui-slots",
	"@deepseek-ai/dsh-client-ui-primitives",
	"@deepseek-ai/dsh-client-ui-primitives/client",
	"@deepseek-ai/dsh-client-ui-dockkit",
] as const;

async function sourceFile(
	dir: string,
	types: string | undefined,
	output: string,
) {
	const stem = types?.startsWith("./dist/types/")
		? join(
				dir,
				"src",
				types.slice("./dist/types/".length).replace(/\.d\.ts$/, ""),
			)
		: join(dir, "src", output.slice("./dist/".length, -3));
	for (const suffix of [".tsx", ".ts"]) {
		const path = stem + suffix;
		try {
			await access(path);
			return path;
		} catch {}
	}
	throw new Error(`No TypeScript source for ${output} in ${dir}`);
}

async function buildWeb(file: string) {
	const dir = dirname(file);
	const pkg: Manifest = JSON.parse(await readFile(file, "utf8"));
	if (pkg.dsh?.client?.platform !== "web") return;
	const entry = pkg.exports["./client"];
	if (typeof entry === "string" && entry.startsWith("./assets/")) return;

	const host: Record<string, string> = {};
	const browser: Record<string, string> = {};
	let factory: string | undefined;
	const moduleIds = new Set([
		...platformModules,
		...Object.keys(pkg.dependencies ?? {}),
		...Object.keys(pkg.optionalDependencies ?? {}),
		...(pkg.dsh.client.external ?? []),
	]);
	for (const [key, value] of Object.entries(pkg.exports)) {
		const entry = typeof value === "string" ? { default: value } : value;
		let output = entry.default;
		if (key === "./client") {
			factory = output;
			if (entry.import === output) continue;
			output = entry.import;
		}
		if (!output?.startsWith("./dist/") || !output.endsWith(".js")) continue;
		const name = output.slice("./dist/".length, -3);
		const source = await sourceFile(dir, entry.types, output);
		const entries =
			key === "./client" || source.includes("/client/") ? browser : host;
		entries[name] = source;
	}
	if (!factory || !host.host) throw new Error(`Missing Web exports in ${file}`);
	let factorySource: string | undefined;
	for (const source of [
		"src/client/index.tsx",
		"src/client/index.ts",
		"src/client.tsx",
		"src/client.ts",
	]) {
		try {
			await access(join(dir, source));
			factorySource = join(dir, source);
			break;
		} catch {}
	}
	if (!factorySource) throw new Error(`Missing Web client source in ${file}`);

	await rm(join(dir, "dist"), { recursive: true, force: true });
	execFileSync("tsc", [], { cwd: dir, stdio: "inherit" });
	const shared = { absWorkingDir: dir, bundle: true, target: "es2022" };
	const client = {
		...shared,
		platform: "browser",
		jsx: "automatic",
		loader: { ".css": "text" },
	} satisfies BuildOptions;
	const hasLibrary = Object.keys(browser).length > 0;
	const site = pkg.name === "mtmh-docs" ? await docsSite(dir) : undefined;
	await Promise.all([
		build({
			...shared,
			entryPoints: host,
			outdir: "dist",
			format: "esm",
			platform: "node",
			external: Object.keys({
				...pkg.dependencies,
				...pkg.optionalDependencies,
			}),
			define: site && { SITE: JSON.stringify(site) },
			minify: !site && !hasLibrary,
		}),
		build({
			...client,
			entryPoints: [factorySource],
			outfile: factory,
			format: "iife",
			globalName: "client",
			external: [...moduleIds],
			define: { "process.env.NODE_ENV": '"production"' },
			banner: {
				js: `window.__ModuleLoader__.load({id:${JSON.stringify(pkg.name)},factory:(require)=>{`,
			},
			footer: { js: "return client;}});" },
			minify: true,
		}),
		hasLibrary &&
			build({
				...client,
				entryPoints: browser,
				outdir: "dist",
				format: "esm",
				packages: "external",
			}),
	]);
}

if (process.cwd() === resolve(import.meta.dirname, "..")) {
	for await (const file of glob("packages/*/package.json")) {
		await buildWeb(resolve(file));
	}
} else {
	await buildWeb(resolve("package.json"));
}
