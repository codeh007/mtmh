import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";
import {
	assetFiles,
	descriptors,
	renderWeb,
} from "virtual:mtmh-cloudflare/web";
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-agent-preset-registry";
import { REMOTE_STREAM_MUX_PATH } from "@deepseek-ai/dsh-api-gateway/stream-protocol";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import type { ProfileContext } from "@deepseek-ai/dsh-app-boot";
import { API_PATH } from "@deepseek-ai/dsh-client-connection";
import { SessionId } from "@deepseek-ai/dsh-session";
import { validateTypertManifest } from "@deepseek-ai/dsh-typert-loader";
import type { Principal } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-typert-registry";
import type {} from "@deepseek-ai/dsh-workspace";
import { binaryUploadPath, boundedRequest, limitRequest } from "./budget.ts";
import { browser } from "./credentials.ts";
import type {} from "./http.ts";
import { createMux } from "./mux.ts";
import { workspaceRoot } from "./paths.ts";
import type {} from "./platform.ts";

const home = "/dsh";
const dir = `${home}/profiles/web`;
const workbench = "/harness";
const browserCookie = "__Host-mtm=";
const uuid =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const owner: Principal = Object.freeze({ kind: "owner" });

function authenticate(
	request: Request,
	expected: Buffer | undefined,
): Principal | undefined {
	if (!expected) return;
	const match = /^Basic[ \t]+([A-Za-z0-9+/]+={0,2})$/i.exec(
		request.headers.get("authorization") ?? "",
	);
	if (!match) return;
	let decoded: string;
	try {
		decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
			Uint8Array.from(atob(match[1]), (byte) => byte.charCodeAt(0)),
		);
	} catch {
		return;
	}
	if (
		decoded.startsWith("owner:") &&
		timingSafeEqual(
			createHash("sha256").update(decoded.slice(6)).digest(),
			expected,
		)
	)
		return owner;
	return undefined;
}

function failure(
	status: number,
	message?: string,
	headers?: Record<string, string>,
) {
	return new Response(message ?? null, {
		status,
		headers: { "cache-control": "no-store", ...headers },
	});
}

function browserTag(request: Request) {
	const matches = request.headers
		.get("cookie")
		?.split(/;\s*/)
		.filter((part) => part.startsWith(browserCookie));
	if (matches?.length !== 1) return;
	const tag = matches[0].slice(browserCookie.length);
	return uuid.test(tag) ? tag : undefined;
}

function windowKey(tag: string | undefined, id: string | null) {
	return tag && id && uuid.test(id) ? `${tag}:${id}` : undefined;
}

function forwardedHeaders(request: Request) {
	const headers = new Headers(request.headers);
	for (const name of ["authorization", "cookie", "x-mtm-window"])
		headers.delete(name);
	return headers;
}

function isFetcher(value: unknown): value is Pick<Fetcher, "fetch"> {
	return (
		typeof value === "object" &&
		value !== null &&
		"fetch" in value &&
		typeof value.fetch === "function"
	);
}

export const inject = [
	"durableObject",
	"workerEnv",
	"workerHttp",
	"loader",
	"connection",
	"remoteAccess",
	"typert",
	"typertGateway",
	"workspaceRegistry",
];

