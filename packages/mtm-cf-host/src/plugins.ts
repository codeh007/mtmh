import type { WebBootEntry } from "@deepseek-ai/dsh-client-modules";
import valid from "semver/functions/valid.js";

type Settings = Record<string, string | number | boolean>;
const field = /^[a-zA-Z][\w-]*$/;
const packageId = (value: unknown) =>
	typeof value === "string" &&
	value.length <= 214 &&
	/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(value);

export interface Bundle
	extends Pick<WebBootEntry, "inject" | "external" | "immediately"> {
	digest: string;
	name: string;
	rowId: string;
	version: string;
	description?: string;
	settings?: Settings;
	clientSettings?: string[];
	authority?: string;
}

export interface PatchRow extends Pick<Bundle, "digest" | "name"> {
	id: string;
	config?: Settings;
	disabled?: boolean;
}

interface Pin {
	digest: string;
	enabled: boolean;
	generation: number;
	order?: number;
	patch?: { config?: Settings; toggled?: true };
}

export interface Profile {
	revision: number;
	protectedOrigin?: string;
	installed: Record<string, Pin>;
	authority?: { name: string; active: boolean };
	pending?: readonly PatchRow[];
	brand?: boolean;
	lastInstall?: { requestId: string; spec: string; result: object };
}

export function claimProfile(
	{ revision, brand }: Profile,
	{ name, digest }: Pick<Bundle, "name" | "digest">,
	generation = revision,
): Profile {
	return {
		revision,
		...(brand !== undefined && { brand }),
		authority: { name, active: false },
		installed: { [name]: { digest, enabled: true, generation } },
	};
}

export const readActions: readonly string[] = [
	"pluginInventory/list",
	"pluginManager/listBundles",
	"pluginManager/listPlugins",
	"pluginManager/readBundleDetail",
];

export const managementActions: readonly string[] = [
	...readActions,
	"pluginRegistryProbe/fastest",
	"pluginManager/registries",
	"pluginManager/inspect",
	"pluginManager/installBundle",
	"pluginManager/cancelInstall",
	"pluginManager/waitForInstall",
	"pluginManager/setBundleEnabled",
	"pluginManager/setPluginEnabled",
	"pluginManager/removeBundle",
];

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validRowId(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= 214 &&
		!/[\s:#\p{Cc}]/u.test(value) &&
		value !== "" &&
		!value.startsWith("@deepseek-ai/") &&
		!Object.hasOwn(Object.prototype, value) &&
		value !== "prototype" &&
		value !== "react"
	);
}

export function clientPackage(specifier: string) {
	if (specifier === "react" || specifier === "react/jsx-runtime") return;
	return packageId(specifier) ? specifier : specifier.replace(/\/client$/, "");
}

export function validatePlugin(
	{
		name,
		rowId,
		version,
		settings,
		clientSettings,
		authority,
		inject,
		external,
		immediately,
	}: Omit<Bundle, "digest">,
	reserved: Pick<ReadonlySet<string>, "has">,
) {
	if (
		!validRowId(name) ||
		!packageId(name) ||
		reserved.has(name) ||
		typeof version !== "string" ||
		version.length > 96 ||
		valid(version) !== version
	)
		throw new Error("Invalid plugin name or version");
	if (!validRowId(rowId) || reserved.has(rowId))
		throw new Error(`Invalid or reserved plugin row: ${rowId}`);
	if (authority !== undefined && rowId !== name)
		throw new Error("An authority cannot declare a separate Loader row");
	if (immediately !== undefined && typeof immediately !== "boolean")
		throw new Error("Invalid dsh.client.immediately");
	if (
		inject !== undefined &&
		(!Array.isArray(inject) || !inject.every(packageId))
	)
		throw new Error(`Unsupported dsh.client.inject: ${JSON.stringify(inject)}`);
	if (
		external !== undefined &&
		(!Array.isArray(external) ||
			!external.every((id) => {
				if (typeof id !== "string") return false;
				const dependency = clientPackage(id);
				return dependency === undefined || packageId(dependency);
			}))
	)
		throw new Error(
			`Unsupported dsh.client.external: ${JSON.stringify(external)}`,
		);
	if (
		clientSettings !== undefined &&
		(authority !== undefined ||
			!Array.isArray(clientSettings) ||
			!clientSettings.every(
				(key) => typeof key === "string" && field.test(key),
			) ||
			new Set(clientSettings).size !== clientSettings.length)
	)
		throw new Error("Invalid clientSettings declaration");
	validateSettings(settings);
}

