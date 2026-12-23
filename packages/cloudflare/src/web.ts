import { createHash } from "node:crypto";
import {
	assetFiles,
	descriptors,
	renderWeb,
} from "virtual:mtmh-cloudflare/web";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import { SessionId } from "@deepseek-ai/dsh-session";
import { validateTypertManifest } from "@deepseek-ai/dsh-typert-loader";
import type { Principal } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-typert-registry";
import type {} from "@deepseek-ai/dsh-workspace";
import type {} from "./admission.ts";
import { binaryUploadPath, boundedRequest, limitRequest } from "./budget.ts";
import type {} from "./http.ts";
import { createMux } from "./mux.ts";
import { workspaceRoot } from "./paths.ts";
import { admissionHeader, type WorkbenchAdmission } from "./platform.ts";
import { workbench, workbenchRoutes } from "./workbench-routes.ts";

const uuid =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const owner: Principal = Object.freeze({ kind: "owner" });

const viewOf = (session: WorkbenchAdmission) =>
	createHash("sha256").update(`workbench:${session.sessionId}`).digest("hex");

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

function windowKey(id: string | null) {
	return id && uuid.test(id) ? id : undefined;
}

function forwardedHeaders(request: Request) {
	const headers = new Headers(request.headers);
	for (const name of [
		"authorization",
		"cookie",
		"x-mtm-window",
		"x-mtm-view",
		admissionHeader,
	])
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
	"workerAdmission",
	"loader",
	"connection",
	"remoteAccess",
	"typert",
	"typertGateway",
	"workspaceRegistry",
];

export function apply(ctx: Context) {
	const state = ctx.durableObject;
	const { ASSETS } = ctx.workerEnv;
	const { read, active } = ctx.workerAdmission;
	const mux = createMux(ctx);
	let revocation = 0;
	const socketSessions = new WeakMap<WebSocket, WorkbenchAdmission>();

	function disconnect(socket: WebSocket, code: number, reason: string) {
		if (socket.readyState === WebSocket.OPEN) socket.close(code, reason);
		state.waitUntil(mux.close(socket));
	}

	async function scheduleExpiry() {
		const previous = await state.storage.getAlarm();
		let expiry = Infinity;
		for (const socket of state.getWebSockets()) {
			const session = socketSessions.get(socket);
			if (session && socket.readyState === WebSocket.OPEN)
				expiry = Math.min(expiry, session.expiresAt);
		}
		if (previous === (Number.isFinite(expiry) ? expiry : null)) return;
		if (Number.isFinite(expiry)) await state.storage.setAlarm(expiry);
		else await state.storage.deleteAlarm();
	}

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
	});

	ctx.provide("workerSockets", {
		async message(socket, message) {
			if (socket.readyState !== WebSocket.OPEN) return;
			const session = socketSessions.get(socket);
			if (!session || !(await active(session).catch(() => false))) {
				disconnect(socket, 1008, "Sign-in expired");
				return;
			}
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
			await scheduleExpiry();
		},
		async revoke(sessionId) {
			revocation++;
			for (const socket of state.getWebSockets(sessionId))
				disconnect(socket, 1008, "Sign-in revoked");
			await scheduleExpiry();
		},
		async expire() {
			for (const socket of state.getWebSockets()) {
				const session = socketSessions.get(socket);
				if (!session || session.expiresAt <= Date.now())
					disconnect(socket, 1008, "Sign-in expired");
			}
			await scheduleExpiry();
		},
	} satisfies Context["workerSockets"]);

	function authenticated(
		fetch: (
			request: Request,
			session: WorkbenchAdmission,
		) => Response | Promise<Response>,
	) {
		return async (request: Request) => {
			const session = read(request);
			const generation = revocation;
			if (!session || !(await active(session)) || generation !== revocation)
				return failure(401);
			return fetch(request, session);
		};
	}
	const document = authenticated((request, session) => {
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
		return new Response(
			request.method === "HEAD"
				? null
				: renderWeb(
						ctx.remoteAccess.snapshotFor(owner),
						ctx.loader.entries(),
						viewOf(session),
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
	const upgrade = authenticated(async (request, session) => {
		if (
			request.method !== "GET" ||
			request.headers.get("upgrade")?.toLowerCase() !== "websocket"
		)
			return failure(426, undefined, { upgrade: "websocket" });
		const { searchParams } = new URL(request.url);
		if (searchParams.get("view") !== viewOf(session)) return failure(409);
		const window = windowKey(searchParams.get("windowId"));
		if (!window) return failure(400);
		const { 0: client, 1: server } = new WebSocketPair();
		state.acceptWebSocket(server, [session.sessionId]);
		socketSessions.set(server, session);
		mux.open(server, owner, session, window);
		try {
			await scheduleExpiry();
		} catch {
			disconnect(server, 1011, "Sign-in unavailable");
			return failure(503);
		}
		return new Response(null, { status: 101, webSocket: client });
	});
	const api = authenticated(async (request, session) => {
		if (request.method === "GET" || request.method === "HEAD")
			return failure(404);
		if (request.method !== "POST")
			return failure(405, undefined, { allow: "POST" });
		const window = windowKey(request.headers.get("x-mtm-window"));
		if (
			request.headers.has("x-mtm-window") &&
			(!window || request.headers.get("x-mtm-view") !== viewOf(session))
		)
			return failure(409, undefined, { "x-mtm-reload": "1" });
		const generation = revocation;
		const bounded = await boundedRequest(request, forwardedHeaders(request));
		if (bounded instanceof Response) return bounded;
		if (generation !== revocation || Date.now() >= session.expiresAt)
			return failure(401);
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
					principal: owner,
					action: "fileUploads/upload",
					resources: [{ kind: "session", id }],
				}).kind !== "allow"
			)
				return failure(403, "Forbidden");
		}
		return mux.fetch(bounded, owner, session, window);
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

	const handlers = { document, canonical, upgrade, api, asset };
	ctx.effect(function* () {
		for (const { handler, ...route } of workbenchRoutes())
			yield ctx.workerHttp.register({ ...route, fetch: handlers[handler] });
	});
}
