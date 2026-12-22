import { Context } from "@deepseek-ai/cordis";
import type {
	RemoteAccessAction,
	RemoteAccessBinding,
	RemoteAccessCondition,
	RemoteAccessEndpoint,
	RemoteAccessResource,
	RemoteAccessResourceKind,
} from "@deepseek-ai/dsh-api-remote-access";
import type { SessionCreateRequest } from "@deepseek-ai/dsh-api-session-controller";
import type { LlmModelDiscoveryRequest } from "@deepseek-ai/dsh-llm";
import type { SessionHeader, SessionId } from "@deepseek-ai/dsh-session";
import type { SettingsPathOpView } from "@deepseek-ai/dsh-settings/types";
import {
	remoteMethods,
	type TypertGatewayBinding,
} from "@deepseek-ai/dsh-typert-protocol";
import type { WorkspaceId } from "@deepseek-ai/dsh-workspace";
import type { Environment, Extension, Policy } from "./boot.ts";
import type { configure } from "./settings.ts";

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface PrincipalMap {
		guest: { readonly kind: "guest" };
		account: {
			readonly kind: "account";
			readonly space: string;
			readonly generation: number;
		};
	}
}

const globalActions: RemoteAccessAction[] = [
	"agentPresets/list",
	"agentPresets/read",
	"commands/list",
	"models/catalog",
	"llm/listProviders",
	"llm/listConfigurableProviders",
	"llm/discoverModels",
	"settings/describe",
	"settings/mutate",
	"credentials/describe",
	"credentials/set",
	"credentials/unset",
	"event:credentials/reference-updated",
	"workspace/initializeDefault",
	"workspace/follow",
	"session/create",
	"session/control",
	"session/list",
	"pluginEvents/follow",
	"event:agent-preset/selected",
	"event:commands/change",
	"event:llm/adapters-updated",
	"event:llm/models-updated",
	"event:plugin-manager/changed",
	"event:settings/document-updated",
];

const sessionActions: RemoteAccessAction[] = [
	"agentPresets/composed",
	"commands/list",
	"fileUploads/upload",
	"workspace/follow",
	"workspaceFiles/changes",
	"workspaceFiles/list",
	"workspaceFiles/read",
	"workspaceFiles/readBytes",
	"workspaceFiles/stat",
	"session/create",
	"session/control",
	"session/list",
	"session/follow",
	"session/events",
	"session/page",
	"session/projections",
	"session/state",
	"session/observeState",
	"session/observeEvent",
	"session/observeProjections",
	"session/prompt",
	"session/updateQueue",
	"session/attachment",
	"session/selectModel",
	"session/cancel",
	"session/wait",
	"session/rename",
	"event:user-questions/request",
	"event:api-session/added",
	"event:api-session/activity",
	"event:api-session/error",
	"event:api-session/removed",
	"event:api-session/status",
];

function pluginActions(
	ctx: Context,
	plugins: readonly Extension[],
	management: readonly string[],
) {
	if (!plugins.length) return [];
	const endpoints = new Map<string, string | undefined>();
	const store = ctx.reflect.store;
	for (const key of Object.getOwnPropertySymbols(store)) {
		const { ctx: scope, value } = store[key];
		const binding: TypertGatewayBinding | undefined = value?.typertRemote;
		if (
			!binding ||
			binding.service !== value ||
			ctx[Context.isolate][binding.serviceKey] !== key
		)
			continue;
		for (const { method, exportName } of remoteMethods(binding.service)) {
			const endpoint = `${binding.namespace}/${exportName ?? method}`;
			if (typeof Reflect.get(binding.service, method) !== "function") continue;
			endpoints.set(
				endpoint,
				endpoints.has(endpoint) ? undefined : scope.fiber.entry?.options.name,
			);
		}
	}
	return plugins.flatMap(({ name, actions, descriptors }) => {
		for (const action of actions) {
			const strict = ctx.typert.local.get(action);
			if (
				management.includes(action) ||
				globalActions.includes(action) ||
				endpoints.get(action) !== name ||
				(strict && !descriptors?.invocations.includes(strict))
			) {
				throw new Error(`${name} does not provide a unique Remote ${action}`);
			}
		}
		return actions;
	});
}

