import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import {
	Button,
	IconGlobeOutlineRegular,
	Input,
	RiskConfirmation,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-settings/client";
import type {
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import { useEffect, useRef, useState } from "react";
import de from "../locale/de.json" with { type: "json" };
import en from "../locale/en.json" with { type: "json" };
import es from "../locale/es.json" with { type: "json" };
import fr from "../locale/fr.json" with { type: "json" };
import ja from "../locale/ja.json" with { type: "json" };
import pt from "../locale/pt.json" with { type: "json" };
import ru from "../locale/ru.json" with { type: "json" };
import zh from "../locale/zh.json" with { type: "json" };

const namespace = "mtmh-tunnel";
const english = en.ui;
declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		[namespace]: keyof typeof english;
	}
}
type Status = {
	state:
		| "unpaired"
		| "disabled"
		| "revoked"
		| "conflict"
		| "connecting"
		| "online"
		| "retrying"
		| "storage";
	origin: string;
	url?: string;
	ready: boolean;
	enabled: boolean;
};
type Confirmation = "pair" | "enable" | "unpair";
const platform = "https://yuepa8.com/__mtm/tunnel";
async function manage(
	signal: AbortSignal,
	action?: Confirmation | "disable",
	code?: string,
): Promise<Status> {
	const response = await fetch("/api/mtmh/tunnel", {
		method: action ? "POST" : "GET",
		mode: "same-origin",
		cache: "no-store",
		redirect: "error",
		signal,
		headers: { "content-type": "application/json" },
		body: action ? JSON.stringify({ action, confirm: true, code }) : undefined,
	});
	if (!response.ok) throw response.status;
	return response.json();
}
function TunnelSettings({ t }: PropsLocale<typeof namespace>) {
	const input = useRef<HTMLInputElement>(null);
	const [status, setStatus] = useState<Status>();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<"denied" | "failed" | "invalid">();
	const [dialog, setDialog] = useState<Confirmation>();
	const [acknowledged, acknowledge] = useState(false);
	useEffect(() => {
		if (busy) return;
		const controller = new AbortController();
		let timer: number;
		async function load() {
			try {
				const report = await manage(controller.signal);
				if (controller.signal.aborted) return;
				setStatus(report);
				if (report.enabled) timer = window.setTimeout(load, 3000);
			} catch (e) {
				if (!controller.signal.aborted) {
					setStatus(undefined);
					setError(e === 403 || e === 401 ? "denied" : "failed");
				}
			}
		}
		void load();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [busy]);
	function cancel() {
		setDialog(undefined);
		acknowledge(false);
		if (input.current) input.current.value = "";
	}
	async function submit(action: Confirmation | "disable") {
		if (busy) return;
		const code = action === "pair" ? input.current?.value.trim() : undefined;
		cancel();
		setBusy(true);
		setError(undefined);
		try {
			setStatus(await manage(AbortSignal.timeout(20000), action, code));
		} catch (e) {
			setError(
				e === 401 || e === 403
					? "denied"
					: e === 400 || e === 502
						? "invalid"
						: "failed",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<section className="mtmh-tunnel">
			<style>{`
   .mtmh-tunnel { display:grid; gap:14px; padding:8px 0; color:var(--dsw-alias-label-primary); font-size:14px; line-height:1.55; overflow-wrap:anywhere; grid-template-columns:minmax(0,1fr) }
   .mtmh-tunnel h2 { margin:0; font-size:18px; line-height:28px; font-weight:500 }
   .mtmh-tunnel p { margin:0; color:var(--dsw-alias-label-secondary); font-size:13px }
   .mtmh-tunnel a { color:inherit; text-underline-offset:3px }
   .mtmh-tunnel label { display:grid; gap:6px; font-weight:500 }
   .mtmh-tunnel code { font-size:13px; white-space:pre-wrap; user-select:all }
   .mtmh-tunnel div { display:flex; gap:10px; flex-wrap:wrap; align-items:center }
   .mtmh-tunnel :focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset:2px }
  `}</style>
			<h2>{t("title")}</h2>
			{status && (
				<>
					<div>
						<strong role="status">{t(status.state)}</strong>
						<a href={platform} target="_blank" rel="noreferrer">
							{t("manage")} ↗
						</a>
					</div>
					<code>DSH · {status.origin}</code>
					{status.state === "unpaired" && (
						<>
							<p>{t("instructions")}</p>
							<label htmlFor="mtmh-tunnel-code">{t("code")}</label>
							<Input
								ref={input}
								id="mtmh-tunnel-code"
								type="password"
								autoComplete="off"
								spellCheck={false}
								maxLength={128}
								disabled={busy}
							/>
							<div>
								<Button
									variant="primary"
									disabled={busy}
									onClick={() => {
										if (!input.current?.value.trim()) setError("invalid");
										else setDialog("pair");
									}}
								>
									{t("pair")}
								</Button>
							</div>
						</>
					)}
					{status.url && (
						<>
							<code>{status.url}</code>
							{!status.ready && (
								<>
									<p>{t("restart")}</p>
									<code>{`dsh --profile web --no-open --host ${new URL(status.origin).hostname.replace(/[[\]]/g, "")} --port ${new URL(status.origin).port || (status.origin.startsWith("https:") ? 443 : 80)} --public-url ${status.url} --trusted-host ${new URL(status.url).host}`}</code>
								</>
							)}
							<div>
								{status.enabled ? (
									<Button
										variant="primary"
										disabled={busy}
										onClick={() => void submit("disable")}
									>
										{t("disable")}
									</Button>
								) : (
									<Button
										variant="primary"
										disabled={
											busy ||
											!status.ready ||
											status.state === "revoked" ||
											status.state === "storage"
										}
										onClick={() => setDialog("enable")}
									>
										{t("enable")}
									</Button>
								)}
								<Button
									variant="outline"
									disabled={busy}
									onClick={() => setDialog("unpair")}
								>
									{t("unpair")}
								</Button>
							</div>
						</>
					)}
					<p>{t("privacy")}</p>
				</>
			)}
			{error && <p role="alert">{t(error)}</p>}
			{dialog && (
				<RiskConfirmation
					open
					title={t(dialog)}
					description={t(
						dialog === "pair"
							? "confirmPair"
							: dialog === "enable"
								? "privacy"
								: "confirmRemove",
					)}
					acknowledged={acknowledged}
					onAcknowledgedChange={acknowledge}
					acknowledgeLabel={t("acknowledge")}
					cancelLabel={t("cancel")}
					closeLabel={t("cancel")}
					confirmLabel={t(dialog)}
					onCancel={cancel}
					onConfirm={() => void submit(dialog)}
				/>
			)}
		</section>
	);
}
function TunnelIcon({ size }: PropsRuntime<"settings.section.icon">) {
	return <IconGlobeOutlineRegular size={size} />;
}
export const inject = ["slots", "locale"];
export function apply(ctx: Context) {
	ctx.effect(() =>
		ctx.locale.register(namespace, {
			en: english,
			zh: zh.ui,
			de: de.ui,
			es: es.ui,
			fr: fr.ui,
			ja: ja.ui,
			pt: pt.ui,
			ru: ru.ui,
		}),
	);
	const t = ctx.locale.bind(namespace);
	ctx.slots.inject("settings.section", () =>
		ctx.slots.register(
			{
				name: "settings.section",
				id: namespace,
				order: 97,
				label: () => t("title"),
				locale: namespace,
			},
			TunnelSettings,
		),
	);
	ctx.slots.inject("settings.section.icon", () =>
		ctx.slots.register(
			{ name: "settings.section.icon", id: namespace },
			TunnelIcon,
		),
	);
}
