import {
	Button,
	RiskConfirmation,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {
	HostObservable,
	InjectFace,
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import type { TypertRemoteNamespaceMap } from "@deepseek-ai/dsh-typert-protocol";
import { useState } from "react";
import { Settings } from "./settings.tsx";
import { counts, type Snapshot } from "./types.ts";

export type RunnerFace = Pick<
	TypertRemoteNamespaceMap["ghRunners"],
	"check" | "save"
> & { hooks: { pool: HostObservable<Snapshot> } };
export type RunnerProps = InjectFace<RunnerFace> & PropsLocale<"ghRunner">;

export function RunnerIcon({ size }: PropsRuntime<"sidebar.panellist">) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<rect x="3" y="4" width="18" height="13" rx="3" />
			<path d="M9 21h6m-3-4v4M9.5 8l3 2.5-3 2.5m4 0h2" />
		</svg>
	);
}

export function RunnerBadge({
	usePool,
	wide,
	t,
}: RunnerProps & PropsRuntime<"sidebar.panellist.trailing">) {
	const state = usePool((s) => s);
	const { busy, online, draining } = counts(state);
	const error = state.error || state.revision < 0;
	if (!state.config.enabled && !draining && !error) return null;
	return (
		<span
			title={state.error || `${t("busy")} / ${t("online")}`}
			style={{
				fontSize: 11,
				color: error ? "#db7741" : undefined,
				fontVariantNumeric: "tabular-nums",
			}}
		>
			{error ? "!" : wide ? `${busy}/${online}` : "•"}
		</span>
	);
}

const styles = `
.ghr-panel{--muted:var(--dsw-alias-label-secondary);--line:color-mix(in srgb,currentColor 13%,transparent);box-sizing:border-box;height:100%;overflow:auto;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;container-type:inline-size}
.ghr-panel *{box-sizing:border-box}.ghr-body{max-width:900px;margin:auto;padding:clamp(18px,5cqw,52px);overflow-wrap:anywhere}
.ghr-panel :is(h1,h2,p){margin:0}.ghr-panel h1{font-size:25px;font-weight:600;letter-spacing:-.02em}.ghr-panel h2{font-size:15px;font-weight:600}.ghr-panel p,.ghr-panel small,.ghr-panel time{font-size:12px;color:var(--muted)}
.ghr-head,.ghr-actions,.ghr-row,.ghr-repository,.ghr-pair{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.ghr-head,.ghr-row{justify-content:space-between}.ghr-head strong{font-weight:500}.ghr-state{font-size:12px;font-weight:500;color:var(--muted)}.ghr-state.on{color:#188663}
.ghr-panel .ghr-error{color:#db7741;margin:12px 0}.ghr-stats{display:grid;grid-template-columns:repeat(5,1fr);border-block:1px solid var(--line);padding:16px 0;margin:22px 0;gap:12px}.ghr-stats b{display:block;font-size:21px;font-variant-numeric:tabular-nums;font-weight:550}
.ghr-row{padding:13px 0;border-bottom:1px solid var(--line)}.ghr-row small{display:block}.ghr-row a{color:inherit}.ghr-panel .ghr-note{margin:12px 0 6px}.ghr-panel .ghr-hint{padding:14px 0;color:inherit}
.ghr-settings{margin-top:26px;padding-top:20px;border-top:1px solid var(--line)}.ghr-settings fieldset{padding:0;margin:14px 0 20px;border:none;min-width:0;display:grid;gap:14px}.ghr-settings label{display:grid;gap:6px;flex:1 1 180px;min-width:0;font-weight:500}.ghr-settings fieldset p{margin-top:-8px}.ghr-pair,.ghr-repository{align-items:flex-end;gap:14px}
.ghr-settings input,.ghr-settings select{width:100%;height:34px;min-width:0;font:inherit;font-weight:400;color:inherit;border:1px solid var(--line);border-radius:8px;background:transparent;padding:4px 10px}.ghr-settings :is(input,select):disabled{opacity:.6}.ghr-settings option{color:CanvasText;background:Canvas}.ghr-settings [role=status]{margin-top:10px;color:inherit}.ghr-settings code{font-size:11px}
@container(max-width:460px){.ghr-stats{grid-template-columns:repeat(3,1fr)}.ghr-panel .ghr-head{align-items:flex-start;flex-direction:column}}
`;

