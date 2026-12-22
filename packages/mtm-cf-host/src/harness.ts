import { DurableObject } from "cloudflare:workers";
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-session-projection-cache";
import { boot, type Environment } from "./boot.ts";
import extensions from "./extensions.js";
import { binaryUploadPath, createMux } from "./mux.ts";
import { browser } from "./settings.ts";
import { uploadFile } from "./workspace.ts";

type Env = {
	OBJECTS?: Environment["ATTACHMENTS"];
	SOCKETS?: Parameters<typeof createMux>[2];
};
export type Props = Omit<Environment, "ATTACHMENTS">;
export type SocketRpc = Pick<Harness, "resume" | "open" | "dispatch" | "close">;
export type HarnessRpc = SocketRpc &
	Pick<Harness, "fetch" | "ready" | "access" | "drain">;

function busy(ctx: Context) {
	return (
		ctx.agents.list().some((agent) => agent.status !== "idle") ||
		ctx.typertGateway.getPendingRemoteEvents().length > 0
	);
}

async function start(state: DurableObjectState<Props>, env: Env) {
	const { ctx, principal, webServer } = await boot(
		state.storage,
		{ ...state.props, ATTACHMENTS: env.OBJECTS },
		extensions,
	);
	const turns = new Map<Agent, () => void>();
	ctx.on("agent/status", ({ agent, status }) => {
		if (status === "running") {
			const { promise, resolve } = Promise.withResolvers<void>();
			turns.set(agent, resolve);
			state.waitUntil(promise);
		} else {
			turns.get(agent)?.();
			turns.delete(agent);
		}
	});
	return {
		ctx,
		principal,
		webServer,
		mux: createMux(ctx, principal, env.SOCKETS),
	};
}

export class Harness extends DurableObject<Env, Props> {
	readonly #tree: ReturnType<typeof start>;

	constructor(state: DurableObjectState<Props>, env: Env) {
		super(state, env);
		this.#tree = start(state, env);
	}

	async ready() {
		const { ctx } = await this.#tree;
		return (await ctx.agentPresets.list())
			.filter(({ broken }) => !broken)
			.map(({ id }) => id);
	}

	async resume(ids: string[]) {
		const { ctx, mux } = await this.#tree;
		return mux.reconcile(busy(ctx) || this.ctx.props.grant ? ids : []);
	}

	async drain(presets?: string[]) {
		const { ctx } = await this.#tree;
		if (busy(ctx)) return "An agent is still working";
		await Promise.all(
			ctx.agents
				.list()
				.map(({ session }) => ctx.sessionProjectionCache.write(session)),
		);
		await ctx.sessionPersistence.flush();
		if (presets) {
			for (const { header } of await ctx.sessionPersistence.list()) {
				if (header.agentPreset && !presets.includes(header.agentPreset))
					return "A session still requires this preset";
			}
		}
		return undefined;
	}

	async access() {
		const { ctx, principal } = await this.#tree;
		return ctx.remoteAccess.snapshotFor(principal);
	}

	async open(id: string, windowId: string) {
		return (await this.#tree).mux.open(id, windowId);
	}

	async dispatch(id: string, message: string) {
		return (await this.#tree).mux.dispatch(id, message);
	}

	async close(id: string) {
		return (await this.#tree).mux.close(id);
	}

	override async fetch(request: Request) {
		const { ctx, principal, mux, webServer } = await this.#tree;
		if (request.method === "GET" || request.method === "HEAD")
			return webServer.fetch(request);
		const { pathname, searchParams } = new URL(request.url);
		if (pathname === binaryUploadPath)
			return uploadFile(ctx, principal, request, searchParams);
		return browser.run(request.headers.get("x-mtm-browser") ?? undefined, () =>
			mux.fetch(request, pathname),
		);
	}
}
