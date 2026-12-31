import {
	Button,
	IconPlayOutlineRegular,
	type IconProps,
	Modal,
	StateDot,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {
	HostObservable,
	InjectFace,
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import type { TypertRemoteNamespaceMap } from "@deepseek-ai/dsh-typert-protocol";
import { type ReactNode, useCallback, useState } from "react";
import { type Snapshot, sizes, socketPath, viewPath } from "./types.ts";

export type DesktopState = Snapshot | "loading" | "offline";
export type DesktopFace = Pick<
	TypertRemoteNamespaceMap["localDesktop"],
	"start" | "stop"
> & {
	hooks: { desktop: HostObservable<DesktopState> };
	retry(): void;
};
type Copy = PropsLocale<"localDesktop">;
type PanelProps = Copy & InjectFace<DesktopFace>;

export function DesktopIcon({ size = 16, className }: IconProps) {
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
			<rect x="2.5" y="3.5" width="19" height="13.5" rx="2.5" />
			<path d="M12 17v3.5m-4 0h8M6 13l4-4 3 3 2-2 3 3" />
		</svg>
	);
}

const styles = `
.mtmh-desktop{display:flex;flex-direction:column;height:100%;min-height:0;flex:1;overflow:auto;color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.55;overflow-wrap:anywhere}
.mtmh-desktop .desktop-notice{display:grid;justify-items:center;gap:12px;width:min(100%,340px);margin:auto;box-sizing:border-box;padding:24px 18px;text-align:center}
.mtmh-desktop .desktop-notice>svg{color:var(--dsw-alias-state-business-primary)}
.mtmh-desktop .desktop-notice strong{font-size:16px;font-weight:500}
.mtmh-desktop :is(p,small){margin:0;color:var(--dsw-alias-label-secondary)}
.mtmh-desktop [role=alert]{color:var(--dsw-alias-state-error-primary);user-select:text}
.mtmh-desktop :is(label,header,[role=status],.desktop-actions){display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mtmh-desktop :is(label,header){justify-content:space-between}
.mtmh-desktop label{width:100%;margin-top:6px}
.mtmh-desktop select{height:34px;min-width:0;max-width:100%;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);padding:0 10px;color:inherit;background:var(--dsw-alias-bg-layer-1);font:inherit;cursor:pointer}
.mtmh-desktop :focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:2px}
.mtmh-desktop :is(select,small){font-variant-numeric:tabular-nums}
.mtmh-desktop :is([role=status],.desktop-actions){justify-content:center}
.mtmh-desktop .desktop-notice .desktop-actions{margin-top:6px}
.mtmh-desktop label+button{width:100%}
.mtmh-desktop header{padding:6px 12px;flex:none;font-size:12px}
.mtmh-desktop small{font-size:12px}
.mtmh-desktop iframe{flex:1;min-height:0;width:100%;border:0}
`;

const tones = {
	loading: "ongoing",
	offline: "error",
	unavailable: "warning",
	stopped: "idle",
	starting: "ongoing",
	ready: "done",
	stopping: "ongoing",
	failed: "error",
	busy: "warning",
	lost: "error",
} as const;

function Notice({
	t,
	state,
	description,
	error,
	children,
}: Copy & {
	state: keyof typeof tones;
	description?: string;
	error?: string;
	children?: ReactNode;
}) {
	return (
		<div className="desktop-notice">
			<DesktopIcon size={44} />
			<div role="status">
				<StateDot state={tones[state]} />
				<strong>{t(state)}</strong>
			</div>
			{description && <p>{description}</p>}
			{error && <p role="alert">{error}</p>}
			{children}
		</div>
	);
}

export function DesktopPanel({
	t,
	useTabInfo,
	useDesktop,
	retry,
	start,
	stop,
}: PanelProps & PropsRuntime<"sidebar.right.pane.tab">) {
	const { tab } = useTabInfo();
	const desktop = useDesktop((value) => value);
	if (!tab.visible) return null;
	return (
		<section className="mtmh-desktop" aria-label={t("title")}>
			<style>{styles}</style>
			{typeof desktop === "string" ? (
				<Notice t={t} state={desktop}>
					{desktop === "offline" && (
						<Button variant="outline" onClick={retry}>
							{t("retry")}
						</Button>
					)}
				</Notice>
			) : (
				<Desktop t={t} desktop={desktop} start={start} stop={stop} />
			)}
		</section>
	);
}

type Operation = "starting" | "stopping";
type Command = { pending?: Operation; target?: string; error?: string };

function Desktop({
	t,
	desktop,
	start,
	stop,
}: Copy & Pick<DesktopFace, "start" | "stop"> & { desktop: Snapshot }) {
	const [size, setSize] = useState(desktop.size);
	const [command, setCommand] = useState<Command>({});
	const [confirm, setConfirm] = useState<string>();
	const { generation } = desktop;
	async function run(action: Operation) {
		const pending = { pending: action };
		setCommand(pending);
		setConfirm(undefined);
		let next: Command = {};
		try {
			const result = await (action === "starting"
				? start(size)
				: stop(generation));
			if (!result.ok) next = { error: result.error.message };
			else if (action === "starting" && !result.value.connected) {
				next = { target: result.value.generation };
			}
		} catch {
			next = { error: t("requestError") };
		}
		setCommand((current) => (current === pending ? next : current));
	}
	const state = command.pending ?? desktop.state;
	const canStop =
		Boolean(generation) &&
		command.pending !== "stopping" &&
		(desktop.state === "starting" || desktop.state === "ready");
	const stopButton = canStop && (
		<Button size="sm" onClick={() => setConfirm(generation)}>
			{t("stop")}
		</Button>
	);
	const canStart = state === "stopped" || state === "failed";
	const error = command.pending ? undefined : command.error || desktop.error;
	return (
		<>
			{state === "ready" ? (
				<Running
					key={generation}
					t={t}
					desktop={desktop}
					initialConnect={command.target === generation}
					stopButton={stopButton}
					error={error}
				/>
			) : (
				<Notice
					t={t}
					state={state}
					description={
						canStart
							? t("intro")
							: state === "unavailable"
								? t("setup")
								: undefined
					}
					error={error}
				>
					{canStart && (
						<>
							<label>
								{t("resolution")}
								<select
									value={size}
									onChange={(event) => setSize(event.currentTarget.value)}
								>
									{sizes.map((value) => (
										<option key={value} value={value}>
											{value.replace("x", " × ")}
										</option>
									))}
								</select>
							</label>
							<Button
								variant="primary"
								icon={<IconPlayOutlineRegular />}
								onClick={() => void run("starting")}
							>
								{t("start")}
							</Button>
						</>
					)}
					{stopButton}
				</Notice>
			)}
			<Modal
				open={canStop && confirm === generation}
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
								if (canStop && confirm === generation) void run("stopping");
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

function viewerUrl(generation: string) {
	const url = new URL(
		`${viewPath.slice(1)}/${encodeURIComponent(generation)}/index.html`,
		document.baseURI,
	);
	const socket = new URL(socketPath.slice(1), document.baseURI);
	socket.searchParams.set("generation", generation);
	url.hash = new URLSearchParams({
		path: socket.pathname.slice(1) + socket.search,
		resize: "scale",
		reconnect: "false",
		enable_webrtc: "false",
		clipboard_up: "false",
		clipboard_down: "false",
		clipboard_seamless: "false",
	}).toString();
	return url.href;
}

type Viewer = "ready" | "connecting" | "connected" | "lost";
const guidance = { ready: "resume", busy: "inUse", lost: "recover" } as const;

function watchViewer(
	frame: HTMLIFrameElement | null,
	notify: (state: Viewer) => void,
) {
	const page = frame?.ownerDocument.defaultView;
	if (!frame || !page) return;
	const timeout = page.setTimeout(() => notify("lost"), 20_000);
	const receive = (event: MessageEvent) => {
		if (
			event.origin !== page.location.origin ||
			!event.source ||
			event.source !== frame.contentWindow
		)
			return;
		const { action, value } = event.data ?? {};
		if (action === "idle_session_timeout" || action === "disconnectrx") {
			notify("lost");
		} else if (action === "connection_state") {
			if (value === "connected") {
				page.clearTimeout(timeout);
				notify("connected");
			} else if (["disconnected", "reconnecting", "failed"].includes(value)) {
				notify("lost");
			}
		}
	};
	page.addEventListener("message", receive);
	return () => {
		page.clearTimeout(timeout);
		page.removeEventListener("message", receive);
	};
}

function Running({
	t,
	desktop,
	initialConnect,
	stopButton,
	error,
}: Copy & {
	desktop: Snapshot;
	initialConnect: boolean;
	stopButton: ReactNode;
	error?: string;
}) {
	const [viewer, setViewer] = useState<Viewer>(
		initialConnect && !desktop.connected ? "connecting" : "ready",
	);
	const observe = useCallback(
		(frame: HTMLIFrameElement | null) => watchViewer(frame, setViewer),
		[],
	);
	const size = <small>{desktop.size.replace("x", " × ")}</small>;
	if (viewer === "ready" || viewer === "lost") {
		const state = desktop.connected ? "busy" : viewer;
		return (
			<Notice
				t={t}
				state={state}
				description={t(guidance[state])}
				error={error}
			>
				{size}
				<div className="desktop-actions">
					<Button
						variant="primary"
						disabled={desktop.connected}
						onClick={() => setViewer("connecting")}
					>
						{t(viewer === "lost" ? "reconnect" : "connect")}
					</Button>
					{stopButton}
				</div>
			</Notice>
		);
	}
	return (
		<>
			<header>
				<div role="status">
					<StateDot state={viewer === "connected" ? "done" : "ongoing"} />
					{t(viewer)}
					{size}
				</div>
				<div className="desktop-actions">
					<Button
						variant="outline"
						size="sm"
						onClick={() => setViewer("ready")}
					>
						{t("disconnect")}
					</Button>
					{stopButton}
				</div>
			</header>
			<iframe
				ref={observe}
				title={t("title")}
				sandbox="allow-scripts allow-same-origin"
				src={viewerUrl(desktop.generation)}
				referrerPolicy="no-referrer"
				onError={() => setViewer("lost")}
			/>
		</>
	);
}
