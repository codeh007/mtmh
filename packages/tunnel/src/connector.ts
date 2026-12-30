import {
	type ClientRequest,
	request as http,
	type IncomingMessage,
	type OutgoingHttpHeaders,
	validateHeaderName,
	validateHeaderValue,
} from "node:http";
import { request as https } from "node:https";
import WebSocket, { type RawData } from "ws";

const chunkSize = 49152;
const messageSize = 2 * 1024 * 1024;
const queueLimit = 8 * 1024 * 1024;
const hop =
	/^(connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|expect|sec-websocket-(key|version|accept|extensions))$/i;

type Frame = {
	t: string;
	id: string;
	method: string;
	path: string;
	headers: [string, string][];
	ws: boolean;
	binary: boolean;
	data: string;
	code?: number;
};
type Stream = {
	request?: ClientRequest;
	socket?: WebSocket;
	response?: IncomingMessage;
	ack?: () => void;
	writing?: boolean;
	ended?: boolean;
};

export function loopback(origin: string) {
	const url = new URL(origin);
	if (
		!/^https?:$/.test(url.protocol) ||
		!/^(127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname) ||
		url.username ||
		url.password ||
		url.pathname !== "/" ||
		url.search ||
		url.hash
	)
		throw new Error("Loopback DSH listener required");
	return url;
}
function requestHeaders(frame: Frame, host: string) {
	const headers: OutgoingHttpHeaders = Object.create(null);
	if (
		typeof frame.ws !== "boolean" ||
		typeof frame.path !== "string" ||
		!/^\/(?!\/)/.test(frame.path) ||
		/[\\#\p{Cc}]/u.test(frame.path) ||
		typeof frame.method !== "string" ||
		!(frame.ws ? /^GET$/ : /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/).test(
			frame.method,
		) ||
		!Array.isArray(frame.headers)
	)
		throw new Error();
	for (const pair of frame.headers) {
		if (
			!Array.isArray(pair) ||
			pair.length !== 2 ||
			typeof pair[0] !== "string" ||
			typeof pair[1] !== "string"
		)
			throw new Error();
		const key = pair[0].toLowerCase();
		const value = pair[1];
		validateHeaderName(key);
		validateHeaderValue(key, value);
		if (hop.test(key) || key === "content-length") continue;
		const previous = headers[key];
		if (previous === undefined) headers[key] = value;
		else if (
			key === "host" ||
			key === "origin" ||
			key === "sec-websocket-protocol"
		)
			throw new Error();
		else headers[key] = `${previous}${key === "cookie" ? "; " : ", "}${value}`;
	}
	if (headers.host !== host) throw new Error();
	return headers;
}
function decode(data: string, limit: number) {
	if (typeof data !== "string" || data.length > Math.ceil(limit / 3) * 4)
		throw new Error();
	const bytes = Buffer.from(data, "base64");
	if (bytes.length > limit || bytes.toString("base64") !== data)
		throw new Error();
	return bytes;
}
function closeCode(code?: number) {
	if (
		Number.isInteger(code) &&
		code !== undefined &&
		((code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) ||
			(code >= 3000 && code <= 4999))
	)
		return code;
	return undefined;
}
function responseHeaders(response: IncomingMessage) {
	const pairs: [string, string][] = [];
	const raw = response.rawHeaders;
	for (let i = 0; i < raw.length; i += 2)
		if (!hop.test(raw[i])) pairs.push([raw[i], raw[i + 1]]);
	return pairs;
}

export function connect(edge: WebSocket, origin: string, id: string) {
	const target = loopback(origin);
	if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid instance");
	const host = `r-${id}.yuepa8.com`;
	const streams = new Map<string, Stream>();
	let alive = true;
	function send(frame: object) {
		if (edge.readyState !== WebSocket.OPEN) return;
		const text = JSON.stringify(frame);
		if (edge.bufferedAmount + Buffer.byteLength(text) > queueLimit) {
			edge.terminate();
			return;
		}
		edge.send(text);
	}
	function finish(id: string, stream: Stream, code?: number) {
		if (!streams.delete(id)) return;
		stream.ack?.();
		stream.request?.destroy();
		stream.response?.destroy();
		if (stream.socket?.readyState === WebSocket.OPEN && code !== undefined)
			stream.socket.close(code);
		else stream.socket?.terminate();
	}
	async function respond(id: string, stream: Stream, res: IncomingMessage) {
		stream.response = res;
		send({
			t: "response",
			id,
			status: res.statusCode,
			headers: responseHeaders(res),
		});
		for await (const chunk of res) {
			for (let i = 0; i < chunk.length; i += chunkSize) {
				if (streams.get(id) !== stream) return;
				const { promise, resolve } = Promise.withResolvers<void>();
				stream.ack = resolve;
				send({
					t: "data",
					id,
					data: chunk.subarray(i, i + chunkSize).toString("base64"),
				});
				await promise;
			}
		}
		if (streams.get(id) === stream) {
			send({ t: "end", id });
			finish(id, stream);
		}
	}
	function open(frame: Frame, stream: Stream) {
		const { id, path, method } = frame;
		const headers = requestHeaders(frame, host);
		const fail = (code?: number) => {
			if (streams.get(id) !== stream) return;
			finish(id, stream);
			send({ t: "close", id, code: closeCode(code) });
		};
		const response = (res: IncomingMessage) => {
			if (streams.get(id) !== stream) {
				res.destroy();
				return;
			}
			void respond(id, stream, res).catch(() => fail());
		};
		if (!frame.ws) {
			if (method !== "GET" && method !== "HEAD")
				headers["transfer-encoding"] = "chunked";
			const request = target.protocol === "https:" ? https : http;
			const req = request(
				target,
				{ path, method, headers, agent: false },
				response,
			);
			stream.request = req;
			req.on("error", () => fail());
			req.flushHeaders();
			if (method === "GET" || method === "HEAD") req.end();
			return;
		}
		const protocols = String(headers["sec-websocket-protocol"] ?? "")
			.split(",")
			.map((p) => p.trim())
			.filter(Boolean);
		delete headers["sec-websocket-protocol"];
		const ws = new WebSocket(
			target.origin.replace(/^http/, "ws") + path,
			protocols,
			{
				headers,
				agent: false,
				perMessageDeflate: false,
				handshakeTimeout: 10000,
				maxPayload: messageSize,
			},
		);
		stream.socket = ws;
		let upgrade: [string, string][] = [];
		ws.on("upgrade", (res) => {
			upgrade = responseHeaders(res);
		});
		ws.on("unexpected-response", (_, res) => response(res));
		ws.on("open", () =>
			send({ t: "response", id, status: 101, headers: upgrade }),
		);
		ws.on("message", (data, binary) => {
			if (streams.get(id) === stream)
				send({
					t: "message",
					id,
					data: data.toString(binary ? "base64" : "utf8"),
					binary,
				});
		});
		ws.on("error", () => fail());
		ws.on("close", fail);
	}
	function receive(raw: RawData, binary: boolean) {
		let frame: Frame;
		try {
			frame = JSON.parse(raw.toString());
		} catch {
			edge.terminate();
			return;
		}
		if (binary || !frame || typeof frame.t !== "string") {
			edge.terminate();
			return;
		}
		const { t, id, data } = frame;
		if (t === "ping") {
			send({ t: "pong" });
			return;
		}
		if (t === "pong") {
			alive = true;
			return;
		}
		if (typeof id !== "string" || !id || id.length > 64) {
			edge.terminate();
			return;
		}
		let stream = streams.get(id);
		try {
			if (t === "open") {
				if (stream || streams.size >= 64) throw new Error();
				stream = {};
				streams.set(id, stream);
				open(frame, stream);
				return;
			}
			if (!stream) return;
			if (t === "close") {
				finish(id, stream, closeCode(frame.code));
				return;
			}
			if (t === "ack" && stream.ack) {
				stream.ack();
				stream.ack = undefined;
				return;
			}
			if (t === "end" && !stream.ended && !stream.writing) {
				stream.ended = true;
				stream.request?.end();
				return;
			}
			if (
				t === "data" &&
				stream.request &&
				!stream.writing &&
				!stream.ended &&
				!["GET", "HEAD"].includes(stream.request.method)
			) {
				const bytes = decode(data, chunkSize);
				stream.writing = true;
				stream.request.write(bytes, (error) => {
					if (!stream || streams.get(id) !== stream || error) return;
					stream.writing = false;
					send({ t: "ack", id });
				});
				return;
			}
			if (
				t === "message" &&
				stream.socket?.readyState === WebSocket.OPEN &&
				typeof frame.binary === "boolean" &&
				typeof data === "string"
			) {
				const bytes = frame.binary ? decode(data, messageSize) : data;
				const size = Buffer.byteLength(bytes);
				if (
					size > messageSize ||
					stream.socket.bufferedAmount + size > queueLimit
				)
					throw new Error();
				stream.socket.send(bytes, { binary: frame.binary });
				return;
			}
			throw new Error();
		} catch {
			if (stream) finish(id, stream);
			send({ t: "close", id });
		}
	}
	const heartbeat = setInterval(() => {
		if (!alive) {
			edge.terminate();
			return;
		}
		alive = false;
		send({ t: "ping" });
	}, 15000);
	function stop() {
		clearInterval(heartbeat);
		edge.off("message", receive);
		edge.off("close", stop);
		for (const [key, stream] of streams) finish(key, stream);
	}
	edge.on("message", receive);
	edge.once("close", stop);
	return stop;
}
