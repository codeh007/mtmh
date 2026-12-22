import type { Context, FiberState } from "@deepseek-ai/cordis";
import type { EntryOptions } from "@deepseek-ai/cordis-plugin-loader";
import { auditRows } from "@deepseek-ai/dsh-agent-preset-registry";
import type { prepareProfileEntries as prepare } from "@deepseek-ai/dsh-app-boot";

const ACTIVE: FiberState.ACTIVE = 2;

function unsupported(): never {
	throw new Error("Dynamic modules are unavailable");
}

export async function mount(
	{ loader, registry }: Context,
	rows: EntryOptions[],
	modules: Record<string, unknown>,
) {
	const names = new Set<string>();
	const ids = new Set<string>();
	const { builtins } = loader;
	for (const { id, name } of rows) {
		if (ids.has(id) || names.has(name))
			throw new Error(`Duplicate Host entry: ${id} (${name})`);
		ids.add(id);
		names.add(name);
	}
	for (const [name, plugin] of Object.entries(modules)) {
		const key = name.replace(/^cordis:/, "");
		if (Object.hasOwn(builtins, key))
			throw new Error(`Duplicate Host module: ${name}`);
		builtins[key] = plugin;
	}
	Object.freeze(builtins);
	loader.internal = {
		version: "v2",
		loadCache: new Map(),
		async import(name: string) {
			if (!Object.hasOwn(builtins, name))
				throw new Error(`Unknown Host module: ${name}`);
			return builtins[name];
		},
		register: unsupported,
		getOrCreateModuleJob: unsupported,
		resolveSync: unsupported,
		load: unsupported,
	};
	await loader.root.update(rows.map((row) => ({ ...row })));
	const { failed, pending } = await auditRows(loader);
	if (failed.length || pending.length)
		throw new Error([...failed, ...pending].join("\n"));
	for (const { id, name, disabled } of rows) {
		if (disabled) continue;
		const entry = loader.store[id];
		if (
			entry?.parent !== loader.root ||
			entry.options.name !== name ||
			entry.moduleNamespace !== modules[name] ||
			entry.fiber?.state !== ACTIVE ||
			entry.fiber.runtime !== registry.get(loader.unwrapExports(modules[name]))
		)
			throw new Error(`Inactive or mismatched Host entry: ${id} (${name})`);
	}
}

export const prepareProfileEntries: typeof prepare = (ctx, rows) => {
	for (const { name } of rows) {
		if (!Object.hasOwn(ctx.loader.builtins, name))
			throw new Error(`Unknown preset module: ${name}`);
	}
	return structuredClone([...rows]);
};
