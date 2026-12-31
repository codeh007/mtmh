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
import { type Snapshot, sizes, viewPath } from "./types.ts";

export type DesktopState = Snapshot | "loading" | "offline";
export type DesktopFace = Pick<
	TypertRemoteNamespaceMap["localDesktop"],
	"start" | "stop" | "control"
> & {
	hooks: { desktop: HostObservable<DesktopState> };
	retry(): void;
};
type Copy = PropsLocale<"localDesktop">;
type PanelProps = Copy & InjectFace<DesktopFace & { activeSession: string }>;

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
.mtmh-desktop .desktop-notice strong{font-size:16px;font-weight:500;text-wrap:balance}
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
.mtmh-desktop header{padding:8px 12px;flex:none;font-size:12px;border-bottom:1px solid var(--dsw-alias-border-l3)}
.mtmh-desktop header :is(p,.desktop-actions){width:100%;justify-content:flex-start}
.mtmh-desktop header .desktop-actions>button:last-child{margin-inline-start:auto}
.mtmh-desktop .desktop-foreign{color:var(--dsw-alias-state-warn-primary)}
.mtmh-desktop small{font-size:12px}
.mtmh-desktop iframe{flex:1;min-height:0;width:100%;border:0}
`;

const tones = {
	loading: "ongoing",
	offline: "error",
	unavailable: "warning",
	stopped: "idle",
	starting: "ongoing",
	agent: "done",
	user: "done",
	switching: "ongoing",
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
	activeSession,
	useTabInfo,
	useDesktop,
	retry,
	start,
	stop,
	control,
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
				<Desktop
					t={t}
					desktop={desktop}
					otherSession={Boolean(
						desktop.sessionId && desktop.sessionId !== activeSession,
					)}
					start={start}
					stop={stop}
					control={control}
				/>
			)}
		</section>
	);
}

type Operation = "starting" | "stopping";
type Command = { pending?: Operation; target?: string; error?: string };

type DesktopProps = Copy &
	Pick<DesktopFace, "start" | "stop" | "control"> & {
		desktop: Snapshot;
		otherSession: boolean;
	};

function useDesktopCommand({ desktop, start, stop, t }: DesktopProps) {
	const [command, setCommand] = useState<Command>({});
	async function run(action: Operation, size = desktop.size) {
		const pending = { pending: action };
		setCommand(pending);
		let next: Command = {};
		try {
			const result = await (action === "starting"
				? start(size)
				: stop(desktop.generation));
			if (!result.ok) next = { error: result.error.message };
			else if (action === "starting" && !result.value.connected) {
				next = { target: result.value.generation };
			}
		} catch {
			next = { error: t("requestError") };
		}
		setCommand((current) => (current === pending ? next : current));
	}
	return {
		run,
		state: command.pending ?? desktop.state,
		initialConnect:
			command.target === desktop.generation || desktop.control === "agent",
		error: command.pending ? undefined : command.error || desktop.error,
	};
}

function Desktop(props: DesktopProps) {
	const { desktop, otherSession, control, t } = props;
	const [size, setSize] = useState(desktop.size);
	const [confirm, setConfirm] = useState<string>();
	const { generation } = desktop;
	const { run, state, initialConnect, error } = useDesktopCommand(props);
	const canStop =
		Boolean(generation) && (state === "starting" || state === "ready");
	const stopButton = canStop && (
		<Button size="sm" onClick={() => setConfirm(generation)}>
			{t("stop")}
		</Button>
	);
	const canStart = state === "stopped" || state === "failed";
	return (
		<>
			{state === "ready" ? (
				<Running
					key={generation}
					t={t}
					desktop={desktop}
					otherSession={otherSession}
					control={control}
					initialConnect={!otherSession && initialConnect}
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
									name="resolution"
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
								onClick={() => void run("starting", size)}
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
								setConfirm(undefined);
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

function viewerUrl({ generation, revision }: Snapshot) {
	const url = new URL(viewPath.slice(1), document.baseURI);
	url.search = new URLSearchParams({ generation, revision }).toString();
	return url.href;
}

type Viewer = "connected" | "lost";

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
		if (action !== "connection_state") return;
		if (value === "connected") {
			page.clearTimeout(timeout);
			notify("connected");
		} else if (value === "disconnected" || value === "failed") {
			notify("lost");
		}
	};
	page.addEventListener("message", receive);
	return () => {
		page.clearTimeout(timeout);
		page.removeEventListener("message", receive);
	};
}

type RunningProps = Omit<DesktopProps, "start" | "stop"> & {
	initialConnect: boolean;
	stopButton: ReactNode;
	error?: string;
};

function useViewer({
	t,
	desktop,
	initialConnect,
	control,
	error,
}: RunningProps) {
	const { revision, generation, connected } = desktop;
	const [view, setView] = useState<
		"ready" | "connecting" | { revision: string; state: Viewer }
	>(initialConnect && !connected ? "connecting" : "ready");
	const [transfer, setTransfer] = useState<{
		revision: string;
		error?: string;
	}>();
	const viewer =
		typeof view === "string"
			? view
			: view.revision === revision
				? view.state
				: "connecting";
	const observe = useCallback(
		(frame: HTMLIFrameElement | null) =>
			watchViewer(frame, (state) => setView({ revision, state })),
		[revision],
	);
	async function changeControl() {
		setTransfer({ revision });
		const agent = desktop.control === "agent";
		try {
			const result = await control(
				generation,
				revision,
				agent ? "user" : "agent",
			);
			if (!result.ok) setTransfer({ revision, error: result.error.message });
			else if (agent && viewer === "ready") setView("connecting");
		} catch {
			setTransfer({ revision, error: t("requestError") });
		}
	}
	const current = transfer?.revision === revision ? transfer : undefined;
	return {
		viewer,
		setView,
		observe,
		changeControl,
		failure: current?.error || error,
		switching: desktop.switching || (current && !current.error),
	};
}

function Disconnected({
	t,
	desktop: { connected, control, assigned },
	lost,
	error,
	connect,
	switchButton,
	stopButton,
	children,
}: Pick<RunningProps, "desktop" | "t" | "stopButton" | "error"> & {
	lost: boolean;
	connect(): void;
	switchButton: ReactNode;
	children: ReactNode;
}) {
	const agent = control === "agent";
	const guidance = agent ? "observe" : assigned ? "paused" : "resume";
	return (
		<Notice
			t={t}
			state={connected ? "busy" : lost ? "lost" : control}
			description={t(connected ? "inUse" : lost ? "recover" : guidance)}
			error={error}
		>
			{children}
			<div className="desktop-actions">
				{!connected && (
					<>
						<Button variant="primary" onClick={connect}>
							{t(lost ? "reconnect" : agent ? "watch" : "connect")}
						</Button>
						{switchButton}
					</>
				)}
				{stopButton}
			</div>
		</Notice>
	);
}

function Running(props: RunningProps) {
	const { desktop, t, otherSession, stopButton } = props;
	const { revision, assigned } = desktop;
	const agent = desktop.control === "agent";
	const { viewer, setView, observe, changeControl, failure, switching } =
		useViewer(props);
	if (switching) {
		return <Notice t={t} state="switching" />;
	}
	const switchButton = (agent || assigned) && (
		<Button size="sm" variant="outline" onClick={() => void changeControl()}>
			{t(agent ? "takeOver" : "handBack")}
		</Button>
	);
	const warning = otherSession && (
		<p className="desktop-foreign">{t("otherSession")}</p>
	);
	const size = <small>{desktop.size.replace("x", " × ")}</small>;
	if (viewer === "ready" || viewer === "lost") {
		return (
			<Disconnected
				t={t}
				desktop={desktop}
				lost={viewer === "lost"}
				connect={() => setView("connecting")}
				switchButton={switchButton}
				stopButton={stopButton}
				error={failure}
			>
				{warning}
				{size}
			</Disconnected>
		);
	}
	return (
		<>
			<header>
				<div role="status">
					<StateDot state={viewer === "connected" ? "done" : "ongoing"} />
					{t(viewer === "connecting" ? "connecting" : desktop.control)}
				</div>
				{size}
				{warning}
				{failure && <p role="alert">{failure}</p>}
				<div className="desktop-actions">
					{switchButton}
					<Button variant="outline" size="sm" onClick={() => setView("ready")}>
						{t("disconnect")}
					</Button>
					{stopButton}
				</div>
			</header>
			<iframe
				key={revision}
				ref={observe}
				title={t("title")}
				sandbox="allow-scripts allow-same-origin"
				src={viewerUrl(desktop)}
				referrerPolicy="no-referrer"
				onError={() => setView({ revision, state: "lost" })}
			/>
		</>
	);
}
