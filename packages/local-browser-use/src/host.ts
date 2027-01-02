import { EventEmitter, on } from "node:events";
import { type Context, Service } from "@deepseek-ai/cordis";
import { brandString } from "@deepseek-ai/dsh-brand";
import BrowserUseRegistry from "@deepseek-ai/dsh-browser-use";
import type { BrowserUseProviderName } from "@deepseek-ai/dsh-browser-use/types";
import { SessionResources } from "@deepseek-ai/dsh-experimental-browser-use-runtime";
import type {} from "@deepseek-ai/dsh-host-webserver";
import {
	Remote,
	RemoteError,
	TypertRemoteService,
} from "@deepseek-ai/dsh-typert-protocol";
import { BrowserSession } from "./session.ts";
import { tools } from "./tools.ts";
import { viewer } from "./viewer.ts";

declare module "@deepseek-ai/cordis" {
	interface Context {
		localBrowserUse: LocalBrowserUse;
	}
}
export default class LocalBrowserUse extends TypertRemoteService {
	static inject = ["agents", "webServer", "tools"];
	private readonly changes = new EventEmitter();
	private readonly sessions = new Map<string, BrowserSession>();
	private readonly lifetime = this.ctx.fiber.signal;
	constructor(ctx: Context) {
		super(ctx, "localBrowserUse");
	}
	async [Service.init]() {
		const { ctx } = this;
		if (ctx.get("browserUse")) {
			await ctx.inject(["browserUse"], (scope) => this.mount(scope));
		} else {
			new BrowserUseRegistry(ctx);
			this.mount(ctx);
		}
	}
	private mount(ctx: Context) {
		const { sessions, changes } = this;
		const running = new Map<string, BrowserSession>();
		const resources = new SessionResources<BrowserSession>(ctx, {
			label: "local-browser-use",
			exclusive: false,
			async open(agent, signal) {
				const key = agent.session.id;
				let previous = "";
				const session = new BrowserSession(signal, (id) => {
					running.delete(previous);
					previous = id;
					if (id) running.set(id, session);
					if (sessions.get(key) === session) changes.emit(`session:${key}`, id);
				});
				sessions.set(key, session);
				return {
					value: session,
					async close() {
						await session.close();
						if (sessions.get(key) === session) sessions.delete(key);
					},
				};
			},
		});
		ctx.effect(function* () {
			yield ctx.browserUse.register(
				brandString<BrowserUseProviderName>("local-browser-use"),
			);
			yield () => resources.dispose();
		}, "localBrowserUse.sessions");
		ctx.effect(() => ctx.webServer.registerUpgrade(viewer(running)));
		tools(ctx, async (agent, signal, action) => {
			const session = await resources.get(agent, signal);
			const epoch = session.control.admit();
			return resources.run(agent, signal, (current, cancel) =>
				current.control.run(epoch, () => action(current, cancel)),
			);
		});
	}
	@Remote({ mode: "stream" })
	async *watch(sessionId: string, signal: AbortSignal) {
		const peer = this.ctx.invocation?.peer;
		if (peer?.principal.kind !== "owner" || peer.signal.aborted || !sessionId)
			throw new RemoteError(
				"gateway/bad-request",
				"Only the Host owner may watch a browser.",
				{},
			);
		const cancel = AbortSignal.any([signal, peer.signal, this.lifetime]);
		if (cancel.aborted) return;
		const events = on(this.changes, `session:${sessionId}`, { signal: cancel });
		try {
			yield this.sessions.get(sessionId)?.generation ?? "";
			for await (const [generation] of events)
				if (!cancel.aborted) yield generation as string;
		} catch (error) {
			if (!cancel.aborted) throw error;
		} finally {
			await events.return?.();
		}
	}
}
