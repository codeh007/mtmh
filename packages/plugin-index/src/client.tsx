import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import {
	Button,
	CodeBlock,
	FailureNotice,
	IconCheckOutlineRegular,
	IconCopyOutlineRegular,
	IconListPenOutlineMedium,
	Modal,
	Tag,
	useClipboardCopy,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-settings/client";
import type {
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import de from "../locale/de.json" with { type: "json" };
import en from "../locale/en.json" with { type: "json" };
import es from "../locale/es.json" with { type: "json" };
import fr from "../locale/fr.json" with { type: "json" };
import ja from "../locale/ja.json" with { type: "json" };
import pt from "../locale/pt.json" with { type: "json" };
import ru from "../locale/ru.json" with { type: "json" };
import zh from "../locale/zh.json" with { type: "json" };
import {
	type Command,
	indexPath,
	managePath,
	maxIndexBytes,
	type State,
} from "./protocol.js";

const locale = "mtmh-plugin-index";
const english = en.ui;
declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		[locale]: keyof typeof english;
	}
}

type Copy = PropsLocale<typeof locale>;
type Problem = { status: number; detail?: string };
type View = {
	saved?: State;
	edits?: string;
	busy?: boolean;
	problem?: Problem;
	conflict?: boolean;
	compare?: boolean;
};

async function request(
	command: Command | undefined,
	signal: AbortSignal,
): Promise<State | Problem> {
	try {
		const response = await fetch(managePath.slice(1), {
			mode: "same-origin",
			cache: "no-store",
			redirect: "error",
			signal,
			method: command ? "POST" : "GET",
			headers: command && { "content-type": "application/json" },
			body: JSON.stringify(command),
		});
		const { status } = response;
		if (!response.ok) {
			const detail =
				status === 422 && (await response.json().catch(() => null))?.error;
			return {
				status,
				detail: typeof detail === "string" ? detail : undefined,
			};
		}
		const state: State = await response.json();
		if (
			!Number.isSafeInteger(state.revision) ||
			typeof state.draft !== "string" ||
			typeof state.locked !== "boolean" ||
			(state.published !== null && !Number.isSafeInteger(state.published))
		)
			return { status: 502 };
		return state;
	} catch {
		return { status: 0 };
	}
}

function receive(view: View, result: State | Problem): View {
	if ("status" in result) {
		if ([401, 403, 404].includes(result.status)) return { problem: result };
		return {
			...view,
			busy: false,
			problem: result,
			conflict: view.conflict || result.status === 409,
		};
	}
	if (view.edits === undefined || view.edits === result.draft)
		return { saved: result };
	return {
		saved: result,
		edits: view.edits,
		compare: view.conflict || view.compare,
	};
}

function message(t: Copy["t"], { status, detail }: Problem) {
	switch (status) {
		case 401:
		case 403:
			return t("denied");
		case 409:
			return t("conflict");
		case 413:
			return t("limit", { size: maxIndexBytes / 1024 });
		case 422:
			return detail ? `${t("invalid")} ${detail}` : t("invalid");
		default:
			return t("failed");
	}
}

const example = JSON.stringify(
	{
		name: "@team/example",
		versions: [
			{
				version: "1.0.0",
				publishTimestamp: 1700000000,
				source: { type: "npm" },
			},
		],
	},
	null,
	2,
);

const style = `
.mtm-index {display:grid;grid-template-columns:minmax(0,1fr);gap:12px;padding:8px 0;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.55;overflow-wrap:anywhere}
.mtm-index h2 {margin:0;font-size:18px;font-weight:500;line-height:28px}
.mtm-index p,.mtm-index small {margin:0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.mtm-index header,.mtm-index footer,.mtm-index-row {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mtm-index header,.mtm-index footer {justify-content:space-between}
.mtm-index footer {margin-top:10px;padding-top:16px;border-top:1px solid var(--dsw-alias-border-l2)}
.mtm-index footer p {flex:1 1 260px}
.mtm-index a,.mtm-index summary {color:var(--dsw-alias-state-business-primary);font-size:13px;cursor:pointer}
.mtm-index a {flex:1 1 230px;text-decoration:underline;text-underline-offset:3px}
.mtm-index label {font-weight:500}
.mtm-index textarea {box-sizing:border-box;width:100%;min-height:130px;height:clamp(166px,28dvh,300px);resize:vertical;padding:12px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l3);color:inherit;background:var(--dsw-alias-markdown-code-block);font:var(--dsw-font-markdown-code-block);tab-size:2}
.mtm-index :is(textarea,summary,a):focus-visible {outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:2px}
.mtm-index details>div {max-height:35dvh;overflow:auto}
.mtm-index-confirm[role=dialog] {width:min(550px,100%);max-height:100%}
.mtm-index-confirm .mtm-index-content {overflow:auto;min-height:0}
`;

