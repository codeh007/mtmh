import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import {
	type AppServicesView,
	appServicesHref,
	appServicesPanel,
	parseAppServices,
} from "../navigation.js";

type Selection = {
	panelInfo: {
		getSnapshot(): { activePanelId: MainPanelId | null };
		subscribe(listener: () => void): () => void;
	};
	selectPanel(id: MainPanelId | null): void;
};

export function createNavigation(layout: Selection) {
	let running = false;
	let search: string | undefined;
	let view: ReturnType<typeof parseAppServices> = null;
	const changes = new EventTarget();
	const getSnapshot = () => {
		if (search !== location.search) {
			search = location.search;
			view = parseAppServices(new URLSearchParams(search));
		}
		return view;
	};
	const active = () =>
		layout.panelInfo.getSnapshot().activePanelId === appServicesPanel;
	const publish = () => changes.dispatchEvent(new Event("change"));
	const restore = () => {
		if (getSnapshot()) layout.selectPanel(appServicesPanel);
		else if (active()) layout.selectPanel(null);
		publish();
	};
	return {
		navigate(next: AppServicesView, replace = false) {
			if (!running || !active()) return;
			const target = appServicesHref(next);
			if (location.pathname + location.search !== target) {
				if (replace) history.replaceState(history.state, "", target);
				else history.pushState(history.state, "", target);
			}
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
			restore();
			running = true;
			let selected = active();
			const unsubscribe = layout.panelInfo.subscribe(() => {
				const next = active();
				if (next === selected) return;
				selected = next;
				if (selected && !getSnapshot())
					history.pushState(history.state, "", appServicesHref());
				else if (!selected && getSnapshot()) {
					queueMicrotask(() => {
						if (running && !active() && getSnapshot()) {
							history.replaceState(history.state, "", "/harness/");
							publish();
						}
					});
				}
				publish();
			});
			window.addEventListener("popstate", restore);
			return () => {
				running = false;
				window.removeEventListener("popstate", restore);
				unsubscribe();
			};
		},
	};
}

export type AppServicesNavigation = ReturnType<typeof createNavigation>;
