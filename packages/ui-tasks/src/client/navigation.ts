import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import {
	parseResources,
	type TasksView,
	tasksHref,
	tasksPanel,
} from "../navigation.js";

export const panelId = tasksPanel as MainPanelId;
type Selection = {
	panelInfo: {
		getSnapshot(): { activePanelId: MainPanelId | null };
		subscribe(listener: () => void): () => void;
	};
	selectPanel(id: MainPanelId | null): void;
};

export function createNavigation(layout: Selection) {
	const pathname = location.pathname;
	const href = (view: TasksView = {}) =>
		`${pathname}${tasksHref(view).slice("/harness/".length)}`;
	let search: string | undefined;
	let view: ReturnType<typeof parseResources> = null;
	const changes = new EventTarget();
	const getSnapshot = () => {
		if (search !== location.search) {
			search = location.search;
			view = parseResources(new URLSearchParams(search));
		}
		return view;
	};
	const active = () => layout.panelInfo.getSnapshot().activePanelId === panelId;
	const publish = () => changes.dispatchEvent(new Event("change"));
	const restore = () => {
		if (getSnapshot()) layout.selectPanel(panelId);
		else if (active()) layout.selectPanel(null);
		publish();
	};
	return {
		href,
		navigate(view: TasksView) {
			const next = href(view);
			if (location.pathname + location.search !== next)
				history.pushState(history.state, "", next);
			publish();
		},
		close: () => layout.selectPanel(null),
		view: {
			getSnapshot,
			subscribe(listener: () => void) {
				changes.addEventListener("change", listener);
				return () => changes.removeEventListener("change", listener);
			},
		},
		start() {
			let stopped = false;
			restore();
			let selected = active();
			const unsubscribe = layout.panelInfo.subscribe(() => {
				const next = active();
				if (next === selected) return;
				selected = next;
				if (selected && !getSnapshot())
					history.pushState(history.state, "", href());
				else if (!selected && getSnapshot()) {
					queueMicrotask(() => {
						if (!stopped && !active() && getSnapshot()) {
							history.replaceState(history.state, "", pathname);
							publish();
						}
					});
				}
				publish();
			});
			window.addEventListener("popstate", restore);
			return () => {
				stopped = true;
				window.removeEventListener("popstate", restore);
				unsubscribe();
			};
		},
	};
}

export type TaskNavigation = ReturnType<typeof createNavigation>;
