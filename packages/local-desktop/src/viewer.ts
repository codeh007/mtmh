import { openAsBlob } from "node:fs";
import { request } from "node:http";
import { extname } from "node:path";
import type {
	WebResourceRoute,
	WebUpgradeRoute,
} from "@deepseek-ai/dsh-host-webserver";
import type { session } from "./session.js";
import { socketPath, viewPath } from "./types.ts";

const contentTypes: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".css": "text/css",
	".js": "text/javascript",
	".wasm": "application/wasm",
	".json": "application/json",
	".png": "image/png",
	".svg": "image/svg+xml",
	".jpg": "image/jpeg",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".mp3": "audio/mpeg",
	".oga": "audio/ogg",
};

export function viewer(desktop: ReturnType<typeof session>) {
	const page: WebResourceRoute = {
		kind: "prefix",
		path: viewPath,
		async resource(request, peer) {
			if (peer?.principal.kind !== "owner" || peer.signal.aborted)
				return new Response(null, { status: 403 });
			const { state, generation } = desktop.read();
			const prefix = `${viewPath}/${generation}/`;
			const { pathname } = new URL(request.url);
			if (state !== "ready" || !pathname.startsWith(prefix))
				return new Response(null, { status: 410 });
			const file = pathname.slice(prefix.length);
			const type = contentTypes[extname(file)];
			if (
				!type ||
				!/^(?:index\.html|package\.json|assets\/[\w.-]+|app\/locale\/[\w-]+\.json|core\/decoders\/qoi\/qoi_viewer_bg\.wasm)$/.test(
					file,
				)
			)
				return new Response(null, { status: 404 });
			try {
				const body = await openAsBlob(`/usr/share/kasmvnc/www/${file}`);
				return new Response(body, {
					headers: {
						"content-type": type,
						"cache-control": "no-store",
						"referrer-policy": "no-referrer",
						"x-content-type-options": "nosniff",
						"permissions-policy": "clipboard-read=(), clipboard-write=()",
						"content-security-policy":
							"sandbox allow-scripts allow-same-origin; frame-ancestors 'self'; default-src 'self'; connect-src 'self' data:; script-src 'self' 'wasm-unsafe-eval' 'sha256-+w4uuxDuaRJ0kH5I4sifAwedyfxg1il+lsKFqslG+L0='; script-src-attr 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'",
					},
				});
			} catch {
				return new Response(null, { status: 404 });
			}
		},
	};

	const upgrade: WebUpgradeRoute = {
		path: socketPath,
		handler(req, socket, head, peer) {
			const key = req.headers["sec-websocket-key"];
			if (
				peer?.principal.kind !== "owner" ||
				peer.signal.aborted ||
				!req.headers.origin ||
				req.method !== "GET" ||
				req.headers.upgrade?.toLowerCase() !== "websocket" ||
				req.headers["sec-websocket-version"] !== "13" ||
				req.headers["sec-websocket-protocol"] !== "binary" ||
				!key ||
				!/^[a-zA-Z0-9+/]{22}==$/.test(key)
			) {
				socket.destroy();
				return;
			}
			const generation = new URL(
				req.url ?? "/",
				"http://localhost",
			).searchParams.get("generation");
			const close = () => socket.destroy();
			const lease = desktop.acquire(generation ?? "", close);
			if (!lease) {
				socket.destroy();
				return;
			}
			const { port, authorization } = lease.target;
			const upstream = request({
				host: "127.0.0.1",
				port,
				path: "/websockify",
				agent: false,
				headers: {
					Connection: "Upgrade",
					Upgrade: "websocket",
					Authorization: authorization,
					Origin: `http://127.0.0.1:${port}`,
					"Sec-WebSocket-Key": key,
					"Sec-WebSocket-Protocol": "binary",
					"Sec-WebSocket-Version": "13",
				},
			});
			const timeout = setTimeout(close, 5000);
			peer.signal.addEventListener("abort", close, { once: true });
			socket.once("end", close);
			socket.once("close", () => {
				clearTimeout(timeout);
				peer.signal.removeEventListener("abort", close);
				upstream.destroy();
				lease.release();
			});
			upstream.once("error", close);
			upstream.once("response", close);
			upstream.once("upgrade", (res, remote, bytes) => {
				clearTimeout(timeout);
				const accept = res.headers["sec-websocket-accept"];
				if (
					socket.destroyed ||
					res.statusCode !== 101 ||
					!accept ||
					res.headers["sec-websocket-protocol"] !== "binary"
				) {
					remote.destroy();
					close();
					return;
				}
				remote.once("error", close);
				remote.once("close", close);
				socket.once("close", () => remote.destroy());
				socket.write(
					`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: binary\r\n\r\n`,
				);
				if (head.length) remote.write(head);
				if (bytes.length) socket.write(bytes);
				remote.pipe(socket).pipe(remote);
			});
			upstream.end();
		},
	};
	return { page, upgrade };
}
