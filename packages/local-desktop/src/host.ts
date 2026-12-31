import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-host-webserver";
import {
	Remote,
	RemoteError,
	TypertRemoteService,
} from "@deepseek-ai/dsh-typert-protocol";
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
	static inject = ["webServer"];
	private readonly desktop = session(availability(), runDesktop);

	constructor(ctx: Context) {
		super(ctx, "localDesktop");
		const { page, upgrade } = viewer(this.desktop);
		ctx.effect(() => this.desktop.close);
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
