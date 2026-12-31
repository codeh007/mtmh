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
					const id = (globalThis as { __MTM_LOGIN__?: string }).__MTM_LOGIN__;
					window.location.assign(
						id
							? `/auth/manage?loginId=${encodeURIComponent(id)}`
							: "/auth/manage",
					);
				},
			},
			t("open"),
		),
	);
}

export function apply(ctx: Context) {
	ctx.effect(() => ctx.locale.register(locale, { en, zh }));
	const t = ctx.locale.bind(locale);
	ctx.slots.inject("settings.section", () =>
		ctx.slots.register(
			{
				name: "settings.section",
				id: locale,
				label: () => t("access"),
				order: 70,
				locale,
			},
			AuthSection,
		),
	);
}
