import type { Context, FiberState } from "@deepseek-ai/cordis";
import type { Entry, EntryOptions } from "@deepseek-ai/cordis-plugin-loader";
import { deepEqual, volatileEntries } from "@deepseek-ai/cosmokit";
import type {} from "@deepseek-ai/dsh-agent-preset-registry";
import type { ProfileContext } from "@deepseek-ai/dsh-app-boot";
import type { ConfigEditor } from "@deepseek-ai/dsh-config-editor";
import {
	providerPlugin,
	revokeKeys,
	validateProviders,
} from "./credentials.ts";
import { workspaceRoot } from "./paths.ts";
import type {} from "./platform.ts";

type Config = Record<string, unknown>;
type FieldEdit = { path: string[]; value?: unknown };
const active: FiberState.ACTIVE = 2;
const presetRegistry = "@deepseek-ai/dsh-agent-preset-registry";

function isRecord(value: unknown): value is Config {
	if (!value || typeof value !== "object") return false;
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === null || proto === Object.prototype;
}

function isFields(value: unknown): value is Config {
	return isRecord(value) && !Object.hasOwn(value, "__jsExpr");
}

function member(value: unknown, key: string) {
	return isFields(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

function delta(before: unknown, after: unknown, path: string[]): FieldEdit[] {
	if (deepEqual(before, after, true)) return [];
	if (
		isFields(after) &&
		(isFields(before) || (before === undefined && Object.keys(after).length))
	) {
		return Object.keys({
			...(isFields(before) ? before : {}),
			...after,
		}).flatMap((key) =>
			delta(member(before, key), member(after, key), [...path, key]),
		);
	}
	return [after === undefined ? { path } : { path, value: after }];
}

function diffFields(entry: Entry, before: Config, after: Config) {
	return volatileEntries(entry.fiber?.effectiveConfig).flatMap(({ path }) =>
		delta(
			path.reduce<unknown>(member, before),
			path.reduce<unknown>(member, after),
			path,
		),
	);
}

function safeKey(key: string) {
	return (
		key !== "__proto__" &&
		key !== "constructor" &&
		key !== "prototype" &&
		key !== "__jsExpr"
	);
}

function isLiteral(value: unknown): boolean {
	if (isRecord(value))
		return Object.entries(value).every(
			([key, child]) => safeKey(key) && isLiteral(child),
		);
	if (Array.isArray(value)) return value.every(isLiteral);
	return (
		value === null ||
		typeof value === "string" ||
		typeof value === "boolean" ||
		Number.isFinite(value)
	);
}

function applyField(config: Config, { path, value }: FieldEdit) {
	const key = path.at(-1);
	if (key === undefined) throw new Error("Settings field has no path");
	for (const part of path.slice(0, -1)) {
		if (!Object.hasOwn(config, part)) {
			if (value === undefined) return;
			config[part] = {};
		}
		const next = config[part];
		if (!isFields(next)) {
			if (value === undefined) return;
			throw new Error("Settings field no longer has an object parent");
		}
		config = next;
	}
	if (value === undefined) Reflect.deleteProperty(config, key);
	else config[key] = value;
}

function validateFields(entry: Entry, changes: FieldEdit[], replay = false) {
	const fiber = entry.fiber;
	if (entry.disabled || fiber?.state !== active)
		throw new Error("Configuration entry is not active");
	const live = volatileEntries(fiber.effectiveConfig);
	if (!Array.isArray(changes)) throw new Error("Invalid Settings overrides");
	const fields = changes.filter(({ path, value }) => {
		if (
			!Array.isArray(path) ||
			!path.length ||
			!path.every((key) => typeof key === "string" && safeKey(key)) ||
			(value !== undefined && !isLiteral(value))
		) {
			throw new Error(
				"Settings can store only literal values of volatile fields",
			);
		}
		if (live.some((field) => field.path.every((key, i) => key === path[i])))
			return true;
		if (!replay) throw new Error("Settings field is not volatile");
		return false;
	});
	return { fiber, fields };
}

function validateConfig(
	fiber: ReturnType<typeof validateFields>["fiber"],
	next: Config,
) {
	if (!deepEqual(fiber.effectiveConfig, fiber.resolveConfig(next), true)) {
		throw new Error("Settings edit would change ordinary configuration");
	}
}

function identity({ id, name }: EntryOptions) {
	return JSON.stringify([id, name]);
}

function apply(ctx: Context) {
	const { storage } = ctx.durableObject;
	const { kv } = storage;
	const tree = ctx.fiber.entry?.parent.tree ?? ctx.loader;
	const base = new Map(
		ctx.workerManifest
			.filter((row) => !row.group)
			.map((row) => [identity(row), row.config ?? {}]),
	);
	const entries = () =>
		Object.values(tree.store).filter((entry) =>
			base.has(identity(entry.options)),
		);

	const home = "/dsh";
	const dir = `${home}/profiles/web`;
	ctx.provide("profileContext", {
		name: "web",
		home,
		dir,
		cwd: workspaceRoot,
		patchPath: `${dir}/cordis.patch.yml`,
		installAnchor: `${dir}/package.json`,
		startedBundles: [],
		overlayPaths: [],
		telemetryDisabledEnv: "1",
	} satisfies ProfileContext);
	ctx.provide("configEditor", {
		entries,
		configuration: () =>
			entries().map((entry) => {
				const inherited: Config = base.get(identity(entry.options));
				const override = {};
				for (const change of diffFields(
					entry,
					inherited,
					entry.options.config ?? {},
				)) {
					if (change.value !== undefined) applyField(override, change);
				}
				return { entry, inherited, override, inserted: false };
			}),
		async edit(entry, change) {
			const id = identity(entry.options);
			const inherited: Config = base.get(id);
			if (!entries().includes(entry))
				throw new Error(
					"Configuration entry is not part of the Worker manifest",
				);
			const previous: Config = entry.options.config ?? {};
			const proposed = change(
				structuredClone(previous),
				structuredClone(inherited),
			);
			if (
				entry.options.name === providerPlugin &&
				!Object.hasOwn(inherited, "providers") &&
				isFields(proposed.providers) &&
				!Object.keys(proposed.providers).length
			) {
				Reflect.deleteProperty(proposed, "providers");
			}
			const changes = diffFields(entry, previous, proposed);
			if (!changes.length) return;
			const { fiber } = validateFields(entry, changes);
			const next = structuredClone(previous);
			for (const change of changes) applyField(next, change);
			const revoked =
				entry.options.name === providerPlugin
					? validateProviders(next, previous)
					: undefined;
			validateConfig(fiber, next);
			const saved = diffFields(entry, inherited, next);
			const key = `settings:${id}`;
			storage.transactionSync(() => {
				if (saved.length) kv.put(key, saved);
				else kv.delete(key);
				if (revoked) revokeKeys(kv, revoked);
			});
			await entry.update({ config: next });
			ctx.emit("app-boot/config-reload");
		},
	} satisfies Pick<ConfigEditor, "entries" | "configuration" | "edit">);

	ctx.on(
		"worker/ready",
		async () => {
			await Promise.all(
				entries().map(async (entry) => {
					if (entry.disabled || entry.fiber?.state !== active) return;
					const saved = kv.get<FieldEdit[]>(
						`settings:${identity(entry.options)}`,
					);
					if (saved === undefined) return;
					try {
						const { fiber, fields } = validateFields(entry, saved, true);
						const previous: Config = entry.options.config ?? {};
						const next = structuredClone(previous);
						for (const change of fields) applyField(next, change);
						if (
							entry.options.name === presetRegistry &&
							typeof next.selectedDefault === "string" &&
							next.selectedDefault !== previous.selectedDefault
						) {
							const presets = await entry.context.agentPresets.list();
							if (!presets.some(({ id }) => id === next.selectedDefault)) {
								applyField(next, {
									path: ["selectedDefault"],
									value: previous.selectedDefault,
								});
							}
						}
						if (deepEqual(previous, next, true)) return;
						if (entry.options.name === providerPlugin)
							validateProviders(next, previous);
						validateConfig(fiber, next);
						await entry.update({ config: next });
					} catch {
						ctx.logger.warn(
							"Ignoring stale Settings overrides for %s",
							entry.options.id,
						);
					}
				}),
			);
		},
		{ prepend: true },
	);
}

export default { inject: ["loader", "durableObject", "workerManifest"], apply };
