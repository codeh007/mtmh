import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-session-controller/client";
import type {} from "@deepseek-ai/dsh-api-workspace-controller/client";
import { brandString } from "@deepseek-ai/dsh-brand";
import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-workspace/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	harnessHome,
	parseHarnessSession,
	sessionUnavailablePanel,
} from "../navigation.js";

export function restoreSessionLink(ctx: Context): void {
	const search = location.search;
	const session = parseHarnessSession(new URLSearchParams(search));
	if (!session || location.pathname !== harnessHome) return;
	const id = brandString<SessionId>(session);
	const errorPanel = brandString<MainPanelId>(sessionUnavailablePanel);
	ctx.slots.inject("main", () =>
		ctx.slots.register(
			{ name: "main", key: errorPanel, locale: "gomtm.account" },
			({ t }) => (
				<main className="p-4">
					<p role="alert">{t("sessionUnavailable")}</p>
					<a className="underline" href={harnessHome}>
						{t("backToChat")}
					</a>
				</main>
			),
		),
	);
	ctx.inject(["uiWorkspace", "sessions", "workspaces"], (scope) => {
		const sessions = scope.sessions.list;
		const workspaces = scope.workspaces.list;
		let handled = false;
		const restore = () => {
			if (handled || location.search !== search) return;
			const list = sessions.getSnapshot();
			const workspace = workspaces.getSnapshot();
			if (list.phase !== "ready" || workspace.phase !== "ready") return;
			handled = true;
			if (!list.ids.includes(id) || workspace.archivedSessionIds.includes(id)) {
				scope.layout.selectPanel(errorPanel);
				return;
			}
			scope.layout.beginNavigation();
			scope.uiWorkspace.openSession(id);
			const destination = new URL(location.href);
			destination.searchParams.delete("session");
			history.replaceState(history.state, "", destination);
		};
		const scheduleRestore = () => {
			if (!handled) queueMicrotask(restore);
		};
		scope.effect(() => sessions.subscribe(scheduleRestore));
		scope.effect(() => workspaces.subscribe(scheduleRestore));
		scheduleRestore();
	});
}