function IndexSettings({ t }: Copy) {
	const [view, setView] = useState<View>({});
	const pending = useRef<AbortController | null>(null);
	const send = useCallback(async (command?: Command) => {
		if (pending.current) return;
		const controller = new AbortController();
		pending.current = controller;
		setView((view) => ({ ...view, busy: true }));
		const result = await request(command, controller.signal);
		if (controller.signal.aborted) return;
		pending.current = null;
		setView((view) => receive(view, result));
	}, []);
	useEffect(() => {
		void send();
		return () => {
			pending.current?.abort();
			pending.current = null;
		};
	}, [send]);
	const { saved, problem, busy } = view;
	if (!saved) {
		if (!problem) return <p role="status">{t("loading")}</p>;
		return (
			<FailureNotice
				message={message(t, problem)}
				retryLabel={t("retry")}
				retryBusy={busy}
				onRetry={() => void send()}
			/>
		);
	}
	return (
		<Editor
			t={t}
			view={view}
			saved={saved}
			disabled={busy || view.conflict}
			send={send}
			edit={(edits) => setView({ saved, edits, compare: view.compare })}
		/>
	);
}

type EditorProps = Copy & {
	view: View;
	saved: State;
	disabled?: boolean;
	send: (command?: Command) => Promise<void>;
	edit: (edits?: string) => void;
};

function ShareIndex({ t }: Copy) {
	const url = new URL(indexPath.slice(1), document.baseURI).href;
	const { copied, onCopy } = useClipboardCopy(url);
	return (
		<>
			<a href={url} target="_blank" rel="noreferrer">
				{url}
			</a>
			<Button
				size="sm"
				variant="outline"
				onClick={onCopy}
				icon={copied ? <IconCheckOutlineRegular /> : <IconCopyOutlineRegular />}
				aria-label={t(copied ? "copied" : "copyURL")}
			>
				{t("copyURL")}
			</Button>
		</>
	);
}

function Editor(props: EditorProps) {
	const { saved, view, t, send, disabled } = props;
	const [confirm, setConfirm] = useState<"publish" | "withdraw">();
	const { busy, conflict, problem } = view;
	const { revision, published, locked } = saved;
	return (
		<div className="mtm-index">
			<style>{style}</style>
			<header>
				<h2>{t("title")}</h2>
				<Tag tone={published === null ? "neutral" : "success"}>
					{published === null
						? t("unpublished")
						: t("published", { revision: published })}
				</Tag>
			</header>
			{published !== null && (
				<div className="mtm-index-row">
					<ShareIndex t={t} />
					{!locked && (
						<Button
							size="sm"
							disabled={disabled}
							onClick={() => setConfirm("withdraw")}
						>
							{t("withdraw")}
						</Button>
					)}
				</div>
			)}
			{!locked && (
				<DraftEditor {...props} publish={() => setConfirm("publish")} />
			)}
			{problem && (
				<FailureNotice
					message={message(t, problem)}
					retryLabel={conflict ? t("reload") : undefined}
					retryBusy={busy}
					onRetry={() => void send()}
				/>
			)}
			<footer>
				<p>{t(locked ? "locked" : "lockHint")}</p>
				<Button
					variant="outline"
					disabled={disabled}
					onClick={() =>
						void send({ action: locked ? "unlock" : "lock", revision })
					}
				>
					{t(locked ? "unlock" : "lock")}
				</Button>
			</footer>
			{confirm && (
				<Modal
					open
					title={t(confirm)}
					description={t(
						confirm === "publish" ? "confirmPublish" : "confirmWithdraw",
					)}
					className="mtm-index-confirm"
					contentClassName="mtm-index-content"
					closeLabel={t("close")}
					onClose={() => setConfirm(undefined)}
					footer={
						<div className="mtm-index-row">
							<Button
								data-modal-autofocus=""
								variant="outline"
								onClick={() => setConfirm(undefined)}
							>
								{t("cancel")}
							</Button>
							<Button
								variant="primary"
								onClick={() => {
									setConfirm(undefined);
									void send({ action: confirm, revision });
								}}
							>
								{t(confirm)}
							</Button>
						</div>
					}
				>
					{confirm === "publish" ? (
						<CodeBlock
							lang="json"
							code={saved.draft}
							copyLabel={t("copy")}
							copiedLabel={t("copied")}
						/>
					) : undefined}
				</Modal>
			)}
		</div>
	);
}

