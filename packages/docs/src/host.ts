import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-host-webserver";

export const name = "mtmh-docs";
export const inject = ["webServer"];

const siteDir = new URL("./site/", import.meta.url);
const operationShell: Asset = {
	file: "api/operation.html",
	contentType: "text/html; charset=utf-8",
};
const operationId = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;
const methods = new Set(["GET", "HEAD"]);
const mediaTypes = new Set([
	"text/html; charset=utf-8",
	"text/css; charset=utf-8",
	"text/javascript; charset=utf-8",
	"application/json",
]);

type Asset = { readonly file: string; readonly contentType: string };
type Assets = ReadonlyMap<string, Asset>;

function readAssets(directory: URL): Assets {
	const tableUrl = new URL("routes.json", directory);
	const raw = JSON.parse(readFileSync(tableUrl, "utf8")) as Record<
		string,
		Asset
	>;
	const entries = Object.entries(raw);
	if (entries.length === 0)
		throw new Error("mtmh-docs: generated route table is empty");
	const assets = new Map<string, Asset>();
	for (const [pathname, asset] of entries) {
		if (
			!pathname.startsWith("/docs") ||
			!asset ||
			typeof asset.file !== "string" ||
			!mediaTypes.has(asset.contentType)
		)
			throw new Error(`mtmh-docs: invalid generated route ${pathname}`);
		assets.set(pathname, asset);
	}
	return assets;
}

function operationPath(pathname: string): boolean {
	const match = /^\/docs\/api\/([^/]+)\/?$/.exec(pathname);
	if (match === null) return false;
	try {
		return operationId.test(decodeURIComponent(match[1]));
	} catch {
		return false;
	}
}

async function serveDoc(
	request: Request,
	assets: Assets,
	directory: URL,
): Promise<Response> {
	if (!methods.has(request.method))
		return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
	const pathname = new URL(request.url).pathname;
	const asset = assets.get(pathname);
	if (asset === undefined) {
		if (!operationPath(pathname)) return new Response(null, { status: 404 });
		const body =
			request.method === "HEAD"
				? null
				: await readFile(new URL(operationShell.file, directory));
		return new Response(body, {
			headers: {
				"cache-control": "no-cache",
				"content-type": operationShell.contentType,
				"x-content-type-options": "nosniff",
			},
		});
	}
	const body =
		request.method === "HEAD"
			? null
			: await readFile(new URL(asset.file, directory));
	return new Response(body, {
		headers: {
			"cache-control": "no-cache",
			"content-type": asset.contentType,
			"x-content-type-options": "nosniff",
		},
	});
}

export function apply(ctx: Context): void {
	ctx.effect(() => {
		const assets = readAssets(siteDir);
		return ctx.webServer.register({
			kind: "prefix",
			path: "/docs",
			auth: "anonymous",
			resource: (request) => serveDoc(request, assets, siteDir),
		});
	}, "mtmh-docs: /docs");
}
