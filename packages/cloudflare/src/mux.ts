import type { Context } from "@deepseek-ai/cordis";
import type { TypertGatewayWireStream } from "@deepseek-ai/dsh-api-gateway";
import {
	parseRemoteStreamClientMessage,
	REMOTE_EVENT_RESULT_ENDPOINT,
	type RemoteStreamClientMessage,
	type RemoteStreamFailure,
	type RemoteStreamServerMessage,
} from "@deepseek-ai/dsh-api-gateway/stream-protocol";
import { API_PATH } from "@deepseek-ai/dsh-client-connection";
import {
	type PeerScope,
	type Principal,
	RemoteError,
	remoteErrorOf,
} from "@deepseek-ai/dsh-typert-protocol";
import { browser } from "./credentials.ts";

const inboxBytes = 256 * 1024;
const maxStreams = 64;

interface Client {
	socket: WebSocket;
	tag: string;
	window: string;
	peer: PeerScope;
	streams: Map<string, ReturnType<typeof openStream>>;
}

function send({ socket }: Client, frame: RemoteStreamServerMessage) {
	if (socket.readyState !== WebSocket.OPEN) throw new Error("Socket closed");
	socket.send(JSON.stringify(frame));
}

function openStream(
	wire: TypertGatewayWireStream,
	client: Client,
	{
		streamId,
		endpoint,
		payload,
	}: Extract<RemoteStreamClientMessage, { type: "open" }>,
) {
	const control = new AbortController();
	const { signal } = control;
	let inbox!: ReadableStreamDefaultController<unknown>;
	let frameBytes = 0;
	let ended = false;
	let released = false;
	const uplink = new ReadableStream<unknown>(
		{
			start(controller) {
				inbox = controller;
			},
			cancel() {
				released = true;
			},
		},
		{ highWaterMark: inboxBytes, size: () => frameBytes },
	);

	function stop(reason?: Error) {
		if (signal.aborted) return;
		control.abort(reason);
		if (!released) inbox.error(signal.reason);
		released = true;
	}

	async function pump() {
		let error: RemoteStreamFailure | undefined;
		try {
			const source = await wire.open(
				endpoint,
				payload,
				uplink,
				client.peer,
				signal,
			);
			for await (const value of source) {
				if (signal.aborted) break;
				send(client, { type: "item", streamId, value });
			}
		} catch (cause) {
			error = wire.failure(cause);
		} finally {
			if (!released && !ended) inbox.close();
			released = true;
		}
		if (signal.aborted) {
			if (!remoteErrorOf(signal.reason)) return;
			error = wire.failure(signal.reason);
		}
		send(
			client,
			error ? { type: "error", streamId, error } : { type: "end", streamId },
		);
	}

	return {
		done: browser.run(client.tag, pump),
		stop,
		end() {
			if (ended || released) return;
			ended = true;
			inbox.close();
		},
		push(value: unknown, size: number) {
			if (released) return;
			if (ended)
				return stop(
					new RemoteError("gateway/protocol", "Uplink item after end", {
						endpoint,
					}),
				);
			if (size > (inbox.desiredSize ?? 0))
				return stop(
					new RemoteError("gateway/uplink-overflow", "Uplink inbox full", {
						endpoint,
					}),
				);
			frameBytes = size;
			inbox.enqueue(value);
		},
	};
}

export function createMux(ctx: Context) {
	const clients = new Map<WebSocket, Client>();
	const windows = new Map<string, Client>();
	const handler = ctx.connection.createSharedFetchHandler(API_PATH);
	const wire = ctx.typertGateway.wireStream;

	async function close(socket: WebSocket) {
		const client = clients.get(socket);
		if (!client) return;
		clients.delete(socket);
		if (windows.get(client.window) === client) windows.delete(client.window);
		const streams = [...client.streams.values()];
		for (const stream of streams) stream.stop();
		await Promise.allSettled([
			client.peer.dispose(),
			...streams.map((stream) => stream.done),
		]);
	}

	return {
		open(socket: WebSocket, principal: Principal, tag: string, window: string) {
			const peer = ctx.connection.createPeer({
				principal,
				interactions: "answer",
			});
			const previous = windows.get(window);
			if (previous) {
				if (previous.socket.readyState === WebSocket.OPEN)
					previous.socket.close(1001, "Peer reconnected");
				ctx.durableObject.waitUntil(close(previous.socket));
			}
			const client: Client = { socket, window, tag, peer, streams: new Map() };
			clients.set(socket, client);
			windows.set(window, client);
		},
		dispatch(socket: WebSocket, text: string, bytes: number) {
			const client = clients.get(socket);
			if (!client || client.peer.signal.aborted) return false;
			let message: RemoteStreamClientMessage;
			try {
				message = parseRemoteStreamClientMessage(text);
			} catch {
				return false;
			}
			const { streams } = client;
			const { type, streamId } = message;
			const stream = streams.get(streamId);
			if (type === "open") {
				if (stream || streams.size >= maxStreams) return false;
				const active = openStream(wire, client, message);
				streams.set(streamId, active);
				void active.done
					.finally(() => streams.delete(streamId))
					.catch(() => {
						if (socket.readyState === WebSocket.OPEN)
							socket.close(1011, "Stream failed");
					});
			} else if (type === "item") stream?.push(message.value, bytes);
			else if (type === "end") stream?.end();
			else if (type === "cancel") stream?.stop();
			return true;
		},
		async fetch(request: Request, principal: Principal, window?: string) {
			const client = window && windows.get(window);
			if (
				client &&
				client.socket.readyState === WebSocket.OPEN &&
				!client.peer.signal.aborted
			)
				return handler.fetch(request, client.peer);
			if (
				new URL(request.url).pathname ===
				`${API_PATH}/${REMOTE_EVENT_RESULT_ENDPOINT}`
			)
				return new Response(null, {
					status: 409,
					headers: { "x-mtm-peer-lost": "1" },
				});
			const peer = ctx.connection.createPeer({
				principal,
				interactions: "none",
			});
			try {
				const response = await handler.fetch(request, peer);
				if (window) response.headers.set("x-mtm-peer-lost", "1");
				return response;
			} finally {
				await peer.dispose();
			}
		},
		close,
	};
}