function DraftEditor({
	t,
	view,
	saved,
	disabled,
	send,
	edit,
	publish,
}: EditorProps & { publish: () => void }) {
	const id = useId();
	const { edits, compare, busy, problem } = view;
	const { revision, published } = saved;
	const draft =
		edits ??
		(revision
			? saved.draft
			: JSON.stringify(
					{ format: 1, title: t("sample"), plugins: [] },
					null,
					2,
				));
	const dirty = draft !== saved.draft;
	const oversized =
		draft.length > maxIndexBytes ||
		new TextEncoder().encode(draft).byteLength > maxIndexBytes;
	const codeLabels = { copyLabel: t("copy"), copiedLabel: t("copied") };
	return (
		<>
			<p>{t("help")}</p>
			<details>
				<summary>{t("example")}</summary>
				<CodeBlock lang="json" code={example} {...codeLabels} />
			</details>
			{compare && dirty && (
				<details open>
					<summary>{t("compare")}</summary>
					<CodeBlock lang="json" code={saved.draft} {...codeLabels} />
					<Button
						size="sm"
						variant="outline"
						disabled={disabled}
						onClick={() => edit()}
					>
						{t("useSaved")}
					</Button>
				</details>
			)}
			<div className="mtm-index-row">
				<label htmlFor={id}>{t("draft")}</label>
				<small role="status">
					{busy
						? t("submitting")
						: dirty
							? t("unsaved")
							: t("saved", { revision })}
				</small>
			</div>
			<textarea
				id={id}
				spellCheck={false}
				autoCapitalize="off"
				autoComplete="off"
				value={draft}
				readOnly={disabled}
				aria-invalid={oversized || problem?.status === 422}
				onChange={(event) => edit(event.target.value)}
			/>
			{oversized && (
				<FailureNotice message={t("limit", { size: maxIndexBytes / 1024 })} />
			)}
			<div className="mtm-index-row">
				<Button
					variant="outline"
					disabled={disabled || !dirty || oversized}
					onClick={() => void send({ action: "save", revision, draft })}
				>
					{t("saveDraft")}
				</Button>
				<Button
					variant="primary"
					disabled={disabled || dirty || !draft || published === revision}
					onClick={publish}
				>
					{t("publish")}
				</Button>
			</div>
		</>
	);
}

function IndexIcon({ size }: PropsRuntime<"settings.section.icon">) {
	return <IconListPenOutlineMedium size={size} />;
}

export const inject = ["slots", "locale"];

export function apply(ctx: Context) {
	ctx.effect(() =>
		ctx.locale.register(locale, {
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
	const t = ctx.locale.bind(locale);
	ctx.slots.inject("settings.section", () =>
		ctx.slots.register(
			{
				name: "settings.section",
				id: locale,
				order: 95,
				label: () => t("title"),
				locale,
			},
			IndexSettings,
		),
	);
	ctx.slots.inject("settings.section.icon", () =>
		ctx.slots.register(
			{ name: "settings.section.icon", id: locale },
			IndexIcon,
		),
	);
}
