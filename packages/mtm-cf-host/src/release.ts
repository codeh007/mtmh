import type { WebBootGraph } from "@deepseek-ai/dsh-client-modules";
import { parse as parseModule } from "acorn";
import { checkClient, checkHost } from "./compiled.ts";
import { graph, reserved, template, unbranded } from "./distribution.js";
import { download, npmPlugin } from "./import.ts";
import {
	applyPatch,
	type Bundle,
	claimProfile,
	clientPackage,
	managementActions,
	type PatchRow,
	type Profile,
	pluginOrder,
	rowConflict,
	validatePlugin,
} from "./plugins.ts";
import { extensionPath } from "./resources.ts";

export interface Catalog {
	get(key: string): Promise<ArrayBuffer | null>;
	list(): Promise<string[]>;
	current(): Promise<{ revision: number; profile: string }>;
	commit(
		revision: number,
		profile: string,
		seal: boolean,
		restricted: boolean,
	): Promise<void>;
	confirm(
		proof: string,
		origin: string,
		revision: number,
		digest: string,
	): Promise<boolean>;
}

export interface Artifact extends Bundle {
	dsh: string;
	host: string;
	client: string;
	actions: string[];
	routes?: Record<string, string>;
}

export type Manifest = Omit<Artifact, "digest" | "rowId"> & { rowId?: string };

const sha = /^[a-f0-9]{64}$/;
const builtins = new Set([...graph.entries.map(({ id }) => id), ...reserved]);
const json = (value: unknown) =>
	JSON.stringify(value).replaceAll("<", "\\u003c");

export async function digest(data: ArrayBuffer | Uint8Array<ArrayBuffer>) {
	return new Uint8Array(await crypto.subtle.digest("SHA-256", data)).toHex();
}

export async function blob(bucket: Catalog, id: string) {
	if (!sha.test(id)) throw new Error("Invalid artifact id");
	const value = await bucket.get(id);
	if (!value || (await digest(value)) !== id)
		throw new Error("Missing or corrupt artifact");
	return value;
}

export async function asset(
	bucket: Catalog,
	url: URL,
	profile: Profile,
	head = false,
): Promise<Response> {
	const path =
		url.pathname === "/plugins/" && url.search.startsWith("??")
			? `/plugins/${url.searchParams.get("rev")}.js`
			: url.pathname;
	const id = /^\/plugins\/([a-f0-9]{64})\.js$/.exec(path)?.[1];
	if (!id) return new Response(null, { status: 404 });
	for await (const plugin of selected(bucket, profile)) {
		if (plugin.client !== id) continue;
		return new Response(head ? null : await blob(bucket, id), {
			headers: {
				"content-type": "text/javascript",
				"cache-control": "public, max-age=31536000, immutable",
				"x-content-type-options": "nosniff",
				etag: `"${id}"`,
			},
		});
	}
	return new Response(null, { status: 404 });
}

function parse(bytes: ArrayBuffer): Omit<Artifact, "digest"> {
	const {
		name,
		rowId = name,
		...fields
	}: Manifest = JSON.parse(
		new TextDecoder("utf-8", { fatal: true }).decode(bytes),
	);
	const item = { name, rowId, ...fields };
	validatePlugin(item, builtins);
	if (!graph.release || item.dsh !== graph.release.version)
		throw new Error("Plugin requires a different DSH version");
	if (
		typeof item.host !== "string" ||
		typeof item.client !== "string" ||
		!sha.test(item.host) ||
		!sha.test(item.client) ||
		(item.authority !== undefined &&
			(typeof item.authority !== "string" ||
				!sha.test(item.authority) ||
				item.settings !== undefined ||
				item.actions?.length !== 0)) ||
		!Array.isArray(item.actions) ||
		new Set(item.actions).size !== item.actions.length ||
		!item.actions.every(
			(action) =>
				typeof action === "string" &&
				/^[a-zA-Z][\w-]*\/[a-zA-Z][\w-]*$/.test(action) &&
				!managementActions.includes(action),
		) ||
		(item.routes !== undefined &&
			(!item.routes ||
				typeof item.routes !== "object" ||
				Array.isArray(item.routes) ||
				!Object.entries(item.routes).every(
					([path, action]) =>
						extensionPath.test(path) &&
						/^\/[\w-]+\/[\w-]+$/.test(path) &&
						item.actions.includes(action),
				)))
	)
		throw new Error("Incompatible plugin artifact");
	return item;
}

async function checkModules(
	item: Omit<Artifact, "digest">,
	load: (id: string) => Promise<ArrayBuffer>,
) {
	const ids = [item.host, item.client];
	if (item.authority) ids.push(item.authority);
	const files = await Promise.all(ids.map(load));
	const [host, client, authority] = files;
	const decoder = new TextDecoder("utf-8", { fatal: true });
	checkHost(decoder.decode(host));
	checkClient(decoder.decode(client), item);
	if (authority) {
		const { body } = parseModule(decoder.decode(authority), {
			ecmaVersion: "latest",
			sourceType: "module",
		});
		if (
			!body.some(
				(node) =>
					node.type === "ExportNamedDeclaration" &&
					((node.declaration?.type === "ClassDeclaration" &&
						node.declaration.id.name === "Authority") ||
						node.specifiers.some(
							({ exported }) =>
								exported.type === "Identifier" && exported.name === "Authority",
						)),
			)
		)
			throw new Error("Expected an Authority export");
	}
	return files;
}

