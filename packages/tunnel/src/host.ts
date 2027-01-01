import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-app-boot";
import type {} from "@deepseek-ai/dsh-client-connection";
import type {} from "@deepseek-ai/dsh-host-webserver";
import { createTunnel } from "./tunnel.ts";

declare module "@deepseek-ai/cordis" {
	interface Context {
		webStartup: { publicUrl?: string; trustedHosts: string[] };
	}
}

export const name = "mtmh-tunnel";
export const inject = [
	"profileContext",
	"connection",
	"webServer",
	"webStartup",
];
export function apply(ctx: Context) {
	const tunnel = createTunnel(
		ctx.profileContext.dir,
		ctx.webServer.getOrigin(),
		ctx.webStartup,
	);
	ctx.effect(() => tunnel.dispose);
	ctx.connection.fetch.register({
		path: "/api/mtmh/tunnel",
		methods: ["GET", "POST"],
		requestBody: "buffered",
		fetch: tunnel.fetch,
	});
}
