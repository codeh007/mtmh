import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access/client";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar-right/client";
import { en, zh } from "./locale.ts";
import { type BrowserFace, BrowserIcon, BrowserPanel } from "./panel.tsx";
import { mountRemote } from "./typert.ts";

const id = "@mtmh/local-browser-use";
const locale = "localBrowserUse";
export const inject = [
	"remote",
	"remoteAccess",
	"slots",
	"locale",
	"sidebarRightTabs",
];

function register(ctx: Context) {
	const t = ctx.locale.bind(locale);
	ctx.effect(() => ctx.locale.register(locale, { en, zh }));
	ctx.remoteAccess.whenAccess("localBrowserUse/watch", function* () {
		yield ctx.sidebarRightTabs.register({
			id,
			kind: "local-browser-use",
			title: () => t("title"),
			guide: [
				{
					id: "open",
					order: 31,
					title: () => t("title"),
					description: () => t("guide"),
					icon: BrowserIcon,
				},
			],
		});
		yield ctx.slots.inject("sidebar.right.pane.tab", () =>
			ctx.slots.register(
				{
					name: "sidebar.right.pane.tab",
					key: id,
					locale,
					inject: (sessionId): BrowserFace => ({
						sessionId,
						watch(update) {
							const stream = ctx.remote.$stream({
								name: "Agent browser",
								open: (signal) =>
									ctx.remote.localBrowserUse.watch(sessionId, signal),
								ended: () => new Error("Browser stream ended"),
								carrierFailed: () => update(null),
							});
							void (async () => {
								for await (const item of stream) {
									if (stream.signal.aborted) break;
									update(item.value);
									item.accept();
								}
							})().catch(() => {
								if (!stream.signal.aborted) update(null);
							});
							return () => stream.dispose();
						},
					}),
				},
				BrowserPanel,
			),
		);
	});
}

export async function apply(ctx: Context) {
	const unmount = await mountRemote(ctx);
	const ui = ctx.inject(["remote:localBrowserUse"], register);
	const dispose = () => ui.dispose().finally(unmount);
	try {
		await ui;
	} catch (error) {
		await dispose();
		throw error;
	}
	return dispose;
}