export function apply(ctx: Context) {
	const state = ctx.durableObject;
	const { OPERATOR_SHA256, ASSETS } = ctx.workerEnv;
	const expected =
		typeof OPERATOR_SHA256 === "string" &&
		/^[a-f0-9]{64}$/.test(OPERATOR_SHA256)
			? Buffer.from(OPERATOR_SHA256, "hex")
			: undefined;
	const mux = createMux(ctx);
	const turns = new Map<Agent, () => void>();

	ctx.provide("profileContext", {
		name: "web",
		home,
		dir,
		cwd: workspaceRoot,
		patchPath: `${dir}/cordis.patch.yml`,
		installAnchor: `${dir}/package.json`,
		startedBundles: [],
		overlayPaths: [],
		telemetryDisabledEnv: "1",
	} satisfies ProfileContext);

	ctx.on("agent/status", ({ agent, status }) => {
		if (status === "running") {
			if (turns.has(agent)) return;
			const { promise, resolve } = Promise.withResolvers<void>();
			turns.set(agent, resolve);
			state.waitUntil(promise);
		} else {
			turns.get(agent)?.();
			turns.delete(agent);
		}
	});
	ctx.effect(() => () => {
		for (const resolve of turns.values()) resolve();
		turns.clear();
	});

	ctx.on("worker/ready", async () => {
		for (const socket of state.getWebSockets()) {
			if (socket.readyState === WebSocket.OPEN)
				socket.close(1012, "Reconnect to workspace");
		}
		const manifests = await Promise.all(
			descriptors.map(async ([name, load]) =>
				validateTypertManifest(name, await load()),
			),
		);
		for (const manifest of manifests) ctx.typert.register(manifest);
		if (
			!(await ctx.workspaceRegistry.initializeDefault(
				async () => workspaceRoot,
			))
		)
			await ctx.workspaceRegistry.create(workspaceRoot);
		const presets = ctx.get("agentPresets");
		if (presets) {
			await presets.resolve();
			for (const { id, broken } of await presets.list())
				if (broken !== undefined) throw new Error(`${id}: ${broken}`);
		}
	});

	ctx.provide("workerSockets", {
		async message(socket, message) {
			if (socket.readyState !== WebSocket.OPEN) return;
			if (typeof message !== "string") socket.close(1003, "Expected text");
			else {
				const maximum = 1024 * 1024;
				const bytes =
					message.length > maximum
						? message.length
						: new TextEncoder().encode(message).byteLength;
				if (bytes > maximum) socket.close(1009, "Frame too large");
				else if (mux.dispatch(socket, message, bytes)) return;
				else socket.close(1002, "Invalid stream message");
			}
			await mux.close(socket);
		},
		async close(socket) {
			if (socket.readyState === WebSocket.CLOSING) socket.close();
			await mux.close(socket);
		},
	} satisfies Context["workerSockets"]);

	function authenticated(
		fetch: (
			request: Request,
			principal: Principal,
		) => Response | Promise<Response>,
	) {
		return (request: Request) => {
			const principal = authenticate(request, expected);
			return principal
				? fetch(request, principal)
				: failure(401, undefined, {
						"www-authenticate":
							'Basic realm="DeepSeek Harness", charset="UTF-8"',
					});
		};
	}
	const document = authenticated((request, principal) => {
		if (request.method !== "GET" && request.method !== "HEAD")
			return failure(405, undefined, { allow: "GET, HEAD" });
		const headers = new Headers({
			"content-type": "text/html; charset=utf-8",
			"cache-control": "private, no-store",
			"content-security-policy":
				"frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
		});
		if (!browserTag(request))
			headers.set(
				"set-cookie",
				`${browserCookie}${crypto.randomUUID()}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`,
			);
		return new Response(
			request.method === "HEAD"
				? null
				: renderWeb(
						ctx.remoteAccess.snapshotFor(principal),
						ctx.loader.entries(),
					),
			{ headers },
		);
	});
	const canonical = authenticated((request) => {
		if (request.method !== "GET" && request.method !== "HEAD")
			return failure(405, undefined, { allow: "GET, HEAD" });
		return failure(308, undefined, {
			location: workbench + new URL(request.url).search,
		});
	});
	const upgrade = authenticated((request, principal) => {
		if (
			request.method !== "GET" ||
			request.headers.get("upgrade")?.toLowerCase() !== "websocket"
		)
			return failure(426, undefined, { upgrade: "websocket" });
		const tag = browserTag(request);
		const window = windowKey(
			tag,
			new URL(request.url).searchParams.get("windowId"),
		);
		if (!tag || !window) return failure(400);
		const { 0: client, 1: server } = new WebSocketPair();
		state.acceptWebSocket(server);
		mux.open(server, principal, tag, window);
		return new Response(null, { status: 101, webSocket: client });
	});
	const api = authenticated(async (request, principal) => {
		if (request.method === "GET" || request.method === "HEAD")
			return failure(404);
		if (request.method !== "POST")
			return failure(405, undefined, { allow: "POST" });
		const bounded = await boundedRequest(request, forwardedHeaders(request));
		if (bounded instanceof Response) return bounded;
		const { pathname, searchParams } = new URL(request.url);
		const limited = limitRequest(state.storage, pathname);
		if (limited) return limited;
		if (pathname === binaryUploadPath) {
			const id = SessionId(searchParams.get("sessionId") ?? "");
			const workspace = ctx.workspaceRegistry
				.list()
				.find(({ path }) => path === workspaceRoot);
			if (
				!id ||
				!workspace?.getSessionHeaders().some((row) => row.id === id) ||
				ctx.remoteAccess.decide({
					principal,
					action: "fileUploads/upload",
					resources: [{ kind: "session", id }],
				}).kind !== "allow"
			)
				return failure(403, "Forbidden");
		}
		const tag = browserTag(request);
		const window = windowKey(tag, request.headers.get("x-mtm-window"));
		return browser.run(tag, () => mux.fetch(bounded, principal, window));
	});
	const asset = authenticated((request) => {
		if (request.method !== "GET" && request.method !== "HEAD")
			return failure(405, undefined, { allow: "GET, HEAD" });
		const url = new URL(request.url);
		const target =
			assetFiles.get(url.pathname + url.search) ?? assetFiles.get(url.pathname);
		if (!target || !isFetcher(ASSETS)) return failure(404);
		return ASSETS.fetch(
			new Request(new URL(target, url), {
				method: request.method,
				headers: forwardedHeaders(request),
				redirect: "manual",
			}),
		);
	});

	ctx.effect(function* () {
		const { register } = ctx.workerHttp;
		yield register({ kind: "exact", path: workbench, fetch: document });
		yield register({ kind: "exact", path: `${workbench}/`, fetch: canonical });
		yield register({ kind: "prefix", path: API_PATH, fetch: api });
		yield register({
			kind: "exact",
			path: REMOTE_STREAM_MUX_PATH,
			fetch: upgrade,
			upgrade: true,
		});
		for (const path of new Set(
			[...assetFiles.keys()].map((key) => key.split("?", 1)[0]),
		)) {
			yield register({ kind: "exact", path, fetch: asset });
		}
	});
}