export function admit(
	ctx: Context,
	workspaceId: WorkspaceId,
	{
		managementActions: management,
		grant,
	}: Pick<Environment, "managementActions" | "grant">,
	plugins: readonly Extension[],
	policy: Policy | undefined,
	matchesTarget: ReturnType<typeof configure>["matchesTarget"],
) {
	if (
		!management.every((name): name is RemoteAccessEndpoint =>
			name.includes("/"),
		)
	) {
		throw new Error("Invalid management endpoint");
	}
	const extensions = pluginActions(ctx, plugins, management);
	const global = [...globalActions, ...management];
	const workspaceActions: RemoteAccessAction[] = [
		"workspace/follow",
		"session/create",
	];
	const access =
		grant === null
			? {
					principal: { kind: "guest" } as const,
					global: [...global, ...extensions],
					workspace: [...workspaceActions, ...extensions],
					session: [...sessionActions, ...extensions],
				}
			: policy?.(grant, {
					global,
					workspace: workspaceActions,
					session: sessionActions,
					extensions,
				});
	if (!access) throw new Error("Missing workbench access");
	const principal = Object.freeze(access.principal);
	if (!principal.kind || principal.kind === "owner")
		throw new Error("Expected a scoped workbench principal");
	const condition = (({ action, args }) => {
		if (
			action === "session/create" &&
			(args?.request as SessionCreateRequest | undefined)?.cwd !== undefined
		) {
			return { kind: "deny", reason: "shared-workspace-required" };
		}
		if (action === "settings/mutate") {
			if (args?.ns === "agent-default-model")
				return { kind: "deny", reason: "select-model-in-session" };
			if (grant && !grant.manage && args?.ns !== "llm-pi-ai") {
				const op: SettingsPathOpView | undefined =
					Array.isArray(args?.ops) && args.ops.length === 1
						? args.ops[0]
						: undefined;
				if (
					args?.ns !== "ui-settings-general" ||
					op?.op !== "set" ||
					!Array.isArray(op.path) ||
					op.path.length !== 1 ||
					op.path[0] !== "welcomeNoticeVersion" ||
					op.value !== "2026-09-28.1"
				) {
					return { kind: "deny", reason: "administrator-required" };
				}
			}
		}
		if (action === "llm/discoverModels") {
			const request = args?.request as LlmModelDiscoveryRequest | undefined;
			if (
				request?.provider &&
				!request.apiKey &&
				!matchesTarget(request.provider, request)
			) {
				return { kind: "deny", reason: "enter-key-for-new-endpoint" };
			}
		}
		return { kind: "allow" };
	}) satisfies RemoteAccessCondition<RemoteAccessResourceKind>;
	const binding = <K extends RemoteAccessResourceKind>(
		resource: RemoteAccessResource & { kind: K },
	) => ({
		resource,
		role: {
			name: principal.kind,
			resource: resource.kind,
			actions: access[resource.kind],
		},
		condition,
	});
	const bindings: RemoteAccessBinding[] = [
		binding({ kind: "global" }),
		binding({ kind: "workspace", id: workspaceId }),
	];
	const workspace = ctx.workspaceRegistry.get(workspaceId);
	if (!workspace) throw new Error(`Unknown workspace ${workspaceId}`);
	const known = new Set<SessionId>();
	const add = ({ id, cwd }: SessionHeader) => {
		if (cwd !== workspace.path || known.has(id)) return;
		known.add(id);
		bindings.push(binding({ kind: "session", id }));
		ctx.remoteAccess.invalidate(principal);
	};
	for (const header of workspace.getSessionHeaders()) add(header);
	ctx.on("session/created", (session) => add(session.header), {
		prepend: true,
	});
	ctx.remoteAccess.registerPolicy(principal.kind, {
		bindings: (caller) => (caller === principal ? bindings : []),
	});
	return principal;
}
