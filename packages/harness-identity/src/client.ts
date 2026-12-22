import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-settings/client";
import { createElement as h } from "react";

export const inject = ["slots"];

export function apply(ctx: Context) {
	const name = "settings.section";
	ctx.slots.inject(name, () =>
		ctx.slots.register(
			{ name, id: "mtm-access", label: "Account & access" },
			() => h("a", { href: "/access" }, "Account & access"),
		),
	);
}
