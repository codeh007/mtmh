import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { openAsBlob } from "node:fs";
import { mkdtempDisposable, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import { basename } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type {
	WebResourceRoute,
	WebUpgradeRoute,
} from "@deepseek-ai/dsh-host-webserver";
import { createWebSocketStream, type WebSocket, WebSocketServer } from "ws";
import type { Target } from "./runtime.js";
import type { session } from "./session.js";
import { socketPath, viewPath } from "./types.ts";

const binary = "/usr/bin/X0tigervnc";

async function share(
	{ env, home }: Target,
	writable: boolean,
	client: WebSocket,
	signal: AbortSignal,
) {
	if (!env.DISPLAY) throw new Error("Missing virtual desktop display.");
	await using directory = await mkdtempDisposable(`${home}/viewer-`);
	const options = { cwd: directory.path, env };
	const { stdout } = await promisify(execFile)(binary, ["--version"], {
		...options,
		signal,
		timeout: 3000,
	});
	const path = `${directory.path}/rfb`;
	signal.throwIfAborted();
	const child = spawn(
		binary,
		[
			"-display",
			env.DISPLAY,
			"-rfbport",
			"-1",
			"-rfbunixpath",
			path,
			"-SecurityTypes=None",
			"-AcceptSetDesktopSize=0",
			`-AcceptKeyEvents=${Number(writable)}`,
			`-AcceptPointerEvents=${Number(writable)}`,
			...(/version 1\.1[2-4]\./i.test(stdout)
				? []
				: ["-AcceptCutText=0", "-SendCutText=0"]),
		],
		{ ...options, stdio: "ignore" },
	);
	const exited = new AbortController();
	child.once("error", () => exited.abort());
	const closed = new Promise<void>((resolve) => {
		child.once("close", () => {
			exited.abort();
			resolve();
		});
	});
	try {
		const lifetime = AbortSignal.any([signal, exited.signal]);
		const startup = AbortSignal.any([lifetime, AbortSignal.timeout(5000)]);
		while (!(await stat(path).catch(() => undefined))?.isSocket())
			await delay(30, undefined, { signal: startup });
		startup.throwIfAborted();
		const remote = createConnection({ path });
		const stream = createWebSocketStream(client);
		remote.on("error", () => stream.destroy());
		stream.on("error", () => remote.destroy());
		try {
			remote.pipe(stream).pipe(remote);
			await once(remote, "close", { signal: lifetime });
		} finally {
			remote.destroy();
			stream.destroy();
		}
	} finally {
		child.kill();
		const kill = setTimeout(() => child.kill("SIGKILL"), 1000);
		await closed;
		clearTimeout(kill);
	}
}

const headers = {
	"cache-control": "no-store",
	"referrer-policy": "no-referrer",
	"x-content-type-options": "nosniff",
	"cross-origin-resource-policy": "same-origin",
	"permissions-policy": "clipboard-read=(), clipboard-write=()",
};

function frame(writable: boolean) {
	const nonce = randomBytes(16).toString("base64");
	return new Response(
		`<!doctype html>
<meta charset="utf-8"><title>Linux desktop</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#151515}</style>
<body><script type="module" nonce="${nonce}">
const notify = value => parent.postMessage({action:"connection_state", value}, location.origin);
try {
	const {default: RFB} = await import("./${basename(viewPath)}/core/rfb.js");
	const url = new URL("./${basename(socketPath)}", location.href);
	url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
	url.search = location.search;
	const rfb = new RFB(document.body, url.href, {wsProtocols:["binary"]});
	rfb.viewOnly = ${!writable};
	rfb.scaleViewport = true;
	rfb.addEventListener("connect", () => notify("connected"));
	rfb.addEventListener("disconnect", event => notify(event.detail.clean ? "disconnected" : "failed"));
	window.addEventListener("pagehide", () => rfb.disconnect(), {once:true});
} catch { notify("failed"); }
</script>`,
		{
			headers: {
				...headers,
				"content-type": "text/html; charset=utf-8",
				"content-security-policy": `sandbox allow-scripts allow-same-origin; frame-ancestors 'self'; default-src 'none'; connect-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'none'`,
			},
		},
	);
}

export function viewer(desktop: ReturnType<typeof session>) {
	const page: WebResourceRoute = {
		kind: "prefix",
		path: viewPath,
		async resource(request, peer) {
			if (peer?.principal.kind !== "owner" || peer.signal.aborted)
				return new Response(null, { status: 403 });
			const current = desktop.read();
			const { pathname, searchParams } = new URL(request.url);
			if (current.state !== "ready") return new Response(null, { status: 410 });
			if (pathname === viewPath) {
				if (
					searchParams.get("generation") !== current.generation ||
					searchParams.get("revision") !== current.revision
				)
					return new Response(null, { status: 410 });
				return frame(current.control === "user");
			}
			const file = pathname.slice(viewPath.length + 1);
			if (!/^(?:core|vendor)\/(?:[\w-]+\/)*[\w.-]+\.js$/.test(file))
				return new Response(null, { status: 404 });
			try {
				return new Response(await openAsBlob(`/usr/share/novnc/${file}`), {
					headers: { ...headers, "content-type": "text/javascript" },
				});
			} catch {
				return new Response(null, { status: 404 });
			}
		},
	};
	const server = new WebSocketServer({
		noServer: true,
		clientTracking: false,
		maxPayload: 1048576,
	});
	const upgrade: WebUpgradeRoute = {
		path: socketPath,
		handler(req, socket, head, peer) {
			const { searchParams } = new URL(req.url ?? "/", "http://localhost");
			const current = desktop.read();
			if (
				peer?.principal.kind !== "owner" ||
				peer.signal.aborted ||
				!req.headers.origin ||
				req.headers["sec-websocket-protocol"] !== "binary" ||
				current.state !== "ready" ||
				current.switching ||
				searchParams.get("generation") !== current.generation ||
				searchParams.get("revision") !== current.revision
			) {
				socket.destroy();
				return;
			}
			server.handleUpgrade(req, socket, head, (client) => {
				const controller = new AbortController();
				function close() {
					controller.abort();
					socket.destroy();
					return done;
				}
				const lease = desktop.acquire(current.generation, close);
				if (!lease) {
					client.terminate();
					return;
				}
				const done = share(
					lease.target,
					lease.writable,
					client,
					controller.signal,
				)
					.catch(() => {})
					.finally(() => {
						peer.signal.removeEventListener("abort", close);
						socket.destroy();
						lease.release();
					});
				client.once("error", close);
				socket.once("close", close);
				peer.signal.addEventListener("abort", close, { once: true });
			});
		},
	};
	return { page, upgrade };
}
