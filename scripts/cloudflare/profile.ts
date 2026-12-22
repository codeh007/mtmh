import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { type EntryOptions, isJsExpr } from "@deepseek-ai/cordis-plugin-loader";
import {
	bundlePatchPaths,
	composeEntries,
	loadOverlayPatches,
} from "@deepseek-ai/dsh-app-boot";
import { PROFILE_TEMPLATES } from "@deepseek-ai/dsh-official-bundles";
import type {
	DshBundleManifest,
	DshPackageManifest,
} from "@deepseek-ai/dsh-package-manifest";

const application = "mtm-cf-host";
export const hostRoot = resolve(
	import.meta.dirname,
	"../../packages/mtm-cf-host",
);
export const hostRequire = createRequire(join(hostRoot, "package.json"));

function bundlePatches(directory: string, bundle: DshBundleManifest) {
	const root = realpathSync(directory);
	return bundlePatchPaths(root, bundle).flatMap((path) => {
		const file = realpathSync(path);
		if (!file.startsWith(root + sep))
			throw new Error(`Patch outside bundle: ${path}`);
		return loadOverlayPatches(application, file);
	});
}

export function buildProfile() {
	const bundles = PROFILE_TEMPLATES.web.bundles;
	const owners = new Map<string, NodeJS.Require>();
	const layers = bundles.map((name) => {
		const path = hostRequire.resolve(`${name}/package.json`);
		const { dependencies, dsh } = hostRequire(path) as DshPackageManifest;
		if (!dsh?.bundle) throw new Error(`Missing bundle: ${name}`);
		const owner = createRequire(path);
		for (const dependency of Object.keys(dependencies ?? {}))
			owners.set(dependency, owner);
		return bundlePatches(dirname(path), dsh.bundle);
	});
	layers.push(
		loadOverlayPatches(application, join(hostRoot, "cordis.patch.yml")),
	);
	const entries = composeEntries(layers, (message) => {
		throw new Error(message);
	});
	const clients = new Map<string, EntryOptions>();
	const rows: EntryOptions[] = [];
	const reserved = new Set<string>();
	const editable: string[] = [];
	const imports: string[] = [];
	const modules = new Map<string, string>();
	const descriptors: string[] = [];
	function include(name: string) {
		if (modules.has(name)) return;
		const path = (owners.get(name) ?? hostRequire).resolve(name);
		const binding = `plugin${modules.size}`;
		imports.push(`import * as ${binding} from ${JSON.stringify(path)};`);
		modules.set(name, binding);
	}
	for (const entry of entries) {
		const { cf, ...row } = entry as EntryOptions & { cf?: string };
		if (!cf) continue;
		const { id, name } = row;
		reserved.add(id).add(name.replace(/^cordis:/, ""));
		const adapter = /^adapter:([a-z][\w-]*)$/.exec(cf)?.[1];
		if (
			row.disabled ||
			row.group ||
			(!adapter && !["host", "editable", "client"].includes(cf))
		) {
			throw new Error(`Unsupported Cloudflare entry: ${id}`);
		}
		if (!name.startsWith("cordis:")) {
			const owner = owners.get(name) ?? hostRequire;
			const pkg = owner(`${name}/package.json`);
			if (pkg.dsh?.client?.platform === "web") {
				clients.set(name, {
					id,
					name: pathToFileURL(owner.resolve(name)).href,
					inject: ["webStartup"],
				});
			} else if (cf === "client") throw new Error(`Missing web client: ${id}`);
			if (cf === "client") continue;
			if (pkg.exports?.["./typert"]) {
				const binding = `schema${descriptors.length}`;
				imports.push(
					`import { TYPERT as ${binding} } from ${JSON.stringify(owner.resolve(`${name}/typert`))};`,
				);
				descriptors.push(`${JSON.stringify(name)}:${binding}`);
			}
		}
		rows.push(row);
		if (adapter) {
			modules.set(name, `providers[${JSON.stringify(adapter)}]`);
			continue;
		}
		if (cf === "editable") editable.push(id);
		include(name);
		if (name === "@deepseek-ai/dsh-agent-preset") {
			for (const plugin of row.config.plugins) include(plugin.name);
		}
	}
	const profile = JSON.stringify({ bundles, rows, editable }, (_, value) => {
		if (isJsExpr(value))
			throw new Error(`Dynamic Cloudflare configuration: ${value.__jsExpr}`);
		return value;
	});
	const bindings = Array.from(
		modules,
		([name, binding]) => `${JSON.stringify(name)}:${binding}`,
	);
	const composition = `${imports.join("\n")}
    export const {bundles,rows,editable} = ${profile};
    export const modules = providers => ({${bindings.join(",")}}), descriptors = {${descriptors.join(",")}};`;
	return { clients, composition, reserved: [...reserved] };
}
