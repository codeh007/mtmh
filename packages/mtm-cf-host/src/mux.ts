import { Buffer } from "node:buffer";
import type { Context } from "@deepseek-ai/cordis";
import type { TypertGatewayWireStream } from "@deepseek-ai/dsh-api-gateway";
import {
	parseRemoteStreamClientMessage,
	REMOTE_EVENT_RESULT_ENDPOINT,
	REMOTE_STREAM_MUX_PATH,
	type RemoteEventInvocationFrame,
	type RemoteStreamClientMessage,
	type RemoteStreamFailure,
	type RemoteStreamServerMessage,
} from "@deepseek-ai/dsh-api-gateway/stream-protocol";
import type RemoteAccess from "@deepseek-ai/dsh-api-remote-access";
import {
	API_PATH,
	type ConnectionFetchHandler,
} from "@deepseek-ai/dsh-client-connection";
import { SessionId } from "@deepseek-ai/dsh-session";
import {
	type PeerScope,
	type Principal,
	RemoteError,
	remoteErrorOf,
} from "@deepseek-ai/dsh-typert-protocol";

export const binaryUploadPath = `${API_PATH}/session/uploadFileBinary`;
const inboxBytes = 256 * 1024;
const maxStreams = 64;
const windowIdPattern =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function windowId(request: Request): string | undefined {
	const { pathname, searchParams } = new URL(request.url);
	if (pathname !== REMOTE_STREAM_MUX_PATH) return;
	const id = searchParams.get("windowId");
	return id && windowIdPattern.test(id) ? id : undefined;
}

export function canAnswerQuestion(
	access: RemoteAccess,
	{ principal, signal }: Pick<PeerScope, "principal" | "signal">,
	frame?: RemoteEventInvocationFrame,
) {
	return (
		!signal.aborted &&
		frame?.event === "user-questions/request" &&
		access.decide({
			principal,
			action: `event:${frame.event}`,
			resources: [{ kind: "session", id: SessionId(frame.agentId) }],
		}).kind === "allow"
	);
}

interface Client {
	id: string;
	windowId: string;
	peer: PeerScope;
	streams: Map<string, ReturnType<typeof openStream>>;
	send(frame: RemoteStreamServerMessage): Promise<void>;
}

function openStream(
	wire: TypertGatewayWireStream,
	{ peer, send }: Client,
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
		control.abort(reason);
		released = true;
		inbox.error(signal.reason);
	}

	async function pump() {
		let error: RemoteStreamFailure | undefined;
		try {
			const source = await wire.open(endpoint, payload, uplink, peer, signal);
			for await (const value of source) {
				if (signal.aborted) break;
				await send({ type: "item", streamId, value });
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
		await send(
			error ? { type: "error", streamId, error } : { type: "end", streamId },
		);
	}

	return {
		done: pump(),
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

export function createMux(
	ctx: Context,
	principal: Principal,
	sockets: { send(id: string, text: string): Promise<void> } | undefined,
) {
	const connections = new Map<string, Client>();
	const windows = new Map<string, Client>();
	const wire = ctx.typertGateway.wireStream;

	async function close(id: string) {
		const client = connections.get(id);
		if (!client) return;
		connections.delete(id);
		if (windows.get(client.windowId) === client)
			windows.delete(client.windowId);
		const streams = [...client.streams.values()];
		for (const stream of streams) stream.stop();
		await Promise.allSettled([
			client.peer.dispose(),
			...streams.map((stream) => stream.done),
		]);
	}

	return {
		async open(id: string, windowId: string) {
			if (!sockets) throw new Error("Socket relay unavailable");
			const previous = windows.get(windowId);
			const peer = ctx.connection.createPeer({
				principal,
				interactions: "answer",
			});
			let writes = Promise.resolve();
			const client: Client = {
				id,
				windowId,
				peer,
				streams: new Map(),
				send(frame) {
					const text = JSON.stringify(frame);
					writes = writes.then(() => sockets.send(id, text));
					return writes;
				},
			};
			windows.set(windowId, client);
			connections.set(id, client);
			if (previous) await close(previous.id);
		},
		dispatch(id: string, text: string) {
			const client = connections.get(id);
			if (!client || client.peer.signal.aborted) return false;
			const { streams } = client;
			let message: RemoteStreamClientMessage;
			try {
				message = parseRemoteStreamClientMessage(text);
			} catch {
				return false;
			}
			const { type, streamId } = message;
			const stream = streams.get(streamId);
			if (type === "open") {
				if (stream || streams.size >= maxStreams) return false;
				const active = openStream(wire, client, message);
				streams.set(streamId, active);
				void active.done
					.finally(() => streams.delete(streamId))
					.catch(() => close(id));
			} else if (type === "item")
				stream?.push(message.value, Buffer.byteLength(text));
			else if (type === "end") stream?.end();
			else if (type === "cancel") stream?.stop();
			return true;
		},
		async fetch(request: Request, pathname: string) {
			const channel = /^\/[A-Za-z0-9._~-]+(?=\/)/.exec(pathname)?.[0];
			if (!channel) return new Response(null, { status: 404 });
			const channels: {
				createSharedFetchHandler(channel: string): ConnectionFetchHandler;
			} = ctx.connection;
			const handler = channels.createSharedFetchHandler(channel);
			const id = request.headers.get("x-mtm-window");
			const client = id && windows.get(id);
			if (client) return handler.fetch(request, client.peer);
			if (pathname === `${API_PATH}/${REMOTE_EVENT_RESULT_ENDPOINT}`)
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
				if (id) response.headers.set("x-mtm-peer-lost", "1");
				return response;
			} finally {
				await peer.dispose();
			}
		},
		close,
		async reconcile(ids: readonly string[]) {
			const retained = new Set(ids);
			await Promise.all(
				[...connections.keys()].filter((id) => !retained.has(id)).map(close),
			);
			return [...connections.keys()];
		},
	};
}