export async function prepareExtension(address: string, origin: string) {
	if (!graph.release) throw new Error("Missing DSH release");
	let manifest: ArrayBuffer;
	let item: Omit<Artifact, "digest">;
	let files: ArrayBuffer[];
	if (address.startsWith("https://")) {
		const url = new URL(address);
		if (url.username || url.password || url.hash || url.origin === origin)
			throw new Error("需要站外 HTTPS 插件清单");
		manifest = await download(url, 256 * 1024);
		item = parse(manifest);
		files = await checkModules(item, async (id) => {
			const file = await download(new URL(`blobs/${id}`, url), 4 * 1024 * 1024);
			if ((await digest(file)) !== id) throw new Error("插件摘要不符");
			return file;
		});
	} else {
		const pkg = await npmPlugin(
			address.replace(/^npm:/, ""),
			graph.release.version,
		);
		files = [pkg.host, pkg.client];
		const [host, client] = await Promise.all(files.map(digest));
		manifest = new TextEncoder().encode(
			JSON.stringify({ ...pkg.manifest, host, client }),
		).buffer;
		item = parse(manifest);
	}
	const { name, version, dsh, authority, actions } = item;
	const details = [
		`DSH ${dsh}`,
		authority ? "身份插件（管理登录与权限）" : "普通插件",
		...actions,
	];
	return { name, version, details, manifest, files };
}

export async function artifact(bucket: Catalog, id: string): Promise<Artifact> {
	return { ...parse(await blob(bucket, id)), digest: id };
}

export async function checkArtifact(bucket: Catalog, id: string) {
	const item = await artifact(bucket, id);
	await checkModules(item, (key) => blob(bucket, key));
	return item;
}

export async function prepareProfile(
	bucket: Catalog,
	profile: Profile,
	rows: readonly PatchRow[],
): Promise<Profile> {
	if (profile.pending)
		throw new Error("Continue or skip the pending installation first");
	const plugins = new Map<string, Artifact>();
	const ordinary: PatchRow[] = [];
	let provider: Artifact | undefined;
	for (const { id, name, digest, config, disabled } of rows) {
		const item = await checkArtifact(bucket, digest);
		plugins.set(digest, item);
		if (item.authority) {
			if (
				provider ||
				item.name !== name ||
				id !== name ||
				config !== undefined ||
				(disabled !== undefined && disabled !== false)
			)
				throw new Error(
					"Expected one enabled, unconfigured authority with matching id and name",
				);
			provider = item;
		} else {
			ordinary.push({
				id,
				name,
				digest,
				...(config !== undefined && { config }),
				...(disabled !== undefined && { disabled }),
			});
		}
	}
	const { authority } = profile;
	if (authority) {
		const pin = profile.installed[authority.name];
		if (
			!pin?.enabled ||
			pin.patch ||
			(provider &&
				(provider.name !== authority.name || provider.digest !== pin.digest))
		)
			throw new Error("Cannot replace the selected authority in a site patch");
		provider ??= await checkArtifact(bucket, pin.digest);
		if (!provider.authority || provider.name !== authority.name)
			throw new Error("Invalid authority selection");
		plugins.set(provider.digest, provider);
	}
	let base = profile;
	if (provider && !authority?.active) {
		base = claimProfile(
			profile,
			provider,
			authority && profile.installed[authority.name].generation,
		);
		if (ordinary.length) layout(base, [provider]);
	}
	for (const { digest, patch } of Object.values(base.installed)) {
		if (!patch && !plugins.has(digest))
			plugins.set(digest, await artifact(bucket, digest));
	}
	const items = [...plugins.values()];
	const next = applyPatch(base, ordinary, items);
	layout(
		next,
		items.filter(({ name }) => next.installed[name].enabled),
	);
	if (base !== profile && ordinary.length)
		return { ...base, pending: ordinary };
	return next;
}

export async function catalog(
	bucket: Catalog,
	unavailable?: Map<string, string>,
) {
	const keys = await bucket.list();
	if (keys.length > 64) throw new Error("Plugin catalog exceeds site limit");
	const entries = await Promise.all(
		keys.map(async (id) => {
			const bytes = await blob(bucket, id);
			try {
				return { ...parse(bytes), digest: id };
			} catch (error) {
				const { name, version } = JSON.parse(new TextDecoder().decode(bytes));
				unavailable?.set(
					`${name}@${version}`,
					error instanceof Error
						? error.message
						: "Incompatible plugin artifact",
				);
				return null;
			}
		}),
	);
	return entries.filter((item) => item !== null);
}

