import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access/client";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import { createSnapshotStore } from "@deepseek-ai/dsh-client-store";
import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar/client";
import { en, zh } from "./locale.ts";
import {
	RunnerBadge,
	type RunnerFace,
	RunnerIcon,
	RunnerPanel,
} from "./runner-panel.tsx";
import { mountRemote } from "./typert.ts";
import { defaults, type Snapshot } from "./types.ts";

const panel = "gh-runners" as MainPanelId;
const locale = "ghRunner";
export const inject = ["remote", "remoteAccess", "slots", "locale"];

function register(ctx: Context) {
	ctx.effect(() => ctx.locale.register(locale, { en, zh }));
	ctx.effect(() =>
		ctx.remoteAccess.whenAccess("ghRunners/watch", function* () {
			const store = createSnapshotStore<Snapshot>({
				config: defaults,
				revision: -1,
				slots: [],
				lastSync: null,
			});
			const api = ctx.remote.ghRunners;
			const disconnected = () =>
				store.set({ ...store.getSnapshot(), revision: -1 });
			const stream = ctx.remote.$stream({
				name: "GitHub runners",
				open: (signal) => api.watch(signal),
				ended: () => new Error("Runner stream ended"),
				carrierFailed: disconnected,
			});
			void (async () => {
				for await (const item of stream) {
					store.set(item.value);
					item.accept();
				}
			})().catch(disconnected);
			yield () => stream.dispose();
			const face: RunnerFace = {
				hooks: { pool: store },
				check: (repository) => api.check(repository),
				save: (patch, revision) => api.save(patch, revision),
			};
			const inject = () => face;
			yield ctx.slots.inject("main", () =>
				ctx.slots.register(
					{ name: "main", key: panel, locale, inject },
					RunnerPanel,
				),
			);
			yield ctx.slots.inject("sidebar.panellist", () =>
				ctx.slots.register(
					{
						name: "sidebar.panellist",
						id: panel,
						order: 25,
						label: () => "Runners",
					},
					RunnerIcon,
				),
			);
			yield ctx.slots.inject("sidebar.panellist.trailing", () =>
				ctx.slots.register(
					{ name: "sidebar.panellist.trailing", id: panel, locale, inject },
					RunnerBadge,
				),
			);
			yield ctx.slots.inject("plugins.bundle.config", () =>
				ctx.slots.register(
					{
						name: "plugins.bundle.config",
						key: "@mtmh/gh-runner",
						locale,
						inject,
					},
					RunnerPanel,
				),
			);
		}),
	);
}

export async function apply(ctx: Context) {
	const unmount = await mountRemote(ctx);
	const ui = ctx.inject(["remote:ghRunners"], register);
	return async () => {
		await ui.dispose();
		await unmount();
	};
}
