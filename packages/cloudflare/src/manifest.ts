import { readFile } from "node:fs/promises";
import type { URL } from "node:url";
import {
	applyEntryPatches,
	type PatchOptions,
	parseEntryYaml,
} from "@deepseek-ai/cordis-plugin-include";
import { type EntryOptions, isJsExpr } from "@deepseek-ai/cordis-plugin-loader";

export const workspaceGroup = "workspace-runtime";

type Identity = Record<
	| "publicOrigin"
	| "sessionSecretBinding"
	| "initialAdminEmail"
	| "initialAdminPassword",
	unknown
>;

function contains(value: unknown, text: string): boolean {
	if (typeof value === "string") return value.includes(text);
	return (
		value !== null &&
		typeof value === "object" &&
		Object.entries(value).some(
			([key, child]) => key.includes(text) || contains(child, text),
		)
	);
}

function assertStatic(value: unknown, ancestors = new Set<object>()) {
	if (isJsExpr(value))
		throw new Error("Workerd requires static Cordis entries");
	if (value === null || typeof value !== "object") return;
	if (ancestors.has(value))
		throw new Error("Cyclic aliases in Cordis manifest");
	ancestors.add(value);
	for (const child of Object.values(value)) assertStatic(child, ancestors);
	ancestors.delete(value);
}

export async function readWorkerManifest(file: URL | string) {
	const text = await readFile(file, "utf8");
	let patches: unknown;
	try {
		patches = parseEntryYaml(text);
	} catch {
		throw new Error("Could not parse the Cordis manifest");
	}
	if (!Array.isArray(patches)) throw new Error("Expected a Cordis patch list");
	assertStatic(patches);
	for (const patch of patches) {
		if (!patch || typeof patch !== "object" || Array.isArray(patch))
			throw new Error("Expected a Cordis patch map");
		if (patch.insert !== undefined && !Array.isArray(patch.insert))
			throw new Error("Cordis patch insert must be a list");
	}
	const { data } = applyEntryPatches([], patches as PatchOptions[], () => {
		throw new Error("Could not apply the Cordis patches");
	});
	const deployment: { identity?: Identity } = {};
	function project(entries: EntryOptions[], ingress: boolean): EntryOptions[] {
		return entries.map((row) => {
			if (row.disabled) return row;
			if (row.name === "mtmh-cloudflare/identity") {
				if (!ingress || deployment.identity)
					throw new Error("Select identity only once, in Worker ingress");
				const {
					publicOrigin,
					sessionSecretBinding,
					initialAdminEmail,
					initialAdminPassword,
				} = row.config ?? {};
				deployment.identity = {
					publicOrigin,
					sessionSecretBinding,
					initialAdminEmail,
					initialAdminPassword,
				};
				return { ...row, config: { publicOrigin, sessionSecretBinding } };
			}
			if (
				(row.group || row.name === "cordis:group") &&
				Array.isArray(row.config)
			)
				return {
					...row,
					config: project(row.config, ingress && row.id !== workspaceGroup),
				};
			if (
				row.name === "@deepseek-ai/dsh-agent-preset" &&
				Array.isArray(row.config?.plugins)
			)
				return {
					...row,
					config: {
						...row.config,
						plugins: project(row.config.plugins, false),
					},
				};
			return row;
		});
	}
	const entries = project(data, true);
	const password = deployment.identity?.initialAdminPassword;
	if (typeof password === "string" && password && contains(entries, password))
		throw new Error(
			"The bootstrap password must not be reused in runtime configuration",
		);
	return { entries, ...deployment };
}