export function RunnerPanel(props: RunnerProps) {
	const { t, usePool, save } = props;
	const state = usePool((s) => s);
	const { config, revision, error } = state;
	const [confirm, setConfirm] = useState<number>();
	const [trusted, setTrusted] = useState(false);
	const [pending, setPending] = useState(false);
	const [failure, setFailure] = useState("");
	async function toggle() {
		setPending(true);
		setFailure("");
		setConfirm(undefined);
		try {
			const result = await save({ enabled: !config.enabled }, revision);
			if (!result.ok) setFailure(result.error.message);
		} catch {
			setFailure(t("connection"));
		} finally {
			setPending(false);
		}
	}
	return (
		<div className="ghr-panel">
			<style>{styles}</style>
			<div className="ghr-body">
				<header className="ghr-head">
					<div>
						<h1>Runners</h1>
						<strong>{config.repository || "GitHub Actions"}</strong>
					</div>
					<div className="ghr-actions">
						<span className={`ghr-state${config.enabled ? " on" : ""}`}>
							●{" "}
							{revision < 0
								? t("waiting")
								: config.enabled
									? t("enabled")
									: t("paused")}
						</span>
						<Button
							size="sm"
							variant={config.enabled ? "outline" : "primary"}
							disabled={pending || revision < 0 || !config.repository}
							onClick={() => {
								if (config.enabled) void toggle();
								else {
									setConfirm(revision);
									setTrusted(false);
								}
							}}
						>
							{t(config.enabled ? "stop" : "start")}
						</Button>
					</div>
				</header>
				{(failure || error) && (
					<p className="ghr-error" role="alert">
						{failure || error}
					</p>
				)}
				<PoolStatus state={state} t={t} />
				<Settings {...props} state={state} />
				<RiskConfirmation
					open={confirm === revision}
					title={`${t("start")} · ${config.repository} × ${config.concurrency}`}
					description={t("risk")}
					acknowledgeLabel={t("trust")}
					cancelLabel={t("cancel")}
					closeLabel={t("close")}
					confirmLabel={t("start")}
					acknowledged={trusted}
					onAcknowledgedChange={setTrusted}
					onCancel={() => setConfirm(undefined)}
					onConfirm={() => {
						if (trusted && confirm === revision) void toggle();
					}}
				/>
			</div>
		</div>
	);
}

function PoolStatus({ state, t }: { state: Snapshot; t: RunnerProps["t"] }) {
	const { config, slots, lastSync } = state;
	if (!config.repository) return <p className="ghr-hint">{t("intro")}</p>;
	const metrics = {
		target: config.enabled ? config.concurrency : 0,
		...counts(state),
	};
	return (
		<>
			<div className="ghr-stats">
				{(["target", "online", "busy", "draining", "unknown"] as const).map(
					(key) => (
						<div key={key}>
							<small>{t(key)}</small>
							<b>{metrics[key]}</b>
						</div>
					),
				)}
			</div>
			<div className="ghr-head">
				<h2>{t("slots")}</h2>
				<time>
					{lastSync
						? `${t("sync")} · ${new Date(lastSync).toLocaleString()}`
						: t("waiting")}
				</time>
			</div>
			{slots.length ? (
				slots.map((slot) => (
					<div className="ghr-row" key={slot.name}>
						<div>
							Runner {slot.index + 1}
							<small>{slot.name}</small>
						</div>
						<div className="ghr-actions">
							<span>
								{t(slot.status)}
								{slot.draining ? ` · ${t("draining")}` : ""}
							</span>
							{slot.jobUrl && (
								<a href={slot.jobUrl} target="_blank" rel="noreferrer">
									{t("job")} ↗
								</a>
							)}
						</div>
					</div>
				))
			) : (
				<p className="ghr-note">{t("noSlots")}</p>
			)}
			<p className="ghr-note">{t("drain")}</p>
		</>
	);
}
