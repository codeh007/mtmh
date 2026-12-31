import {
	Button,
	type IconProps,
	Modal,
	StateDot,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import { type RefObject, useEffect, useRef, useState } from "react";
import { type State, socketPath } from "./types.ts";

export type BrowserFace = {
	sessionId: string;
	watch(update: (generation: string | null) => void): () => void;
};
type Copy = PropsLocale<"localBrowserUse">;

export function BrowserIcon({ size = 16, className }: IconProps) {
	return (
		<svg
			aria-hidden="true"
			className={className}
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.6"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<rect x="2.5" y="3.5" width="19" height="17" rx="3" />
			<path d="M3 8.5h18M6 6h.1M9 6h.1M10 11.5l6.5 2.8-3 .9-1 3z" />
		</svg>
	);
}

const styles = `
.mtmh-browser{display:flex;flex:1;flex-direction:column;min-height:0;min-width:0;height:100%;overflow:auto;color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.5;overflow-wrap:anywhere}
.mtmh-browser .mb-notice{display:grid;justify-items:center;gap:12px;width:min(100%,320px);margin:auto;text-align:center;padding:24px 16px;box-sizing:border-box}
.mtmh-browser .mb-notice>svg{color:var(--dsw-alias-state-business-primary)}
.mtmh-browser strong{font-size:16px;font-weight:500}
.mtmh-browser :is(header,.mb-tabs,[role=status]){display:flex;align-items:center;gap:8px;min-width:0}
.mtmh-browser header{flex-wrap:wrap;padding:8px 12px}
.mtmh-browser [role=status]{margin-inline-end:auto}
.mtmh-browser .mb-tabs{padding:0 12px 8px}
.mtmh-browser select{flex:1;min-width:0;width:100%;padding:4px 8px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;cursor:pointer;text-overflow:ellipsis}
.mtmh-browser :focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:2px}
.mtmh-browser :is(p,small){margin:0;color:var(--dsw-alias-label-secondary)}
.mtmh-browser small{font-size:12px;user-select:text;padding:0 12px 8px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;flex:none}
.mtmh-browser footer{padding:8px 12px;font-size:12px}
.mtmh-browser [role=alert]{color:var(--dsw-alias-state-error-primary);user-select:text;padding:4px 12px}
.mtmh-browser .mb-screen{display:grid;place-items:center;flex:1;min-height:100px;container-type:size;background:var(--dsw-alias-bg-layer-1);border-block:1px solid var(--dsw-alias-border-l3);overflow:hidden}
.mtmh-browser .mb-frame{position:relative;width:min(100cqw,160cqh);aspect-ratio:8 / 5;grid-area:1/1}
.mtmh-browser canvas{display:block;width:100%;height:100%}
.mtmh-browser .mb-screen p{grid-area:1/1;text-align:center}
.mtmh-browser textarea{position:absolute;inset:0;box-sizing:border-box;width:100%;height:100%;padding:0;border:none;resize:none;opacity:0;cursor:default;touch-action:none;user-select:none;overflow:hidden;font-size:16px}
.mtmh-browser .mb-frame:focus-within{outline:2px solid var(--dsw-focus-ring-color);outline-offset:-2px}
`;

export function BrowserPanel({
	t,
	useTabInfo,
	sessionId,
	watch,
}: Copy & BrowserFace & PropsRuntime<"sidebar.right.pane.tab">) {
	const { tab } = useTabInfo();
	const [attempt, retry] = useState(0);
	if (!tab.visible) return null;
	return (
		<section className="mtmh-browser" aria-label={t("title")}>
			<style>{styles}</style>
			<Session
				key={`${sessionId}:${attempt}`}
				watch={watch}
				t={t}
				retry={() => retry((n) => n + 1)}
			/>
		</section>
	);
}

function Session({
	watch,
	t,
	retry,
}: Copy & Pick<BrowserFace, "watch"> & { retry(): void }) {
	const [generation, setGeneration] = useState<string | null>();
	useEffect(() => watch(setGeneration), [watch]);
	if (generation)
		return (
			<Browser
				key={generation}
				generation={generation}
				t={t}
				offline={setGeneration}
			/>
		);
	return (
		<div className="mb-notice">
			<BrowserIcon size={42} />
			<strong role="status">
				{t(
					generation === null
						? "offline"
						: generation === ""
							? "idle"
							: "loading",
				)}
			</strong>
			{generation === "" && <p>{t("intro")}</p>}
			{generation === null && (
				<Button variant="outline" onClick={retry}>
					{t("retry")}
				</Button>
			)}
		</div>
	);
}

function useViewer(generation: string, offline: (value: null) => void) {
	const [state, update] = useState<State>();
	const [ready, setReady] = useState(false);
	const canvas = useRef<HTMLCanvasElement>(null);
	const socket = useRef<WebSocket>(null);
	useEffect(() => {
		const url = new URL(socketPath.slice(1), document.baseURI);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		url.searchParams.set("generation", generation);
		const ws = new WebSocket(url);
		socket.current = ws;
		let current: State | undefined;
		let revision = 0;
		let rendered = false;
		async function paint(frame: Blob) {
			const target = revision;
			const image = await createImageBitmap(frame);
			try {
				if (target === revision && current?.view && socket.current === ws) {
					canvas.current?.getContext("2d")?.drawImage(image, 0, 0, 1280, 800);
					if (!rendered) setReady(true);
					rendered = true;
				}
			} finally {
				image.close();
				if (ws.readyState === WebSocket.OPEN)
					ws.send(JSON.stringify({ type: "ack" }));
			}
		}
		ws.onmessage = (event) => {
			if (typeof event.data === "string") {
				const next: State = JSON.parse(event.data);
				if (next.generation !== generation) return ws.close();
				if (current?.view !== next.view) {
					revision++;
					rendered = false;
					setReady(false);
					canvas.current?.getContext("2d")?.clearRect(0, 0, 1280, 800);
				}
				current = next;
				update(next);
			} else {
				void paint(event.data).catch(() => ws.close());
			}
		};
		ws.onclose = () => offline(null);
		return () => {
			ws.onclose = ws.onmessage = null;
			socket.current = null;
			ws.close();
		};
	}, [generation, offline]);
	return { state, ready, canvas, socket };
}

function Browser({
	generation,
	t,
	offline,
}: Copy & { generation: string; offline(value: null): void }) {
	const { state, ready, canvas, socket } = useViewer(generation, offline);
	const tab = state?.tabs.find((page) => page.id === state.view);
	const mine = state?.mine && state.mode === "human";
	return (
		<>
			{state && <Toolbar t={t} state={state} mine={mine} socket={socket} />}
			<div className="mb-screen">
				{!ready && (
					<p>
						{t(
							!state
								? "loading"
								: tab
									? "frame"
									: state.pin
										? "closed"
										: "empty",
						)}
					</p>
				)}
				<div className="mb-frame">
					<canvas
						ref={canvas}
						width={1280}
						height={800}
						aria-label={tab?.title || t("title")}
					/>
					{mine && tab && ready && (
						<Controls
							key={`${tab.id}:${state.epoch}`}
							label={t("input")}
							tabId={tab.id}
							epoch={state.epoch}
							socket={socket}
						/>
					)}
				</div>
			</div>
			{(mine || state?.mode === "paused") && (
				<footer>
					<p>{t(mine ? "help" : "pausedHelp")}</p>
				</footer>
			)}
		</>
	);
}

function Toolbar({
	t,
	state,
	mine,
	socket,
}: Copy & {
	state: State;
	mine?: boolean;
	socket: RefObject<WebSocket | null>;
}) {
	const [confirm, setConfirm] = useState<number>();
	const canTake = state.mode === "agent" || state.mode === "paused";
	const action = mine ? "release" : "take";
	function send(message: object) {
		if (socket.current?.readyState === WebSocket.OPEN)
			socket.current.send(JSON.stringify(message));
	}
	return (
		<>
			<header>
				<div role="status">
					<StateDot
						state={
							mine ? "done" : state.mode === "agent" ? "ongoing" : "warning"
						}
					/>
					{t(mine ? "mine" : state.mode)}
				</div>
				{(mine || canTake) && (
					<Button
						variant={mine ? "outline" : "primary"}
						size="sm"
						onClick={() => send({ type: action, epoch: state.epoch })}
					>
						{t(action)}
					</Button>
				)}
				<Button
					size="sm"
					disabled={!mine && !canTake}
					onClick={() => setConfirm(state.epoch)}
				>
					{t("stop")}
				</Button>
			</header>
			<Tabs
				t={t}
				state={state}
				pin={(tabId) => send({ type: "view", tabId })}
			/>
			{state.error && <p role="alert">{state.error}</p>}
			<Modal
				open={confirm === state.epoch}
				onClose={() => setConfirm(undefined)}
				tone="warning"
				title={t("stopTitle")}
				description={t("stopWarning")}
				closeLabel={t("close")}
				footer={
					<>
						<Button
							data-modal-autofocus
							variant="outline"
							onClick={() => setConfirm(undefined)}
						>
							{t("cancel")}
						</Button>
						<Button
							variant="primary"
							onClick={() => {
								setConfirm(undefined);
								send({ type: "stop", epoch: confirm });
							}}
						>
							{t("stopConfirm")}
						</Button>
					</>
				}
			/>
		</>
	);
}

function Tabs({
	t,
	state,
	pin,
}: Copy & { state: State; pin(id: string | null): void }) {
	const index = state.tabs.findIndex((page) => page.id === state.view);
	const tab = state.tabs[index];
	return (
		<>
			<div className="mb-tabs">
				<select
					aria-label={t("view")}
					value={state.pin ?? ""}
					onChange={(event) => pin(event.currentTarget.value || null)}
				>
					<option value="">
						{t("follow")}
						{!state.pin && tab
							? ` · ${index + 1} · ${tab.title || tab.url}`
							: ""}
					</option>
					{state.pin && !tab && (
						<option value={state.pin} disabled>
							{t("closed")}
						</option>
					)}
					<optgroup label={t("pin")}>
						{state.tabs.map((page, index) => (
							<option key={page.id} value={page.id}>
								{index + 1} · {page.title || page.url}
							</option>
						))}
					</optgroup>
				</select>
				{state.pin && (
					<Button size="sm" variant="outline" onClick={() => pin(null)}>
						{t("follow")}
					</Button>
				)}
			</div>
			{tab && (
				<small title={tab.url} dir="ltr">
					{tab.url}
				</small>
			)}
		</>
	);
}

function Controls({
	label,
	tabId,
	epoch,
	socket,
}: {
	label: string;
	tabId: string;
	epoch: number;
	socket: RefObject<WebSocket | null>;
}) {
	const input = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		const element = input.current;
		const ws = socket.current;
		if (!element || !ws) return;
		const handlers = new AbortController();
		const { signal } = handlers;
		const keys = new Map<string, string>();
		let pressed: { button: string; x: number; y: number } | undefined;
		function send(type: string, data: object) {
			if (ws?.readyState === WebSocket.OPEN)
				ws.send(JSON.stringify({ type, tabId, epoch, ...data }));
		}
		function reset() {
			for (const key of keys.values()) send("keyup", { key });
			keys.clear();
			if (pressed) send("up", pressed);
			pressed = undefined;
		}
		const position = (event: MouseEvent) => {
			const box = element.getBoundingClientRect();
			return {
				x: Math.max(
					0,
					Math.min(
						1279,
						Math.floor(((event.clientX - box.left) * 1280) / box.width),
					),
				),
				y: Math.max(
					0,
					Math.min(
						799,
						Math.floor(((event.clientY - box.top) * 800) / box.height),
					),
				),
			};
		};
		element.addEventListener(
			"pointerdown",
			(event) => {
				const button = ["left", "middle", "right"][event.button];
				if (!event.isPrimary || !button || pressed) return;
				event.preventDefault();
				element.focus({ preventScroll: true });
				element.setPointerCapture(event.pointerId);
				pressed = { button, ...position(event) };
				send("down", pressed);
			},
			{ signal },
		);
		element.addEventListener(
			"pointermove",
			(event) => {
				if (!event.isPrimary) return;
				const point = position(event);
				if (pressed) Object.assign(pressed, point);
				send("move", point);
			},
			{ signal },
		);
		element.addEventListener(
			"pointerup",
			(event) => {
				if (!event.isPrimary || !pressed) return;
				send("up", { button: pressed.button, ...position(event) });
				pressed = undefined;
			},
			{ signal },
		);
		element.addEventListener("pointercancel", reset, { signal });
		element.addEventListener("contextmenu", (event) => event.preventDefault(), {
			signal,
		});
		element.addEventListener(
			"wheel",
			(event) => {
				event.preventDefault();
				const unit =
					event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1;
				send("wheel", {
					...position(event),
					deltaX: event.deltaX * unit,
					deltaY: event.deltaY * unit,
				});
			},
			{ signal, passive: false },
		);
		element.addEventListener(
			"keydown",
			(event) => {
				event.stopPropagation();
				if (
					event.isComposing ||
					event.keyCode === 229 ||
					["Dead", "Process", "Unidentified"].includes(event.key)
				)
					return;
				if (event.key === "Escape" && event.shiftKey) {
					event.preventDefault();
					element.blur();
					return;
				}
				if (
					event.key.length === 1 &&
					!event.ctrlKey &&
					!event.metaKey &&
					!event.altKey
				)
					return;
				if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v")
					return;
				event.preventDefault();
				keys.set(event.code, event.key);
				send("keydown", { key: event.key });
			},
			{ signal },
		);
		element.addEventListener(
			"keyup",
			(event) => {
				event.stopPropagation();
				const key = keys.get(event.code);
				if (!key) return;
				keys.delete(event.code);
				send("keyup", { key });
			},
			{ signal },
		);
		const commit = () => {
			if (element.value) send("text", { text: element.value });
			element.value = "";
		};
		element.addEventListener(
			"input",
			(event) => {
				if (!(event as InputEvent).isComposing) commit();
			},
			{ signal },
		);
		element.addEventListener("compositionend", commit, { signal });
		element.addEventListener("blur", reset, { signal });
		element.ownerDocument.defaultView?.addEventListener("blur", reset, {
			signal,
		});
		return () => {
			handlers.abort();
			reset();
		};
	}, [tabId, epoch, socket]);
	return (
		<textarea
			ref={input}
			aria-label={label}
			autoComplete="off"
			autoCapitalize="none"
			spellCheck={false}
		/>
	);
}
