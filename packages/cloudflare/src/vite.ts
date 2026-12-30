import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath, URL } from "node:url";
import type { Plugin } from "vite";
import type { BrowserSource, Manifest } from "./browser.ts";
import { workspaceRoot } from "./paths.ts";

export { readWorkerManifest, workspaceGroup } from "./manifest.ts";

const require = createRequire(import.meta.url);
const dsh = "@deepseek-ai/dsh-";
const session = `${dsh}api-session-controller`;
const settings = `${dsh}api-settings-controller`;
const replacements = new Map([
	["@mtmh/cloudflare/session-controller", session],
	["@mtmh/cloudflare/settings-controller", settings],
]);
const workbench = "virtual:mtmh-cloudflare/web";
const workspace = "virtual:mtmh-cloudflare/workspace";
const presets = "virtual:mtmh-cloudflare/presets";
const catalog = "virtual:mtmh-cloudflare/pi-catalog";

export const paths = [
	dirname(import.meta.dirname),
	...["base", "web-app"].map((name) =>
		dirname(require.resolve(`${dsh}${name}/package.json`)),
	),
];
export const nested: readonly string[] = [`${dsh}agent-preset`];
export const clientOnly: readonly string[] = [`${dsh}client-ui-deliverables`];

async function buildWeb(
	files: Map<string, string>,
	manifests: Map<string, unknown>,
	hostNames: Iterable<string>,
): Promise<{ publicDir: string; code: string }> {
	const { buildBrowser, clientModules } = await import("./browser.ts");
	const bundled = (id: string, owner?: string): BrowserSource => {
		const metadata = require.resolve(`${id}/package.json`);
		return {
			file: require.resolve(id),
			manifest: { ...require(metadata), root: dirname(metadata) },
			owner,
		};
	};
	const modules = new Map<string, BrowserSource>([
		[clientModules, bundled(clientModules)],
	]);
	for (const specifier of hostNames) {
		const file = files.get(specifier);
		if (!file) continue;
		const protocol = replacements.get(specifier);
		if (protocol) modules.set(protocol, bundled(protocol, specifier));
		else {
			const manifest = manifests.get(specifier) as Manifest;
			if (specifier === manifest.name)
				modules.set(specifier, { file, manifest });
		}
	}
	const descriptors = Array.from(modules, ([id, { file, manifest }]) => {
		if (!manifest.exports?.["./typert"]) return [];
		const path = createRequire(file).resolve(`${id}/typert`);
		return `[${JSON.stringify(id)},()=>import(${JSON.stringify(path)}).then(m=>m.TYPERT)]`;
	}).flat();
	const { publicDir, code } = await buildBrowser(modules);
	return {
		publicDir,
		code: `${code}\nexport const descriptors = [${descriptors.join(",")}];`,
	};
}

export async function build(
	files: Map<string, string>,
	manifests: Map<string, unknown>,
	environment: string,
	hostNames: Iterable<string> = files.keys(),
): Promise<Plugin | undefined> {
	const pkg = (id: string) => files.get(`${dsh}${id}`);
	const llm = pkg("llm");
	const pi = pkg("llm-pi-ai");
	const piProvider = pkg("llm-pi-ai/provider");
	const gateway = pkg("api-gateway");
	const registry = pkg("agent-preset-registry");
	const sessionPath =
		pkg("api-session-controller") ??
		(files.has("@mtmh/cloudflare/session-controller")
			? require.resolve(session)
			: undefined);
	const workspacePath = pkg("workspace");
	if (
		files.has("@mtmh/cloudflare/dispatch") !== files.has("@mtmh/cloudflare/web")
	) {
		throw new Error(
			"The Worker composition must select both dispatch and workbench Web, or neither",
		);
	}
	const web = files.has("@mtmh/cloudflare/web")
		? await buildWeb(files, manifests, hostNames)
		: undefined;
	if (
		!web &&
		!llm &&
		!pi &&
		!piProvider &&
		!gateway &&
		!registry &&
		!sessionPath &&
		!workspacePath
	)
		return;

	const virtual = new Map([
		[
			workspace,
			`export async function realpath(path) { if (path !== ${JSON.stringify(workspaceRoot)}) throw new Error("Invalid workspace"); return path; }
export { realpath as mkdir }; export async function stat(path) { await realpath(path); return {isDirectory:()=>true}; }`,
		],
		[
			presets,
			"export const prepareProfileEntries = (_, rows) => structuredClone([...rows]);",
		],
		[
			catalog,
			`export { createModels as builtinModels } from ${JSON.stringify(fileURLToPath(import.meta.resolve("@earendil-works/pi-ai/models")))};
export const builtinProviders = () => [], getBuiltinModels = builtinProviders, getAllBuiltinModels = builtinProviders;`,
		],
	]);
	if (web) virtual.set(workbench, web.code);
	const fetchPolicy = fileURLToPath(
		new URL("./model-fetch.js", import.meta.url),
	);
	const llmVersion = (manifests.get(`${dsh}llm`) as Manifest | undefined)
		?.version;
	return {
		name: "@mtmh/cloudflare",
		enforce: "pre",
		applyToEnvironment: (env) => env.name === environment,
		config: () => web && { publicDir: web.publicDir },
		resolveId(id, importer) {
			if (virtual.has(id)) return `\0${id}`;
			if (!importer) return;
			if (id === `${dsh}app-boot` && importer === registry)
				return `\0${presets}`;
			if (
				id === "@earendil-works/pi-ai/providers/all" &&
				(importer === pi || importer === piProvider)
			)
				return `\0${catalog}`;
			if (id === "rrule" && importer.includes(`/dsh-util-time/`))
				return createRequire(importer).resolve(id);
			return undefined;
		},
		load(id) {
			return id.startsWith("\0") ? virtual.get(id.slice(1)) : undefined;
		},
		transform(code, id) {
			const replace = (from: string, to: string) => {
				if (code.split(from).length !== 2)
					throw new Error(`Review the Workerd adapter for ${id}: ${from}`);
				code = code.replace(from, to);
			};
			if (id === sessionPath || id === workspacePath)
				replace('from "node:fs/promises";', `from "${workspace}";`);
			else if (id === gateway)
				replace(
					'import WebSocket, { WebSocketServer } from "ws";',
					`const WebSocket = globalThis.WebSocket;
class WebSocketServer { constructor() { throw new Error("Use the Worker WebSocket carrier"); } }`,
				);
			else if (id === llm)
				replace(
					'const { version } = createRequire(import.meta.url)("../package.json");',
					`const version = ${JSON.stringify(llmVersion)};`,
				);
			else if (id === pi) {
				replace("let directoryFacts;", "let directoryFacts = [];");
				replace(
					"response = await fetch(url, {",
					"response = await fetchModel(url, {",
				);
				replace(
					"snapshot.models.streamSimple(model, context, {",
					"snapshot.models.streamSimple(model, context, { fetch: fetchModel,",
				);
				code = `import { fetch as fetchModel } from ${JSON.stringify(fetchPolicy)};\n${code}`;
				replace(
					"await credentials.resolve(ref)",
					"await credentials.resolve(ref, profile)",
				);
				replace(
					"() => storedDiscoveryProfile(request.provider)",
					`() => {
	const target = profiles().get(request.provider);
	if (target?.baseURL !== request.baseURL || target?.api !== request.api) return;
	return storedDiscoveryProfile(request.provider);
}`,
				);
			} else return;
			return { code, map: null };
		},
	};
}
