import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-settings/client";
import type {} from "@deepseek-ai/dsh-client-ui-slots/client";
import { createElement } from "react";
import { en, zh } from "./locale.js";

const locale = "mtmh-auth";
export const inject = ["slots", "locale"];

function AuthSection({
	close,
	t,
}: {
	close: () => void;
	t: (key: keyof typeof en) => string;
}) {
	return createElement(
		"div",
		{ style: { maxWidth: 560, padding: 24 } },
		createElement("h2", null, t("access")),
		createElement("p", null, t("manage")),
		createElement(
			"button",
			{
				type: "button",
				onClick: () => {
					close();
					window.location.assign("/auth/manage");
				},
			},
			t("open"),
		),
	);
}

export function apply(ctx: Context) {
	ctx.effect(() => ctx.locale.register(locale, { en, zh }));
	ctx.effect(() =>
		ctx.slots.register(
			{
				name: "settings.section",
				id: "mtmh-auth",
				label: () => "Access control",
				order: 70,
				locale,
			},
			AuthSection,
		),
	);
}