function validateSettings(settings?: Settings) {
	if (
		settings !== undefined &&
		(!record(settings) ||
			!Object.entries(settings).every(
				([key, value]) =>
					field.test(key) &&
					(typeof value === "boolean" ||
						typeof value === "string" ||
						Number.isFinite(value)),
			))
	)
		throw new Error(
			"Expected flat plugin settings with boolean, string or number values",
		);
}

export function rowConflict(
	{ name, rowId }: Bundle,
	installed: readonly Bundle[],
) {
	const owner = installed.find(
		(other) =>
			other.name === name ||
			other.name === rowId ||
			other.rowId === name ||
			other.rowId === rowId,
	);
	return (
		owner &&
		`Plugin row ${rowId} (${name}) conflicts with ${owner.rowId} (${owner.name})`
	);
}

export function applyPatch(
	profile: Profile,
	rows: readonly PatchRow[],
	artifacts: readonly Bundle[],
): Profile {
	const byDigest = new Map(artifacts.map((item) => [item.digest, item]));
	const installed: Profile["installed"] = {};
	for (const [name, { order: _, ...pin }] of Object.entries(profile.installed))
		if (!pin.patch) installed[name] = pin;
	const occupied = artifacts.filter(
		({ name, digest }) => installed[name]?.digest === digest,
	);
	for (const [
		order,
		{ id, name, digest, config, disabled = false },
	] of rows.entries()) {
		const plugin = byDigest.get(digest);
		if (
			!plugin ||
			plugin.name !== name ||
			plugin.rowId !== id ||
			plugin.authority ||
			typeof disabled !== "boolean"
		)
			throw new Error(`Expected an ordinary plugin matching ${id} (${name})`);
		validateSettings(config);
		const manual = installed[name];
		if (manual?.digest === digest && manual.order === undefined) {
			const defaults = plugin.settings ?? {};
			if (
				config &&
				(Object.keys(config).length !== Object.keys(defaults).length ||
					Object.entries(config).some(
						([key, value]) => defaults[key] !== value,
					))
			)
				throw new Error(`Configuration conflicts with manual install: ${name}`);
			manual.order = order;
			continue;
		}
		const conflict = rowConflict(plugin, occupied);
		if (conflict) throw new Error(conflict);
		occupied.push(plugin);
		const previous = profile.installed[name];
		const same = previous?.digest === digest;
		const toggled = same ? previous.patch?.toggled : undefined;
		installed[name] = {
			digest,
			generation: same ? previous.generation : profile.revision,
			enabled: toggled ? previous.enabled : !disabled,
			order,
			patch: { config, toggled },
		};
	}
	return { ...profile, installed };
}

export function pluginOrder({ installed }: Profile) {
	const order = (name: string) =>
		installed[name]?.order ?? Number.MAX_SAFE_INTEGER;
	return (a: string, b: string) => order(a) - order(b) || a.localeCompare(b);
}

export async function plan(
	request: Request,
	catalog: readonly Bundle[],
	profile: Profile,
	writable = true,
	unavailable?: ReadonlyMap<string, string>,
): Promise<
	| { response: Response; next?: undefined; failed?: undefined }
	| { response: Response; next: Profile; failed: (message: string) => Response }
