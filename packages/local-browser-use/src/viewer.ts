import type { WebUpgradeRoute } from "@deepseek-ai/dsh-host-webserver";
import type { Page } from "playwright-core";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import type { BrowserSession } from "./session.ts";
import { type State, socketPath } from "./types.ts";

const epoch = z.int().nonnegative();
const target = { epoch, tabId: z.uuid() };
const point = {
	...target,
	x: z.number().min(0).lt(1280),
	y: z.number().min(0).lt(800),
};
const message = z.discriminatedUnion("type", [
	z.strictObject({ type: z.literal("ack") }),
	z.strictObject({ type: z.literal("view"), tabId: z.uuid().nullable() }),
	z.strictObject({ type: z.enum(["take", "release", "stop"]), epoch }),
	z.strictObject({
		type: z.enum(["down", "up", "move"]),
		...point,
		button: z.enum(["left", "right", "middle"]).optional(),
	}),
	z.strictObject({
		type: z.literal("wheel"),
		...point,
		deltaX: z.number(),
		deltaY: z.number(),
	}),
	z.strictObject({
		type: z.enum(["keydown", "keyup"]),
		...target,
		key: z.string().max(64),
	}),
	z.strictObject({
		type: z.literal("text"),
		...target,
		text: z.string().max(16000),
	}),
]);

type Sink = { send: (data: Buffer) => void; fail: () => void };
const casts = new WeakMap<
	Page,
	{ sinks: Set<Sink>; tail: Promise<void>; last?: Buffer }
>();
function subscribe(page: Page, sink: Sink) {
	const cast = casts.get(page) ?? {
		sinks: new Set<Sink>(),
		tail: Promise.resolve(),
		last: undefined,
	};
	casts.set(page, cast);
	if (!cast.sinks.size) {
		cast.tail = cast.tail
			.then(async () => {
				await page.screencast.start({
					size: { width: 1280, height: 800 },
					quality: 75,
					onFrame: ({ data }) => {
						cast.last = data;
						for (const client of cast.sinks) client.send(data);
					},
				});
			})
			.catch(() => {
				for (const client of cast.sinks) client.fail();
			});
	}
	cast.sinks.add(sink);
	if (cast.last) sink.send(cast.last);
	return () => {
		cast.sinks.delete(sink);
		if (!cast.sinks.size) {
			cast.last = undefined;
			cast.tail = cast.tail.then(() => page.screencast.stop()).catch(() => {});
		}
	};
}
function connect(ws: WebSocket, session: BrowserSession, signal: AbortSignal) {
	const owner = Symbol();
	const { control, generation } = session;
	let view: string | null = null,
		pin: string | null = null;
	let unsubscribe: (() => void) | undefined;
	let busy = false,
		latest: Buffer | undefined;
	const terminate = () => ws.terminate();
	const keys = new Map<string, Page>();
	const buttons = new Map<"left" | "middle" | "right", Page>();
	async function resetInput() {
		const pending = [
			...Array.from(keys, ([key, page]) => page.keyboard.up(key)),
			...Array.from(buttons, ([button, page]) => page.mouse.up({ button })),
		];
		keys.clear();
		buttons.clear();
		await Promise.allSettled(pending);
	}
	function flush() {
		if (control.owner === owner && control.mode === "human")
			void control.input(owner, control.epoch, resetInput).catch(() => {});
	}

	const sink = {
		send(data: Buffer) {
			if (ws.readyState !== WebSocket.OPEN) return;
			if (busy) {
				latest = data;
				return;
			}
			busy = true;
			ws.send(data);
		},
		fail: terminate,
	};
	function refresh() {
		if (ws.readyState !== WebSocket.OPEN || session.generation !== generation)
			return;
		const id = pin ?? session.active;
		const next = id && session.pages.has(id) ? id : null;
		const state: State = {
			generation,
			active: session.active,
			tabs: session.describe(),
			mode: control.mode,
			epoch: control.epoch,
			mine: control.owner === owner,
			view: next,
			pin,
		};
		ws.send(JSON.stringify(state));
		if (next === view) return;
		flush();
		unsubscribe?.();
		latest = undefined;
		view = next;
		const page = next && session.pages.get(next);
		unsubscribe = page ? subscribe(page, sink) : undefined;
	}
	async function receive(data: z.infer<typeof message>) {
		if (data.type === "ack") {
			busy = false;
			if (latest) {
				const frame = latest;
				latest = undefined;
				sink.send(frame);
			}
			return;
		}
		if (data.type === "view") {
			pin = data.tabId;
			refresh();
			return;
		}
		if (data.epoch !== control.epoch || session.generation !== generation)
			return;
		if (data.type === "take") return control.take(owner);
		if (data.type === "release") {
			flush();
			return control.release(owner);
		}
		if (data.type === "stop") {
			if (!control.owner || control.owner === owner) await session.close();
			return;
		}
		if (!("tabId" in data) || data.tabId !== view || control.owner !== owner)
			return;
		return control.input(owner, data.epoch, async () => {
			const page = session.pages.get(data.tabId);
			if (!page || data.tabId !== view) return;
			if (data.type === "text") return page.keyboard.insertText(data.text);
			if (data.type === "keydown") {
				keys.set(data.key, page);
				return page.keyboard.down(data.key);
			}
			if (data.type === "keyup") {
				keys.delete(data.key);
				return page.keyboard.up(data.key);
			}
			if (!("x" in data)) return;
			await page.mouse.move(data.x, data.y);
			if (data.type === "wheel")
				return page.mouse.wheel(data.deltaX, data.deltaY);
			if (data.type === "down") {
				buttons.set(data.button ?? "left", page);
				return page.mouse.down({ button: data.button });
			}
			if (data.type === "up") {
				buttons.delete(data.button ?? "left");
				return page.mouse.up({ button: data.button });
			}
		});
	}
	ws.on("message", (bytes, binary) => {
		if (binary) return terminate();
		try {
			const data = message.parse(JSON.parse(bytes.toString()));
			void receive(data).catch(refresh);
		} catch {
			terminate();
		}
	});
	ws.once("error", terminate);
	ws.once("close", () => {
		signal.removeEventListener("abort", terminate);
		session.off("change", refresh);
		session.off("end", terminate);
		unsubscribe?.();
		control.drop(owner, resetInput);
	});
	signal.addEventListener("abort", terminate, { once: true });
	session.once("end", terminate);
	session.on("change", refresh);
	refresh();
}
export function viewer(running: Map<string, BrowserSession>): WebUpgradeRoute {
	const server = new WebSocketServer({
		noServer: true,
		maxPayload: 65536,
		clientTracking: false,
	});
	return {
		path: socketPath,
		handler(req, socket, head, peer) {
			const generation = new URL(
				req.url ?? "/",
				"http://localhost",
			).searchParams.get("generation");
			const session = generation && running.get(generation);
			const origin = req.headers.origin;
			const host = req.headers.host;
			let sameOrigin = false;
			try {
				const parsed = origin && host ? new URL(origin) : undefined;
				sameOrigin =
					parsed !== undefined &&
					["http:", "https:"].includes(parsed.protocol) &&
					parsed.host === host;
			} catch {
				sameOrigin = false;
			}
			if (
				!session ||
				peer?.principal.kind !== "owner" ||
				peer.signal.aborted ||
				!sameOrigin
			) {
				socket.destroy();
				return;
			}
			server.handleUpgrade(req, socket, head, (ws) =>
				connect(ws, session, peer.signal),
			);
		},
	};
}
