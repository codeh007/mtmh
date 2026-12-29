import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-resources/client";
import { History, history, labels, locale } from "./history.tsx";

export const inject = ["slots", "uiConversation", "locale", "resources"];

export function apply(ctx: Context) {
	ctx.effect(() => ctx.locale.register(locale, labels));
	ctx.effect(() =>
		ctx.resources.register({
			protocol: locale,
			async *open(address, { signal }) {
				const { search } = new URL(address);
				const response = await fetch(`api/session/file${search}`, {
					method: "HEAD",
					mode: "same-origin",
					cache: "no-store",
					signal,
				}).catch(() => undefined);
				if (signal.aborted) return;
				if (!response?.ok) {
					const restore = response?.status === 404 || response?.status === 409;
					yield { ok: true, value: restore ? "restore" : "unavailable" };
					return;
				}
				const type = response.headers.get("content-type")?.split("/")[0];
				yield {
					ok: true,
					value: type === "audio" || type === "video" ? type : "file",
				};
			},
		}),
	);
	ctx.uiConversation.events.register(history);
	ctx.slots.inject("conversation.chat.node", () =>
		ctx.slots.register(
			{ name: "conversation.chat.node", key: locale, locale },
			History,
		),
	);
}
