import type {
	ILayout,
	MainPanelId,
} from "@deepseek-ai/dsh-client-ui-layout/client";
import {
	type ConnectionsLocation,
	connectionsHref,
	connectionsPanel,
	parseConnections,
} from "../navigation.js";

export const panelId = connectionsPanel as MainPanelId;

export function createNavigation(layout: ILayout) {
	const { pathname } = location;
	const href = (view: ConnectionsLocation = {}) =>
		`${pathname}${connectionsHref(view).slice("/harness/".length)}`;
	let search: string | undefined;
	let view: ReturnType<typeof parseConnections> = null;
	const changes = new EventTarget();
	const active = () => layout.panelInfo.getSnapshot().activePanelId === panelId;
	const publish = () => changes.dispatchEvent(new Event("change"));
	const getSnapshot = () => {
		if (search !== location.search) {
			search = location.search;
			view = parseConnections(new URLSearchParams(search));
		}
		return view;
	};
	const restore = () => {
		if (getSnapshot()) layout.selectPanel(panelId);
		else if (active()) layout.selectPanel(null);
		publish();
	};
	return {
		href,
		navigate(to: ConnectionsLocation = {}, replace = false) {
			const next = href(to);
			if (`${location.pathname}${location.search}` === next) return;
			if (replace) history.replaceState(history.state, "", next);
			else history.pushState(history.state, "", next);
			window.dispatchEvent(
				new PopStateEvent("popstate", { state: history.state }),
			);
		},
		close: () => layout.selectPanel(null),
		getSnapshot,
		subscribe(listener: () => void) {
			changes.addEventListener("change", listener);
			return () => changes.removeEventListener("change", listener);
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
						if (stopped || active() || !getSnapshot()) return;
						history.replaceState(history.state, "", pathname);
						publish();
					});
				}
				publish();
			});
			window.addEventListener("popstate", restore);
			return () => {
				stopped = true;
				unsubscribe();
				window.removeEventListener("popstate", restore);
			};
		},
	};
}

export type Navigation = ReturnType<typeof createNavigation>;
