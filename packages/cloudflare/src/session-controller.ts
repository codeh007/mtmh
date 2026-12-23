import { Service } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-agent-preset-registry";
import SessionController, {
	type SessionCreateRequest,
} from "@deepseek-ai/dsh-api-session-controller";
import { RemoteError } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-workspace";
import { workspaceRoot } from "./paths.ts";
import type {} from "./platform.ts";

export default class WorkspaceSessions extends SessionController {
	static override inject = [...SessionController.inject, "durableObject"];

	protected override [Service.init]() {
		const state = this.ctx.durableObject;
		const turns = new Map<Agent, () => void>();
		this.ctx.on("agent/status", ({ agent, status }) => {
			if (status === "running") {
				if (turns.has(agent)) return;
				const { promise, resolve } = Promise.withResolvers<void>();
				turns.set(agent, resolve);
				state.waitUntil(promise);
			} else {
				turns.get(agent)?.();
				turns.delete(agent);
			}
		});
		this.ctx.effect(() => () => {
			for (const resolve of turns.values()) resolve();
			turns.clear();
		});
		this.ctx.on("worker/ready", async () => {
			const presets = this.ctx.get("agentPresets");
			if (presets) {
				const rows = await presets.list();
				if (
					presets.defaultId !== undefined &&
					!rows.some(({ id }) => id === presets.defaultId)
				) {
					throw new Error(`Unknown default agent preset: ${presets.defaultId}`);
				}
				for (const { id, broken } of rows) {
					if (broken !== undefined) throw new Error(`${id}: ${broken}`);
				}
			}
			await this.ctx.workspaceRegistry.initializeDefault(
				async () => workspaceRoot,
			);
		});
		return super[Service.init]();
	}

	override async create(request: SessionCreateRequest) {
		if (request.cwd !== undefined) {
			throw new RemoteError(
				"gateway/bad-request",
				"Create a session in a Cloudflare workspace, not a local directory.",
				{},
			);
		}
		const workspaceId =
			request.workspaceId ?? this.ctx.workspaceRegistry.list()[0]?.id;
		if (workspaceId === undefined)
			throw new RemoteError(
				"gateway/internal",
				"No Cloudflare workspace is available.",
				{},
			);
		return super.create({ ...request, workspaceId });
	}
}
