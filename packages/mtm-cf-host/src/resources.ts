import type {
	WebResourceRoute,
	WebRoute,
} from "@deepseek-ai/dsh-host-webserver";

export const extensionPath =
	/^\/(?!(?:api|access|plugins|assets)(?:\/|$))[a-zA-Z0-9][\w-]*(?:\/|$)/;

function matches(route: WebResourceRoute, path: string) {
	return (
		route.path === path ||
		(route.kind === "prefix" && path.startsWith(`${route.path}/`))
	);
}

export function resources() {
	const routes = new Set<WebResourceRoute>();
	const lookup = (path: string) =>
		Array.from(routes).find((route) => matches(route, path));
	return {
		register(route: WebResourceRoute | WebRoute) {
			const { kind, path, auth } = route;
			if (
				!("resource" in route) ||
				typeof route.resource !== "function" ||
				"handler" in route ||
				auth !== "anonymous" ||
				(kind !== "exact" && kind !== "prefix") ||
				!extensionPath.test(path) ||
				!/^\/[\w-]+(?:\/[\w-]+(?:\.[\w-]+)*)*$/.test(path)
			)
				throw new Error(
					`Expected an anonymous Fetch resource outside the platform routes: ${path}`,
				);
			const entry = { kind, path, resource: route.resource };
			if (
				lookup(path) ||
				Array.from(routes).some((other) => matches(entry, other.path))
			)
				throw new Error(`Overlapping resource route: ${path}`);
			routes.add(entry);
			return () => {
				routes.delete(entry);
			};
		},
		async fetch(request: Request) {
			const { method } = request;
			if (method !== "GET" && method !== "HEAD")
				return new Response(null, {
					status: 405,
					headers: { allow: "GET, HEAD" },
				});
			const url = new URL(request.url);
			const route = lookup(url.pathname);
			if (!route) return new Response(null, { status: 404 });
			const response = await route.resource(request);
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
				if (target.origin !== url.origin || !matches(route, target.pathname))
					return new Response(null, { status: 502 });
				headers.set("location", target.pathname + target.search + target.hash);
			}
			if (method === "HEAD") await response.body?.cancel();
			return new Response(method === "HEAD" ? null : response.body, {
				status: response.status,
				headers,
			});
		},
	};
}
