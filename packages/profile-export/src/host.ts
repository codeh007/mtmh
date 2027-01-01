import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-connection";
import type {} from "@deepseek-ai/dsh-config-editor";
import type {} from "@deepseek-ai/dsh-llm";
import type {} from "@deepseek-ai/dsh-plugin-manager";
import type {} from "@deepseek-ai/dsh-settings";

type Choices = {
	bundles: readonly { name: string; enabled: boolean }[];
	plugins: readonly {
		bundle: string;
		rowId: string;
		moduleName: string;
		enabled: boolean;
	}[];
	removed?: ReadonlyMap<string, string[][]>;
};

declare module "@deepseek-ai/cordis" {
	interface Events {
		"profile/overrides"(): Choices | undefined;
	}
}

async function inventory(ctx: Context): Promise<Choices> {
	const [bundles, plugins] = await Promise.all([
		ctx.pluginManager.listBundles(),
		ctx.pluginManager.listPlugins(),
	]);
	const entries = new Map(plugins.map((plugin) => [plugin.entryId, plugin]));
	const choices = bundles.filter(
		(bundle) =>
			!bundle.error &&
			!bundle.readOnlyReason &&
			(bundle.enabled || bundle.installed),
	);
	return {
		bundles: choices,
		plugins: choices.flatMap(({ name: bundle, rows }) =>
			rows.flatMap(({ entryId, rowId, moduleName }) => {
				const plugin = entryId && entries.get(entryId);
				if (
					!plugin ||
					plugin.patchId !== rowId ||
					plugin.moduleName !== moduleName
				)
					return [];
				return [{ bundle, rowId, moduleName, enabled: plugin.enabled }];
			}),
		),
	};
}

const logicalName = /^(?:\.\/)?@?[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/;
const unsafe = new Set(["__proto__", "constructor", "prototype", "__jsExpr"]);

function record(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== "object") return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function literal(value: unknown): boolean {
	if (Array.isArray(value)) return value.every(literal);
	if (record(value))
		return Object.entries(value).every(
			([key, item]) => !unsafe.has(key) && literal(item),
		);
	return (
		value === null ||
		typeof value === "string" ||
		typeof value === "boolean" ||
		Number.isFinite(value)
	);
}

type Field = { path: string[]; value?: unknown };

function fields(value: unknown, path: string[] = []): Field[] {
	if (record(value)) {
		if (Object.hasOwn(value, "__jsExpr")) return [];
		const entries = Object.entries(value);
		if (entries.length)
			return entries.flatMap(([key, item]) => fields(item, [...path, key]));
	}
	return path.length && literal(value) ? [{ path, value }] : [];
}

function settings(ctx: Context, removed: Choices["removed"]) {
	const providers = new Set(
		ctx.llm.listConfigurableProviders().map(({ settingsNs }) => settingsNs),
	);
	const modules = new Map(
		ctx.configEditor.entries().map(({ options }) => [options.id, options.name]),
	);
	return ctx.settings
		.describe({ redactSecrets: true })
		.flatMap(({ ns, user, secrets = [] }) => {
			const module = modules.get(ns);
			if (
				!module ||
				!logicalName.test(module) ||
				!logicalName.test(ns) ||
				providers.has(ns) ||
				module.startsWith("@deepseek-ai/dsh-llm-")
			)
				return [];
			const edits = fields(user);
			for (const path of removed?.get(ns) ?? []) edits.push({ path });
			const safe = edits.filter(
				({ path }) =>
					path.length &&
					!path.some((part) => unsafe.has(part)) &&
					!secrets.some(
						({ path: secret }) =>
							secret.every((part, index) => path[index] === part) ||
							path.every((part, index) => secret[index] === part),
					),
			);
			return safe.length ? [{ entryId: ns, module, fields: safe }] : [];
		})
		.sort((a, b) => a.entryId.localeCompare(b.entryId));
}

export const name = "mtmh-profile-export";
export const inject = [
	"connection",
	"pluginManager",
	"settings",
	"configEditor",
	"llm",
];

export function apply(ctx: Context) {
	const lifetime = ctx.fiber.signal;
	ctx.connection.fetch.register({
		path: "/api/customization/export",
		methods: ["GET"],
		requestBody: "buffered",
		async fetch() {
			const { bundles, plugins, removed } =
				ctx.bail("profile/overrides") ?? (await inventory(ctx));
			if (lifetime.aborted) return new Response(null, { status: 503 });
			const choices = bundles
				.filter(({ name }) => logicalName.test(name))
				.map(({ name, enabled }) => ({ name, enabled }));
			return Response.json(
				{
					kind: "mtmharness.customization",
					schemaVersion: 1,
					bundleOrder: choices
						.filter(({ enabled }) => enabled)
						.map(({ name }) => name),
					bundles: choices.sort((a, b) => a.name.localeCompare(b.name)),
					plugins: plugins
						.filter(
							({ bundle, rowId, moduleName }) =>
								logicalName.test(bundle) &&
								logicalName.test(rowId) &&
								logicalName.test(moduleName),
						)
						.map(({ bundle, rowId, moduleName, enabled }) => ({
							bundle,
							rowId,
							module: moduleName,
							enabled,
						}))
						.sort(
							(a, b) =>
								a.bundle.localeCompare(b.bundle) ||
								a.rowId.localeCompare(b.rowId),
						),
					settings: settings(ctx, removed),
				},
				{
					headers: {
						"cache-control": "no-store",
						"content-disposition":
							'attachment; filename="mtmharness-customization-v1.json"',
					},
				},
			);
		},
	});
}
