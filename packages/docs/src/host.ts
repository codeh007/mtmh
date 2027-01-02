import type { Context } from "@deepseek-ai/cordis";
import type { WebResourceRoute } from "@deepseek-ai/dsh-host-webserver";
import { isRoutableOperationId } from "./api.js";

export const name = "mtmh-docs";
export const inject = ["webServer"];

declare const SITE: {
	pages: Record<string, string>;
	operation: string;
	style: string;
	api: string;
	search: string;
	index: string;
};

const assets = new Map<string, [string, string]>([
	["/docs/site.css", [SITE.style, "text/css; charset=utf-8"]],
	["/docs/api.js", [SITE.api, "text/javascript; charset=utf-8"]],
	["/docs/search.js", [SITE.search, "text/javascript; charset=utf-8"]],
	["/docs/search.json", [SITE.index, "application/json"]],
]);
const scripts = `<script type="application/json" data-guides>${SITE.index.replaceAll("<", "\\u003c")}</script><script>${SITE.search}</script></body></html>`;

function operationId(page: string): string | undefined {
	const match = /^\/docs\/api\/([^/]+)$/.exec(page);
	if (!match) return undefined;
	try {
		const id = decodeURIComponent(match[1]);
		if (isRoutableOperationId(id)) return id;
	} catch {}
	return undefined;
}

export const route = {
	kind: "prefix",
	path: "/docs",
	auth: "anonymous",
	async resource(request) {
		const headers = {
			"cache-control": "no-cache",
			"x-content-type-options": "nosniff",
		};
		const missing = () => new Response(null, { status: 404, headers });
		if (request.method !== "GET" && request.method !== "HEAD") return missing();
		const { pathname, search } = new URL(request.url);
		const asset = assets.get(pathname);
		if (asset)
			return new Response(request.method === "HEAD" ? null : asset[0], {
				headers: { ...headers, "content-type": asset[1] },
			});
		const index = pathname.endsWith("/index.html");
		const page = pathname.replace(/\/(?:index\.html)?$/, "");
		const id = operationId(page);
		if (!id && !Object.hasOwn(SITE.pages, page)) return missing();
		if (index || (id && page !== pathname)) {
			const target = id ? `../${id}` : "./";
			return new Response(null, {
				status: 308,
				headers: { ...headers, location: target + search },
			});
		}
		const base = "../".repeat(pathname.split("/").length - 2) || "./";
		const html = id ? SITE.operation : SITE.pages[page];
		return new Response(
			request.method === "HEAD"
				? null
				: html.replace("<head>", `<head><base href="${base}">`) + scripts,
			{
				headers: { ...headers, "content-type": "text/html; charset=utf-8" },
			},
		);
	},
} satisfies WebResourceRoute;

export function apply(ctx: Context): void {
	ctx.effect(() => ctx.webServer.register(route), "mtmh-docs: /docs");
}