> {
	const path = new URL(request.url).pathname;
	if (
		request.method !== "POST" ||
		!path.startsWith("/api/") ||
		!managementActions.includes(path.slice(5))
	) {
		return { response: new Response("not found", { status: 404 }) };
	}
	if (
		request.headers
			.get("content-type")
			?.split(";", 1)[0]
			.trim()
			.toLowerCase() !== "application/json"
	) {
		return {
			response: new Response("content type must be application/json", {
				status: 415,
			}),
		};
	}
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return { response: new Response("body is not JSON", { status: 400 }) };
	}
	const rpcId =
		record(body) && typeof body.rpcId === "string"
			? body.rpcId
			: "invalid-request";
	const reply = (result: unknown) =>
		Response.json({ type: "server-response", rpcId, result });
	const fail = (code: string, message: string, details: object) => ({
		response: reply({ ok: false, error: { code, message, details } }),
	});
	const invalid = () =>
		fail("gateway/bad-request", "Invalid management request", { issues: [] });
	if (
		!record(body) ||
		body.type !== "client-request" ||
		typeof body.rpcId !== "string" ||
		body.method !== path.slice(5) ||
		!record(body.payload) ||
		!record(body.payload.args)
	)
		return invalid();

	const { method } = body;
	const { args } = body.payload;
	const ok = (value: unknown, next?: Profile) => {
		const response = reply({ ok: true, value });
		if (!next || !record(value)) return { response };
		const failed = (diagnostic: string) => {
			const { stage, target } =
				method === "pluginManager/installBundle"
					? { stage: "install", target: args.spec }
					: value;
			const error = { code: "operation-error", diagnostic };
			return reply({
				ok: true,
				value: { changed: false, application: "failed", stage, target, error },
			});
		};
		return { response, next, failed };
	};
	const { options = {} } = args;
	if (!record(options)) return invalid();
	const { installed, revision } = profile;
	const packages = new Map<string, Bundle>();
	for (const bundle of catalog) {
		const pin = installed[bundle.name];
		if (!pin || pin.digest === bundle.digest) packages.set(bundle.name, bundle);
	}
	const compare = pluginOrder(profile);
	const available = Array.from(packages.values()).sort((a, b) =>
		compare(a.name, b.name),
	);
	const pinned = available.filter(({ name }) => installed[name]);

	switch (method) {
		case "pluginInventory/list":
		case "pluginManager/listPlugins": {
			const entries = pinned
				.filter(({ name }) => installed[name].enabled)
				.map(({ name, rowId }) => ({
					entryId: rowId,
					moduleName: name,
					patchId: rowId,
					enabled: true,
					fiberPhase: "active",
				}));
			return ok(
				method === "pluginInventory/list"
					? { managementAvailable: writable, entries }
					: entries,
			);
		}
		case "pluginManager/listBundles": {
			const { names } = options;
			if (
				names !== undefined &&
				(!Array.isArray(names) ||
					!names.every((name) => typeof name === "string"))
			)
				return invalid();
			const bundles = [];
			for (const { name, rowId, version, description } of available) {
				if (names && !names.includes(name)) continue;
				const pin = installed[name];
				const enabled = pin?.enabled ?? false;
				const spec = `${name}@${version}`;
				bundles.push({
					name,
					description,
					enabled,
					installed: !!pin,
					removable:
						writable &&
						!!pin &&
						!(profile.authority?.active && profile.authority.name === name),
					official: false,
					optional: false,
					...(pin
						? { availability: "profile", version, source: spec }
						: { availability: "missing", installTarget: { spec, version } }),
					rows: [
						{ rowId, moduleName: name, entryId: enabled ? rowId : undefined },
					],
					overrides: [],
				});
			}
			return ok(bundles);
		}
		case "pluginManager/readBundleDetail": {
			const { name } = args;
			if (typeof name !== "string" || typeof args.language !== "string")
				return invalid();
			if (!packages.has(name))
				return fail("plugin-manager/unknown-bundle", "Unknown bundle", {
					name,
				});
			return ok({ status: "none" });
		}
		case "pluginManager/registries":
			return ok({ registry: null, fallbackRegistries: [], resolved: null });
		case "pluginRegistryProbe/fastest":
			return ok(null);
		case "pluginManager/waitForInstall":
			return ok(
				profile.lastInstall && profile.lastInstall.requestId === args.requestId
					? profile.lastInstall.result
					: null,
			);
		case "pluginManager/cancelInstall":
			return ok({ status: "not-running" });
		case "pluginManager/inspect":
		case "pluginManager/installBundle": {
			const { spec } = args;
			if (typeof spec !== "string") return invalid();
			const refused = (problem: string, reason: string) =>
				method === "pluginManager/inspect"
					? ok({ status: "refused", problem, reason })
					: ok({
							changed: false,
							application: "failed",
							stage: "install",
							target: spec,
							error: { code: problem, diagnostic: reason },
						});
			const { requestId } = options;
			if (
				requestId !== undefined &&
				(typeof requestId !== "string" || !requestId || requestId.length > 128)
			)
				return invalid();
			if (
				method === "pluginManager/installBundle" &&
				profile.lastInstall &&
				requestId === profile.lastInstall.requestId
			) {
				return profile.lastInstall.spec === spec
					? ok(profile.lastInstall.result)
					: invalid();
			}
			const matches = catalog.filter(
				(bundle) => `${bundle.name}@${bundle.version}` === spec,
			);
			const bundle = matches[0];
			const fromSite =
				options.registry == null && options.approvedBuilds === undefined;
			if (
				!fromSite ||
				!bundle ||
				matches.some((other) => other.digest !== bundle.digest)
			) {
				const reason = fromSite && !bundle && unavailable?.get(spec);
				return refused(
					"invalid-spec",
					reason ||
						"Only exact name@version releases from the site catalog can be installed",
				);
			}
			const { name, version, description, digest } = bundle;
			if (installed[name])
				return refused(
					"already-installed",
					"This package is already installed",
				);
			const conflict = rowConflict(bundle, pinned);
			if (conflict) return refused("invalid-spec", conflict);
			if (bundle.authority && profile.authority)
				return refused("conflict", "A site authority is already selected");
			if (method === "pluginManager/inspect") {
				return ok({
					status: "accepted",
					kind: "registry",
					name,
					version,
					description,
					bundle: true,
					registry: null,
				});
			}
			const { expected, enabled = true } = options;
			if (typeof enabled !== "boolean") return invalid();
			if (
				expected !== undefined &&
				(!record(expected) ||
					expected.name !== name ||
					expected.version !== version)
			) {
				return refused(
					"unexpected-package",
					"The requested name or version does not match the catalog",
				);
			}
			const result = {
				changed: true,
				application: "applied",
				stage: "enable",
				target: name,
				enabled,
				bundle: name,
				version,
			};
			const next = { ...profile, revision: revision + 1 };
			if (bundle.authority && enabled)
				return ok(result, claimProfile(next, bundle));
			return ok(result, {
				...next,
				installed: {
					...installed,
					[name]: { digest, enabled, generation: next.revision },
				},
				lastInstall: requestId ? { requestId, spec, result } : undefined,
			});
		}
		case "pluginManager/setPluginEnabled":
		case "pluginManager/setBundleEnabled":
		case "pluginManager/removeBundle": {
			const byRow = method === "pluginManager/setPluginEnabled";
			const target = byRow ? args.id : args.name;
			const remove = method === "pluginManager/removeBundle";
			if (
				typeof target !== "string" ||
				(!remove && typeof args.enabled !== "boolean")
			)
				return invalid();
			const stage = remove ? "remove" : "enable";
			const owners = byRow
				? pinned.filter(({ rowId }) => rowId === target)
				: [];
			const name = byRow ? owners[0]?.name : target;
			const selected = profile.authority?.name === name;
			const bundle = name ? packages.get(name) : undefined;
			if (
				!name ||
				!Object.hasOwn(installed, name) ||
				(byRow && (owners.length !== 1 || !installed[name].enabled)) ||
				(!remove && !bundle) ||
				(selected && profile.authority?.active) ||
				(bundle?.authority &&
					!selected &&
					profile.authority &&
					args.enabled === true)
			) {
				return ok({
					changed: false,
					application: "failed",
					stage,
					target,
					error: { code: remove ? "not-removable" : "unknown-plugin" },
				});
			}
			const next = {
				...profile,
				installed: { ...installed },
				revision: revision + 1,
			};
			if (selected && (remove || !args.enabled)) delete next.authority;
			if (remove) {
				Reflect.deleteProperty(next.installed, name);
				return ok(
					{ changed: true, application: "applied", stage, target },
					next,
				);
			}
			const enabled = args.enabled === true;
			const pin = installed[name];
			const changed = pin.enabled !== enabled;
			const result = {
				changed,
				application: "applied",
				stage,
				target,
				enabled,
			};
			if (!changed) return ok(result);
			if (bundle?.authority && enabled)
				return ok(result, claimProfile(next, bundle, pin.generation));
			next.installed[name] = {
				...pin,
				enabled,
				...(pin.patch && { patch: { ...pin.patch, toggled: true } }),
			};
			return ok(result, next);
		}
		default:
			return invalid();
	}
}
