import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { defineTool, type ToolRunContext } from "@deepseek-ai/dsh-tools";
import { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
import type {} from "@deepseek-ai/dsh-user-approval";
import { counts, type RunnerConfig, type Snapshot } from "./types.ts";

const status = "gh_runner_status";
const manage = "gh_runner_manage";
const actions = ["stop_replenishing", "resume", "set_concurrency"];
const output = {
	schema: { type: "json" } as const,
	render: (_args: unknown, value: unknown) => [
		{ type: "text" as const, text: JSON.stringify(value) },
	],
};

function isOwner(source: { kind: string }) {
	return (
		source.kind === "user" &&
		"rpcId" in source &&
		typeof source.rpcId === "string" &&
		source.rpcId.length > 0 &&
		!("principal" in source)
	);
}

function summary(state: Snapshot) {
	const { repository, enabled, concurrency, agentLimit } = state.config;
	return {
		repository,
		enabled,
		concurrency,
		agentLimit,
		...counts(state),
		lastSync: state.lastSync,
		error: state.error ? "Runner pool error; check the Runners panel." : null,
		jobs: state.slots.flatMap(({ jobUrl }) =>
			jobUrl?.startsWith(
				`https://github.com/${repository.toLowerCase()}/actions/runs/`,
			) &&
			/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+(?:\/job\/\d+)?$/u.test(
				jobUrl,
			)
				? [jobUrl]
				: [],
		),
	};
}

export function installTools(
	ctx: Context,
	read: () => Snapshot,
	save: (
		patch: Partial<RunnerConfig>,
		revision: number,
		signal: AbortSignal,
	) => Promise<Snapshot>,
): () => void {
	const registry = new AgentToolRegistry();
	const turns = new WeakMap<
		Agent,
		{ controller: AbortController; committed: boolean }
	>();
	let version = new AbortController();
	let closed = false;

	function offer(agent: Agent) {
		const mode =
			turns.get(agent) && !closed ? read().config.agentAccess : "off";
		registry.set(
			agent,
			mode === "manage" ? [status, manage] : mode === "read" ? [status] : [],
		);
	}
	function refresh() {
		if (closed) return;
		version.abort();
		version = new AbortController();
		for (const agent of ctx.agents.list()) offer(agent);
	}
	function caller(exec: ToolRunContext, tool: string) {
		exec.signal.throwIfAborted();
		const agent = exec.agent;
		const turn = agent && turns.get(agent);
		if (
			!agent ||
			!turn?.committed ||
			closed ||
			ctx.agents.get(agent.id) !== agent ||
			agent.status !== "running" ||
			ctx.agents.currentInitiator() !== agent ||
			!registry.get(tool, agent)
		) {
			throw new Error("Runner tools require an active owner conversation.");
		}
		const state = read();
		const mode = state.config.agentAccess;
		if (mode !== "manage" && !(mode === "read" && tool === status))
			throw new Error("Runner access disabled.");
		return { agent, turn, state };
	}

	const query = defineTool({
		name: status,
		description:
			"Read the GitHub Actions runner pool's last synchronized status. Concurrency is a target; draining runners may still accept a job.",
		parameters: {},
		output,
		async execute(_args, exec) {
			return summary(caller(exec, status).state);
		},
	});
	const control = defineTool({
		name: manage,
		description:
			"Request one-time approval to persist a runner pool change. Stop replenishment without killing jobs, resume a configured pool, or set target concurrency from 1 to agentLimit. Existing listeners may still accept work.",
		parameters: {
			action: {
				type: "string",
				required: true,
				enum: actions,
			},
			concurrency: {
				type: "number",
				description: "Integer required only for set_concurrency.",
			},
		},
		output,
		async execute(args, exec) {
			if (
				!actions.includes(args.action) ||
				Object.keys(args).some(
					(key) => key !== "action" && key !== "concurrency",
				)
			)
				throw new Error("Unexpected runner management option.");
			const { action, concurrency } = args;
			const {
				agent,
				turn,
				state: { config, revision },
			} = caller(exec, manage);
			if (action !== "set_concurrency" && concurrency !== undefined)
				throw new Error("Only set_concurrency accepts a target.");
			const target = action === "resume" ? config.concurrency : concurrency;
			if (
				action !== "stop_replenishing" &&
				(target === undefined ||
					!Number.isSafeInteger(target) ||
					target < 1 ||
					target > config.agentLimit)
			)
				throw new Error(
					`Concurrency must be between 1 and ${config.agentLimit}.`,
				);
			if (action === "resume" && !config.repository)
				throw new Error("Configure a repository before resuming.");
			const patch =
				action === "set_concurrency"
					? { concurrency }
					: { enabled: action === "resume" };
			const approval = ctx.get("approval");
			if (!approval)
				throw new Error("Runner management requires an approval channel.");
			const signal = AbortSignal.any([
				exec.signal,
				version.signal,
				turn.controller.signal,
			]);
			const change =
				action === "resume"
					? `Resume replenishment at ${config.concurrency}. Only trust workflows that can safely run here with privileged Docker-in-Docker.`
					: action === "stop_replenishing"
						? "Stop replenishment without cancelling jobs. Existing listeners may still accept work."
						: `Change target concurrency ${config.concurrency} → ${concurrency}. Replenishment stays ${config.enabled ? "on" : "paused"}. Existing jobs will not be cancelled.`;
			const reason = `Save runner settings for ${config.repository || "this profile"}: ${change}`;
			const outcome = await approval.request({
				agent,
				toolName: manage,
				callId: exec.callId,
				reason,
				signal,
			});
			signal.throwIfAborted();
			if (outcome !== "allowed-once")
				throw new Error(`Runner change not approved (${outcome}).`);
			if (caller(exec, manage).state.revision !== revision)
				throw new Error("Runner settings changed during approval.");
			try {
				return summary(await save(patch, revision, signal));
			} catch {
				throw new Error(
					"Could not confirm the runner settings change; check the Runners panel.",
				);
			}
		},
	});
	ctx.effect(() => registry.register(query), status);
	ctx.effect(() => registry.register(control), manage);
	ctx.tools.include(registry);
	ctx.effect(
		() => () => {
			closed = true;
			version.abort();
		},
		"gh-runner.approvals",
	);
	ctx.on("agent/created", ({ agent }) => {
		offer(agent);
	});
	ctx.on("session/event", (session, event) => {
		if (
			event.type !== "turn/start" &&
			event.type !== "turn/end" &&
			event.type !== "user/message" &&
			event.type !== "approval/policy"
		)
			return;
		const agent = ctx.agents.get(session.id);
		if (
			!agent ||
			agent.session !== session ||
			session.header.origin === "subagent" ||
			session.header.origin === "side" ||
			session.header.delegationDepth
		)
			return;
		const turn = turns.get(agent);
		if (event.type === "user/message") {
			const { source } = event.data;
			if (source.kind !== "user" && !("principal" in source)) return;
			if (turn && isOwner(source)) {
				turn.committed = true;
				return;
			}
		}
		turn?.controller.abort();
		turns.delete(agent);
		if (event.type === "turn/start") {
			const incoming = agent.inbox.nextTurn;
			if (incoming.length && incoming.every(({ source }) => isOwner(source)))
				turns.set(agent, {
					controller: new AbortController(),
					committed: false,
				});
		}
		offer(agent);
	});
	refresh();
	return refresh;
}
