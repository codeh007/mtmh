import { hash } from "node:crypto";
import {
	copyFile,
	glob,
	mkdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { createRequire, findPackageJSON } from "node:module";
import { basename, dirname, join, resolve, sep } from "node:path";
import { URL } from "node:url";
import {
	bootInjections,
	orderByModuleGraph,
	type WebBootEntry,
	type WebBootGraph,
} from "@deepseek-ai/dsh-client-modules";

const require = createRequire(import.meta.url);
const frontend = "@deepseek-ai/dsh-web-frontend";
export const clientModules = "@deepseek-ai/dsh-client-modules";

export interface Manifest {
	name: string;
	version: string;
	root?: string;
	exports?: Record<string, unknown>;
	dsh?: {
		client?: {
			platform: string;
			inject?: string[];
			external?: string[];
			immediately?: boolean;
		};
	};
}

export interface BrowserSource {
	file: string;
	manifest: Manifest;
	owner?: string;
}

function revision(data: string) {
	return hash("sha256", data).slice(0, 24);
}

function encodedPath(file: string) {
	return file
		.split(sep)
		.map((part) =>
			encodeURIComponent(part).replace(
				/[!'()*]/g,
				(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
			),
		)
		.join("/");
}

function stripSourceMap(code: string) {
	return code.replace(/\/\/# sourceMappingURL=[^\r\n]*\r?\n?$/u, "");
}

export async function buildBrowser(rows: ReadonlyMap<string, BrowserSource>) {
	const index = require.resolve(`${frontend}/dist/index.html`);
	const publicDir = resolve(".tmp/mtmh-cloudflare-web-assets");
	const assets = new Map<string, string>();
	await rm(publicDir, { recursive: true, force: true });
	await mkdir(publicDir, { recursive: true });
	async function asset(
		file: string,
		source: { file: string } | { text: string },
		route?: string,
	) {
		const destination = join(publicDir, file);
		const path = `/${encodedPath(file)}`;
		await mkdir(dirname(destination), { recursive: true });
		if ("file" in source) await copyFile(source.file, destination);
		else await writeFile(destination, source.text);
		assets.set(route ?? path, path);
	}
	const entries: WebBootEntry[] = [];
	for (const [id, { file, manifest }] of rows) {
		const client = manifest.dsh?.client;
		if (client?.platform !== "web") continue;
		const entry = manifest.exports?.["./client"];
		const browser =
			typeof entry === "string"
				? entry
				: (entry as { default?: string } | undefined)?.default;
		if (!browser)
			throw new Error(
				`${id} declares a Web client but has no default ./client entry`,
			);
		const root = manifest.root ?? dirname(findPackageJSON(id, file) ?? file);
		const clientPath = resolve(root, browser);
		const cwd = dirname(clientPath);
		const text = stripSourceMap(await readFile(clientPath, "utf8"));
		const chunks = new Map<string, string>();
		const files = glob("client.*.js", {
			cwd,
			exclude: [basename(clientPath), "client.node.js", "client.node.*.js"],
		});
		for (const name of (await Array.fromAsync(files)).sort()) {
			chunks.set(name, stripSourceMap(await readFile(join(cwd, name), "utf8")));
		}
		const rev = revision(
			JSON.stringify([
				revision(text),
				[...chunks].map(([name, js]) => [name, revision(js)]),
			]),
		);
		const url = `plugins/??${id}/client.js&rev=${rev}`;
		await asset(`plugins/${rev}.js`, { text }, `/${url}`);
		for (const [name, js] of chunks) {
			const file = join("plugins", id, name);
			await asset(
				file,
				{ text: js },
				`/plugins/${id}/${encodedPath(name)}?rev=${rev}`,
			);
		}
		if (manifest.exports?.["./assets/*"] === "./lib/assets/*") {
			for await (const name of glob("assets/**/*.*", {
				cwd,
				exclude: ["**/*.map"],
			})) {
				await asset(
					join("plugins", id, name),
					{ file: join(cwd, name) },
					`/plugins/${id}/${encodedPath(name)}`,
				);
			}
		}
		const { inject, external, immediately } = client;
		entries.push({ id, rev, url, inject, external, immediately });
	}
	const ordered = orderByModuleGraph(entries);
	const batches: WebBootGraph["batches"] = ordered.map(({ id, rev, url }) => ({
		phase: id === clientModules ? "bootstrap" : "application",
		entries: [id],
		rev,
		url,
	}));
	const graph: WebBootGraph = {
		rev: revision(JSON.stringify({ entries: ordered, batches })),
		release: { version: require(`${frontend}/package.json`).version },
		entries: ordered,
		batches,
	};
	const dist = dirname(index);
	for await (const file of glob("**/*.*", {
		cwd: dist,
		exclude: ["index.html", "**/*.map"],
	})) {
		const source = join(dist, file);
		if (file === "manifest.webmanifest") {
			const manifest = JSON.parse(await readFile(source, "utf8"));
			await asset(file, {
				text: JSON.stringify({
					...manifest,
					start_url: "/harness",
					scope: "/harness",
				}),
			});
		} else await asset(file, { file: source });
	}
	const renderer = require.resolve(
		"@deepseek-ai/dsh-host-webserver/src/injections.ts",
	);
	const projection = require.resolve(
		`${clientModules}/src/config-projection.ts`,
	);
	const transport = await readFile(
		new URL("../assets/browser-client.js", import.meta.url),
		"utf8",
	);
	const owners = ordered.flatMap(({ id }) => {
		const owner = rows.get(id)?.owner;
		return owner === undefined ? [] : [[id, owner]];
	});
	return {
		publicDir,
		code: `import { createHash } from "node:crypto";
import { renderIndexInjections } from ${JSON.stringify(renderer)};
import { syncedValues } from ${JSON.stringify(projection)};
export const assetFiles = new Map(${JSON.stringify([...assets])});
const owners = new Map(${JSON.stringify(owners)});
const injections = ${JSON.stringify(bootInjections(graph))};
const graph = injections.find(row => row.name === "__DSH_BOOT__").value;
const html = ${JSON.stringify(await readFile(index, "utf8"))};
export function renderWeb(access, plugins, view) {
	const fibers = new Map(Array.from(plugins, entry => [entry.options.name, entry.fiber]));
	const entries = graph.entries.map(entry => {
		const fiber = fibers.get(owners.get(entry.id) ?? entry.id);
		const schema = fiber?.runtime?.Config;
		if (!schema?.toJSON || !fiber.effectiveConfig) return entry;
		const config = syncedValues(schema, fiber.effectiveConfig, entry.id);
		return config === undefined ? entry : { ...entry, config };
	});
	const { batches } = graph;
	const rev = createHash("sha256").update(JSON.stringify({ entries, batches })).digest("hex").slice(0, 24);
	return renderIndexInjections(html, [
		...injections.map(row => row.name === "__DSH_BOOT__" ? { ...row, value: { ...graph, entries, rev } } : row),
		{ kind: "global", name: "__DSH_REMOTE_ACCESS__", value: access },
		{ kind: "global", name: "__MTM_WORKBENCH_VIEW__", value: view },
		{ kind: "script", placement: "head", text: ${JSON.stringify(transport)} },
	]);
}`,
	};
}
