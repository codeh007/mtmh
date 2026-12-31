import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access/client";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import { createSnapshotStore } from "@deepseek-ai/dsh-client-store";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar-right/client";
import { en, zh } from "./locale.ts";
import {
	type DesktopFace,
	DesktopIcon,
	DesktopPanel,
	type DesktopState,
} from "./panel.tsx";
import { mountRemote } from "./typert.ts";

const id = "@mtmh/local-desktop";
const locale = "localDesktop";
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
	ctx.effect(() =>
		ctx.remoteAccess.whenAccess("localDesktop/watch", function* () {
			const api = ctx.remote.localDesktop;
			const store = createSnapshotStore<DesktopState>("loading");
			const offline = () => store.set("offline");
			function watch() {
				const stream = ctx.remote.$stream({
					name: "Linux desktop",
					open: (signal) => api.watch(signal),
					ended: () => new Error("Desktop stream ended"),
					carrierFailed: offline,
				});
				void (async () => {
					for await (const item of stream) {
						store.set(item.value);
						item.accept();
					}
				})().catch(offline);
				return stream;
			}
			let stream = watch();
			yield () => stream.dispose();
			const face: DesktopFace = {
				hooks: { desktop: store },
				start: (size) => api.start(size),
				stop: (generation) => api.stop(generation),
				control: (generation, revision, control) =>
					api.control(generation, revision, control),
				retry() {
					store.set("loading");
					if (stream.signal.aborted) stream = watch();
					else stream.restart();
				},
			};
			yield ctx.sidebarRightTabs.register({
				id,
				kind: "local-desktop",
				title: () => t("tab"),
				guide: [
					{
						id: "open",
						order: 30,
						title: () => t("title"),
						description: () => t("guide"),
						icon: DesktopIcon,
					},
				],
			});
			yield ctx.slots.inject("sidebar.right.pane.tab", () =>
				ctx.slots.register(
					{
						name: "sidebar.right.pane.tab",
						key: id,
						locale,
						inject: (activeSession) => ({ ...face, activeSession }),
					},
					DesktopPanel,
				),
			);
		}),
	);
}

export async function apply(ctx: Context) {
	const unmount = await mountRemote(ctx);
	const ui = ctx.inject(["remote:localDesktop"], register);
	return async () => {
		await ui.dispose();
		await unmount();
	};
}
