import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-host-webserver";
import { createMcpToolDefinition } from "@deepseek-ai/dsh-mcp-client";
import type {} from "@deepseek-ai/dsh-sandbox-policy";
import type {} from "@deepseek-ai/dsh-tools";
import {
	Remote,
	RemoteError,
	TypertRemoteService,
} from "@deepseek-ai/dsh-typert-protocol";
import { inputSchema } from "./driver.ts";
import { availability, runDesktop } from "./runtime.ts";
import { session } from "./session.ts";
import { viewer } from "./viewer.ts";

declare module "@deepseek-ai/cordis" {
	interface Context {
		localDesktop: LocalDesktop;
	}
}

function owner(ctx: Context) {
	if (
		ctx.invocation?.peer.principal.kind !== "owner" ||
		ctx.invocation.peer.signal.aborted
	)
		throw new RemoteError(
			"gateway/bad-request",
			"Only the Host owner may use the desktop.",
			{},
		);
}

export default class LocalDesktop extends TypertRemoteService {
	static inject = ["webServer", "tools", "sandboxPolicy", "agents"];
	private readonly desktop = session(availability(), runDesktop);

	constructor(ctx: Context) {
		super(ctx, "localDesktop");
		const { page, upgrade } = viewer(this.desktop);
		ctx.effect(() => this.desktop.close);
		ctx.tools.register(
			createMcpToolDefinition(ctx, {
				name: "linux_desktop",
				rawName: "linux_desktop",
				inputSchema,
				description:
					"Operate a private Linux GUI on this Host (full file access only). Start with list_windows to allocate it automatically. Use launch_app with an absolute executable path. Observe get_window_state (pid and window_id) for controls and screenshot, or get_desktop_state. Use fresh revision from observation for every mutation. Prefer element actions; verify results by observing again. When the user takes over, wait for explicit handback and observe again. Save outside the temporary home, then stop to close all apps.",
				call: async ({ action, revision, ...args }, exec) => {
					const agent = exec.agent;
					if (
						!agent ||
						ctx.agents.get(agent.id) !== agent ||
						ctx.sandboxPolicy.resolve({ session: agent.session }).mode !==
							"danger-full-access"
					)
						throw new Error(
							"Linux desktop requires a live local session with full file access.",
						);
					exec.signal.throwIfAborted();
					if (typeof action !== "string")
						throw new Error("Specify a desktop action.");
					const read = [
						"list_windows",
						"get_window_state",
						"get_desktop_state",
					].includes(action);
					if (!read && typeof revision !== "string")
						throw new Error(
							"Call list_windows first and pass the returned revision.",
						);
					if (action === "stop") {
						const state = await this.desktop.finish(agent, String(revision));
						return {
							content: [
								{ type: "text", text: state.error ?? "Desktop stopped." },
							],
							isError: state.state === "failed",
						};
					}
					return this.desktop.execute(
						agent,
						exec.signal,
						read ? undefined : String(revision),
						async (client, revision, signal) => {
							const result = await client.call(action, args, signal);
							if (
								read &&
								result &&
								typeof result === "object" &&
								"content" in result &&
								Array.isArray(result.content)
							)
								return {
									...result,
									content: [
										{ type: "text", text: `Desktop revision: ${revision}` },
										...result.content,
									],
								};
							return result;
						},
					);
				},
			}),
		);
		ctx.effect(() => ctx.webServer.register(page));
		ctx.effect(() => ctx.webServer.registerUpgrade(upgrade));
	}

	@Remote({ mode: "stream" })
	watch(signal: AbortSignal) {
		owner(this.ctx);
		return this.desktop.watch(signal);
	}

	@Remote
	async start(size: string) {
		owner(this.ctx);
		try {
			return this.desktop.start(size);
		} catch (error) {
			throw new RemoteError(
				"gateway/bad-request",
				(error as Error).message,
				{},
			);
		}
	}

	@Remote
	async control(
		generation: string,
		revision: string,
		control: "agent" | "user",
	) {
		owner(this.ctx);
		try {
			return await this.desktop.control(generation, revision, control);
		} catch (error) {
			throw new RemoteError(
				"gateway/bad-request",
				(error as Error).message,
				{},
			);
		}
	}
	@Remote
	async stop(generation: string) {
		owner(this.ctx);
		try {
			return await this.desktop.stop(generation);
		} catch (error) {
			throw new RemoteError(
				"gateway/bad-request",
				(error as Error).message,
				{},
			);
		}
	}
}