export function permissions(profile: Profile, artifacts: Artifact[]) {
	const scopes: Record<string, string> = {};
	const routes = new Map<string, string>();
	for (const item of artifacts) {
		const pin = profile.installed[item.name];
		if (!pin?.enabled || pin.digest !== item.digest) continue;
		for (const action of item.actions) {
			if (!pin.generation || Object.hasOwn(scopes, action))
				throw new Error("Missing or duplicate operation owner");
			scopes[action] = `${pin.generation}:${item.digest}:${action}`;
		}
		for (const [path, action] of Object.entries(item.routes ?? {})) {
			if (routes.has(path)) throw new Error("Duplicate RPC route");
			routes.set(path, action);
		}
	}
	return { scopes, routes };
}

export class ClientDependencyError extends Error {}

function layout(profile: Profile, active: Artifact[]) {
	const base = profile.brand === false ? unbranded : graph;
	const loaded = new Set(base.entries.map(({ id }) => id));
	const available = new Map(active.map((item) => [item.name, item]));
	const stack = new Set<string>();
	const ordered: Artifact[] = [];
	function visit(item: Artifact) {
		const { name, inject = [], external = [] } = item;
		if (loaded.has(name)) return;
		if (stack.has(name))
			throw new ClientDependencyError(
				`Client dependency cycle: ${[...stack, name].join(" -> ")}`,
			);
		stack.add(name);
		for (const id of [...inject, ...external.map(clientPackage)]) {
			if (id === undefined || loaded.has(id)) continue;
			const dependency = available.get(id);
			if (!dependency)
				throw new ClientDependencyError(
					`Plugin ${name} requires enabled client ${id}`,
				);
			visit(dependency);
		}
		stack.delete(name);
		loaded.add(name);
		ordered.push(item);
	}
	for (const item of active) visit(item);
	return { base, ordered, ...permissions(profile, active) };
}

async function* selected(bucket: Catalog, profile: Profile) {
	for (const name of Object.keys(profile.installed).sort(
		pluginOrder(profile),
	)) {
		const item = profile.installed[name];
		if (!item.enabled) continue;
		const plugin = await artifact(bucket, item.digest);
		if (name !== plugin.name) throw new Error("Unexpected plugin identity");
		if (!!plugin.authority !== (name === profile.authority?.name))
			throw new Error("Invalid authority selection");
		yield plugin;
	}
}

export async function compose(bucket: Catalog, profile: Profile) {
	const active: Artifact[] = [];
	for await (const plugin of selected(bucket, profile)) {
		const conflict = rowConflict(plugin, active);
		if (conflict) throw new Error(conflict);
		await blob(bucket, plugin.client);
		active.push({
			...plugin,
			settings: profile.installed[plugin.name].patch?.config ?? plugin.settings,
		});
	}
	const { base, ordered, scopes, routes } = layout(profile, active);
	const clients = ordered.map(
		({
			name,
			client,
			inject,
			external,
			immediately = true,
			settings,
			clientSettings,
		}) => {
			const fields =
				settings && clientSettings
					? clientSettings
							.filter((key) => Object.hasOwn(settings, key))
							.map((key) => [key, settings[key]])
					: [];
			return {
				id: name,
				url: `plugins/${client}.js`,
				rev: client,
				immediately,
				inject,
				external,
				...(fields.length > 0 && { config: Object.fromEntries(fields) }),
			};
		},
	);
	const key = await digest(
		new TextEncoder().encode(
			JSON.stringify([base.rev, active.map(({ digest }) => digest), clients]),
		),
	);
	const current: WebBootGraph = {
		...base,
		rev: key,
		entries: [...base.entries, ...clients],
		batches: [
			...base.batches,
			...clients.map(({ id, url, rev }) => ({
				phase: "application" as const,
				url,
				rev,
				entries: [id],
			})),
		],
	};
	return {
		scopes,
		routes,
		key,
		graph: current,
		async modules() {
			const decoder = new TextDecoder();
			const modules: Record<string, string> = {};
			const imports = [];
			const rows = [];
			for (const [
				i,
				{ name, rowId, host, actions, settings, authority },
			] of active.entries()) {
				const path = `extension-${i}.js`;
				modules[path] = decoder.decode(await blob(bucket, host));
				imports.push(`import * as plugin${i} from "./${path}";`);
				rows.push(
					`{...${json({ name, rowId, actions, settings, authority: !!authority })},plugin:plugin${i}.default??plugin${i}}`,
				);
			}
			modules["extensions.js"] =
				`${imports.join("")}export default [${rows.join(",")}];`;
			return modules;
		},
	};
}

export function page(graph: WebBootGraph, access: unknown, session = "") {
	const fields: Record<string, unknown> = {
		GRAPH: graph,
		ACCESS: access,
		SESSION: session,
	};
	const html = template.replace(/__MTM_(GRAPH|ACCESS|SESSION)__/g, (_, key) =>
		json(fields[key]),
	);
	return new Response(html, {
		headers: {
			"content-type": "text/html; charset=utf-8",
			"cache-control": "no-store",
			"referrer-policy": "no-referrer",
			...(session && { "x-mtm-session": session }),
			"content-security-policy":
				"frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
		},
	});
}
