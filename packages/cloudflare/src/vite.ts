import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath, URL } from "node:url";
import type { Plugin } from "vite";
import {
	type BrowserSource,
	buildBrowser,
	clientModules,
	type Manifest,
} from "./browser.ts";
import { workspaceRoot } from "./paths.ts";

const require = createRequire(import.meta.url);
const dsh = "@deepseek-ai/dsh-";
const session = `${dsh}api-session-controller`;
const settings = `${dsh}api-settings-controller`;
const replacements = new Map([
	["mtmh-cloudflare/session-controller", session],
	["mtmh-cloudflare/settings-controller", settings],
]);
const workbench = "virtual:mtmh-cloudflare/web";
const workspace = "virtual:mtmh-cloudflare/workspace";
const presets = "virtual:mtmh-cloudflare/presets";
const catalog = "virtual:mtmh-cloudflare/pi-catalog";

export const paths: string[] = ["base", "web-app"].map((name) =>
	dirname(require.resolve(`${dsh}${name}/package.json`)),
);
export const nested: readonly string[] = [`${dsh}agent-preset`];
export const clientOnly: readonly string[] = [`${dsh}client-ui-deliverables`];

export async function build(
	files: Map<string, string>,
	manifests: Map<string, unknown>,
	environment: string,
): Promise<Plugin | undefined> {
	if (!files.has("mtmh-cloudflare/web")) return;
	const modules = new Map<string, BrowserSource>([
		[
			clientModules,
			{
				file: require.resolve(clientModules),
				manifest: require(`${clientModules}/package.json`) as Manifest,
			},
		],
	]);
	for (const [specifier, file] of files) {
		const protocol = replacements.get(specifier);
		if (protocol) {
			modules.set(protocol, {
				file: require.resolve(protocol),
				manifest: require(`${protocol}/package.json`) as Manifest,
				owner: specifier,
			});
		} else {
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
	const virtual = new Map([
		[
			workbench,
			`${code}\nexport const descriptors = [${descriptors.join(",")}];`,
		],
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
	const pkg = (id: string) => files.get(`${dsh}${id}`);
	const sessionPath = modules.get(session)?.file;
	const fetchPolicy = fileURLToPath(
		new URL("./model-fetch.js", import.meta.url),
	);
	const llmVersion = modules.get(`${dsh}llm`)?.manifest.version;
	return {
		name: "mtmh-cloudflare:web",
		enforce: "pre",
		applyToEnvironment: (env) => env.name === environment,
		config: () => ({
			publicDir,
			environments: {
				[environment]: {
					build: {
						rolldownOptions: {
							transform: {
								inject: {
									fetch: [fetchPolicy, "fetch"],
									"globalThis.fetch": [fetchPolicy, "fetch"],
								},
							},
						},
					},
				},
			},
		}),
		resolveId(id, importer) {
			if (virtual.has(id)) return `\0${id}`;
			if (!importer) return;
			if (id === `${dsh}app-boot` && importer === pkg("agent-preset-registry"))
				return `\0${presets}`;
			if (
				id === "@earendil-works/pi-ai/providers/all" &&
				importer === pkg("llm-pi-ai")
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
			if (id === sessionPath || id === pkg("workspace"))
				replace('from "node:fs/promises";', `from "${workspace}";`);
			else if (id === pkg("api-gateway"))
				replace(
					'import WebSocket, { WebSocketServer } from "ws";',
					`const WebSocket = globalThis.WebSocket;
class WebSocketServer { constructor() { throw new Error("Use the Worker WebSocket carrier"); } }`,
				);
			else if (id === pkg("llm"))
				replace(
					'const { version } = createRequire(import.meta.url)("../package.json");',
					`const version = ${JSON.stringify(llmVersion)};`,
				);
			else if (id === pkg("llm-pi-ai")) {
				replace("let directoryFacts;", "let directoryFacts = [];");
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
