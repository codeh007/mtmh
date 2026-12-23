import type { Context } from "@deepseek-ai/cordis";
import type { WebResourceRoute } from "@deepseek-ai/dsh-host-webserver";
import type {} from "./platform.ts";

type Route = {
	kind: "exact" | "prefix";
	path: string;
	upgrade?: true;
	fetch(request: Request): Response | Promise<Response>;
};

declare module "@deepseek-ai/cordis" {
	interface Context {
		workerHttp: { register(route: Route): () => void };
	}
}

const matches = ({ path, kind }: Route, target: string) =>
	path === target ||
	(kind === "prefix" && target.startsWith(path === "/" ? "/" : `${path}/`));

function sameOrigin(request: Request, url: URL) {
	const { headers, method } = request;
	const origin = headers.get("origin");
	if (
		url.protocol !== "https:" &&
		!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
	)
		return false;
	if (
		headers.get("host") !== url.host ||
		(origin !== null && origin !== url.origin)
	)
		return false;
	if ((method !== "GET" && method !== "HEAD") || headers.has("upgrade"))
		return origin === url.origin;
	return (
		headers.get("sec-fetch-site") !== "cross-site" ||
		headers.get("sec-fetch-mode") === "navigate"
	);
}

export function apply(ctx: Context) {
	const routes = new Map<
		string,
		{ route: Readonly<Route>; resource: boolean }
	>();
	function register(input: Route, resource: boolean) {
		const route = { ...input };
		const { path, kind, upgrade } = route;
		const url = new URL(path, "https://worker.invalid");
		if (
			path !== url.pathname ||
			url.origin !== "https://worker.invalid" ||
			(kind !== "exact" && kind !== "prefix") ||
			(kind === "prefix" && path.length > 1 && path.endsWith("/")) ||
			(upgrade && kind !== "exact")
		)
			throw new Error(`Invalid Worker route: ${path}`);
		const key = `${kind}:${path}`;
		if (routes.has(key)) throw new Error(`Duplicate Worker route: ${path}`);
		for (const entry of routes.values()) {
			if (
				entry.resource !== resource &&
				(matches(entry.route, path) || matches(route, entry.route.path))
			) {
				throw new Error(
					`Public resource and Worker route overlap: ${path} and ${entry.route.path}`,
				);
			}
		}
		const entry = { route, resource };
		routes.set(key, entry);
		return () => {
			if (routes.get(key) === entry) routes.delete(key);
		};
	}
	ctx.provide("workerHttp", { register: (route) => register(route, false) });
	ctx.provide("webServer", {
		register({ kind, path, auth, resource }: WebResourceRoute) {
			if (auth !== "anonymous" || typeof resource !== "function") {
				throw new Error(
					`Only anonymous Fetch resources are supported on Workers: ${path}`,
				);
			}
			const route: Route = {
				kind,
				path,
				async fetch({ url, method }) {
					if (method !== "GET" && method !== "HEAD") {
						return new Response(null, {
							status: 405,
							headers: { allow: "GET, HEAD" },
						});
					}
					const response = await resource(
						new Request(url, { method, redirect: "manual" }),
					);
					const headers = new Headers({
						"cache-control": "no-store",
						"content-security-policy":
							"sandbox allow-scripts; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
						"referrer-policy": "no-referrer",
						"x-content-type-options": "nosniff",
					});
					const type = response.headers.get("content-type");
					if (type) headers.set("content-type", type);
					const location = response.headers.get("location");
					if (location) {
						const target = new URL(location, url);
						if (
							target.origin !== new URL(url).origin ||
							!matches(route, target.pathname)
						) {
							await response.body?.cancel();
							return new Response(null, { status: 502, headers });
						}
						headers.set(
							"location",
							target.pathname + target.search + target.hash,
						);
					}
					if (method === "HEAD") await response.body?.cancel();
					return new Response(method === "HEAD" ? null : response.body, {
						status: response.status,
						headers,
					});
				},
			};
			return register(route, true);
		},
	} satisfies Pick<Context["webServer"], "register">);
	ctx.provide("workerApp", {
		fetch(request) {
			const url = new URL(request.url);
			if (!sameOrigin(request, url) || request.headers.has("service-worker")) {
				return new Response(null, {
					status: 403,
					headers: { "cache-control": "no-store" },
				});
			}
			const route =
				routes.get(`exact:${url.pathname}`)?.route ??
				routes
					.values()
					.filter(({ route }) => matches(route, url.pathname))
					.reduce<Readonly<Route> | undefined>(
						(best, { route }) =>
							!best || best.path.length < route.path.length ? route : best,
						undefined,
					);
			return route && (!request.headers.has("upgrade") || route.upgrade)
				? route.fetch(request)
				: new Response(null, { status: 404 });
		},
	});
}
