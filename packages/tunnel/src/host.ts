import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-app-boot";
import type {} from "@deepseek-ai/dsh-client-connection";
import type {} from "@deepseek-ai/dsh-host-webserver";
import { createTunnel } from "./tunnel.ts";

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
		ctx.get("webStartup") as Parameters<typeof createTunnel>[2],
	);
	ctx.effect(() => tunnel.dispose);
	ctx.connection.fetch.register({
		path: "/api/mtmh/tunnel",
		methods: ["GET", "POST"],
		requestBody: "buffered",
		fetch: tunnel.fetch,
	});
}
