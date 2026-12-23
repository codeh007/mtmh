import type { Context } from "@deepseek-ai/cordis";
import type {} from "./http.ts";
import type {} from "./identity.ts";
import { workbenchRoutes } from "./workbench-routes.ts";

export const inject = ["workerHttp", "workerIdentity", "workerWorkspaces"];

export function apply(ctx: Context) {
	const { register } = ctx.workerHttp;
	ctx.effect(function* () {
		for (const { handler, ...route } of workbenchRoutes()) {
			yield register({
				...route,
				async fetch(request) {
					const admission = await ctx.workerIdentity.authenticate(request);
					if (admission)
						return ctx.workerWorkspaces
							.get(admission.userId)
							.fetch(request, admission);
					const headers = { "cache-control": "no-store" };
					if (
						(handler === "document" || handler === "canonical") &&
						(request.method === "GET" || request.method === "HEAD")
					) {
						return new Response(null, {
							status: 303,
							headers: { ...headers, location: "/login" },
						});
					}
					return new Response(null, { status: 401, headers });
				},
			});
		}
	});
}
