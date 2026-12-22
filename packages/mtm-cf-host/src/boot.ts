import { Context, type Plugin } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import type {
	RemoteAccessAction,
	RemoteAccessEndpoint,
	RemoteAccessResourceKind,
} from "@deepseek-ai/dsh-api-remote-access";
import type { ProfileContext } from "@deepseek-ai/dsh-app-boot";
import type { PluginsEventFrame } from "@deepseek-ai/dsh-client-hmr";
import type { WebBootGraph } from "@deepseek-ai/dsh-client-modules";
import { validateTypertManifest } from "@deepseek-ai/dsh-typert-loader";
import {
	type Principal,
	TypertRemoteService,
} from "@deepseek-ai/dsh-typert-protocol";
import type { TypertContribution } from "@deepseek-ai/dsh-typert-registry";
import { admit } from "./admission.ts";
import { sharedSessions } from "./agent.ts";
import {
	bundles,
	descriptors,
	editable,
	modules,
	rows,
} from "./composition.js";
import { persistence } from "./persistence.ts";
import type { Bundle, Profile } from "./plugins.ts";
import { mount } from "./profile.ts";
import { resources } from "./resources.ts";
import { configure } from "./settings.ts";
import { initializeWorkspace, workspace, workspaceRoot } from "./workspace.ts";

export interface Grant {
	space: string;
	generation: number;
	manage: boolean;
	actions: string[];
}

type Actions = Record<RemoteAccessResourceKind, RemoteAccessAction[]>;

export type Policy = (
	grant: Grant,
	actions: Actions & { extensions: RemoteAccessEndpoint[] },
) => Actions & {
	principal: Principal;
};

export interface Extension<P extends Plugin | Policy = Plugin | Policy>
	extends Pick<Bundle, "name" | "rowId" | "settings"> {
	actions: readonly RemoteAccessEndpoint[];
	authority?: boolean;
	plugin: P;
	descriptors?: TypertContribution;
}

export type Environment = Parameters<typeof workspace>[1] & {
	PROFILE: Profile;
	GRAPH: WebBootGraph;
	managementActions: readonly string[];
	grant: Grant | null;
};

export async function boot(
	storage: DurableObjectStorage,
	env: Environment,
	extensions: readonly Extension[],
) {
	class PluginEvents extends TypertRemoteService {
		constructor(ctx: Context) {
			super(ctx, "pluginEvents");
		}

		async *follow(signal: AbortSignal): AsyncIterable<PluginsEventFrame> {
			yield { type: "baseline", graph: env.GRAPH };
			if (!signal.aborted) {
				await new Promise<void>((resolve) =>
					signal.addEventListener("abort", () => resolve(), { once: true }),
				);
			}
		}
	}

	const providers = extensions.filter(
		(extension): extension is Extension<Policy> => !!extension.authority,
	);
	const policy = providers[0]?.plugin;
	if (
		providers.length > 1 ||
		((providers.length || env.grant !== null) && typeof policy !== "function")
	) {
		throw new Error("Expected one workbench authority");
	}
	const plugins = extensions.filter(
		(extension): extension is Extension<Plugin> => !extension.authority,
	);
	const ctx = new Context();
	try {
		await ctx.plugin(Loader);
		const webServer = resources();
		ctx.provide("webServer", webServer);
		const home = "/dsh";
		const dir = `${home}/profiles/web`;
		ctx.provide("profileContext", {
			name: "web",
			home,
			dir,
			cwd: workspaceRoot,
			patchPath: `${dir}/cordis.patch.yml`,
			installAnchor: `${dir}/package.json`,
			startedBundles: [...bundles, ...extensions.map(({ name }) => name)],
			overlayPaths: [],
			telemetryDisabledEnv: "1",
		} satisfies ProfileContext);
		const entries = structuredClone(rows);
		const installed = plugins.map(({ rowId, name, settings }) => ({
			id: rowId,
			name,
			config: settings,
		}));
		const { adapters, matchesTarget } = configure(storage, env, [
			...entries.filter(({ id }) => editable.includes(id)),
			...installed,
		]);
		await mount(ctx, [...entries, ...installed], {
			...modules({
				"plugin-events": PluginEvents,
				"shared-sessions": sharedSessions(storage),
				...persistence(storage),
				...workspace(storage, env),
				...adapters,
			}),
			...Object.fromEntries(plugins.map(({ name, plugin }) => [name, plugin])),
		});
		for (const { id, broken } of await ctx.agentPresets.list()) {
			if (broken !== undefined) throw new Error(`${id}: ${broken}`);
		}
		for (const [name, manifest] of Object.entries(descriptors)) {
			ctx.typert.register(validateTypertManifest(name, manifest));
		}
		for (const { name, descriptors } of plugins) {
			if (descriptors !== undefined)
				ctx.typert.register(validateTypertManifest(name, descriptors));
		}
		const workspaceId = await initializeWorkspace(ctx);
		const principal = admit(
			ctx,
			workspaceId,
			env,
			plugins,
			policy,
			matchesTarget,
		);
		return { ctx, principal, workspaceId, webServer };
	} catch (error) {
		await ctx.fiber.dispose();
		throw error;
	}
}
