import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import {
	Button,
	IconDownloadOutlineRegular,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-settings/client";
import type {
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import { useState } from "react";
import de from "../locale/de.json" with { type: "json" };
import en from "../locale/en.json" with { type: "json" };
import es from "../locale/es.json" with { type: "json" };
import fr from "../locale/fr.json" with { type: "json" };
import ja from "../locale/ja.json" with { type: "json" };
import pt from "../locale/pt.json" with { type: "json" };
import ru from "../locale/ru.json" with { type: "json" };
import zh from "../locale/zh.json" with { type: "json" };

const locale = "mtmh-profile-export";
const english = en.ui;

declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		[locale]: keyof typeof english;
	}
}

type Copy = PropsLocale<typeof locale>;
type Status = "working" | "success" | "denied" | "failed" | undefined;

async function download(): Promise<number> {
	const response = await fetch("api/customization/export", {
		method: "GET",
		mode: "same-origin",
		cache: "no-store",
		redirect: "error",
		headers: { accept: "application/json" },
	});
	if (!response.ok) return response.status;
	const blob = await response.blob();
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = "mtmharness-customization-v1.json";
	link.hidden = true;
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	return 200;
}

function ExportSettings({ t }: Copy) {
	const [status, setStatus] = useState<Status>();
	async function start() {
		if (status === "working") return;
		setStatus("working");
		try {
			const result = await download();
			setStatus(
				result === 200
					? "success"
					: result === 401 || result === 403
						? "denied"
						: "failed",
			);
		} catch {
			setStatus("failed");
		}
	}
	return (
		<section className="mtmh-profile-export">
			<style>{`
				.mtmh-profile-export { display:grid; gap:12px; padding:8px 0; color:var(--dsw-alias-label-primary); font-size:14px; line-height:1.55 }
				.mtmh-profile-export h2 { margin:0; font-size:18px; font-weight:500; line-height:28px }
				.mtmh-profile-export p { margin:0; color:var(--dsw-alias-label-secondary); font-size:13px }
				.mtmh-profile-export :focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset:2px }
			`}</style>
			<h2>{t("title")}</h2>
			<p>{t("description")}</p>
			<p>{t("privacy")}</p>
			<div>
				<Button
					variant="primary"
					disabled={status === "working"}
					onClick={() => void start()}
					icon={<IconDownloadOutlineRegular />}
				>
					{status === "working" ? t("working") : t("export")}
				</Button>
			</div>
			<p role="status" aria-live="polite">
				{status && status !== "working" ? t(status) : ""}
			</p>
		</section>
	);
}

function ExportIcon({ size }: PropsRuntime<"settings.section.icon">) {
	return <IconDownloadOutlineRegular size={size} />;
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
				order: 96,
				label: () => t("title"),
				locale,
			},
			ExportSettings,
		),
	);
	ctx.slots.inject("settings.section.icon", () =>
		ctx.slots.register(
			{ name: "settings.section.icon", id: locale },
			ExportIcon,
		),
	);
}
