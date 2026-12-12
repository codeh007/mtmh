import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar/client";
import type {
	PropsHooks,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import { QueryClient } from "@tanstack/react-query";
import "../session.js";
import { tasksLabel } from "../navigation.js";
import { createRequests } from "./api.js";
import { Details } from "./detail.js";
import { Tasks } from "./list.js";
import { messages, ns } from "./locale.js";
import {
	createNavigation,
	panelId,
	type TaskNavigation,
} from "./navigation.js";
import css from "./panel.css";
import type { PanelProps } from "./shared.js";

export const inject = ["slots", "locale", "layout", "gomtmSession"];

function Panel({
	useTaskView,
	useLanguage,
	close,
	...props
}: Omit<PanelProps, "language"> &
	PropsHooks<{
		taskView: TaskNavigation["view"];
		language: {
			getSnapshot(): string;
			subscribe(listener: () => void): () => void;
		};
	}> & { close: () => void }) {
	const view = useTaskView(
		(view: ReturnType<TaskNavigation["view"]["getSnapshot"]>) => view,
	);
	const language = useLanguage((language: string) => language);
	return (
		<div className="mtm-tasks">
			<style>{css}</style>
			<div className="mtm-tasks-shell">
				<header className="mtm-tasks-toolbar mtm-tasks-header">
					<h1>{props.t("tasks")}</h1>
					<button type="button" onClick={close}>
						{props.t("back")}
					</button>
				</header>
				{view?.task ? (
					<Details
						key={view.task}
						id={view.task}
						filters={filtersFor(view)}
						language={language}
						{...props}
					/>
				) : (
					<Tasks
						filters={filtersFor(view ?? {})}
						language={language}
						{...props}
					/>
				)}
			</div>
		</div>
	);
}

function filtersFor({
	operation,
	state,
	origin,
	cursor,
}: Pick<
	NonNullable<ReturnType<TaskNavigation["view"]["getSnapshot"]>>,
	"operation" | "state" | "origin" | "cursor"
>) {
	return { operation, state, origin, cursor };
}

function PanelIcon({ size }: PropsRuntime<"sidebar.panellist">) {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 24 24"
			width={size}
			height={size}
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<rect x="4" y="3" width="16" height="18" rx="3" />
			<path d="m8 8 1 1 2-2m2 2h3m-8 5 1 1 2-2m2 2h3" />
		</svg>
	);
}

export function* apply(
	ctx: Context,
	config?: { sidebar?: boolean | { get(): boolean | undefined } },
) {
	const session = ctx.gomtmSession;
	if (session.signal.aborted) return;
	yield ctx.locale.register(ns, messages);
	yield ctx.slots.inject("main", function* () {
		const lifetime = new AbortController();
		const queries = new QueryClient({
			defaultOptions: {
				queries: { retry: false, refetchOnWindowFocus: false },
			},
		});
		const requests = createRequests(session, lifetime.signal);
		const navigation = createNavigation(ctx.layout);
		const language = {
			getSnapshot: () => ctx.locale.getSnapshot().active,
			subscribe: (listener: () => void) => ctx.locale.subscribe(listener),
		};
		yield ctx.slots.register(
			{
				name: "main",
				key: panelId,
				locale: ns,
				inject: () => ({
					requests,
					queries,
					close: navigation.close,
					href: navigation.href,
					navigate: navigation.navigate,
					hooks: { taskView: navigation.view, language },
				}),
			},
			Panel,
		);
		const stop = navigation.start();
		const cleanup = () => {
			lifetime.abort();
			stop();
			void queries.cancelQueries();
			queries.clear();
		};
		session.signal.addEventListener("abort", cleanup, { once: true });
		yield () => {
			session.signal.removeEventListener("abort", cleanup);
			if (!lifetime.signal.aborted) cleanup();
		};
		const sidebar = config?.sidebar;
		if (typeof sidebar === "boolean" ? sidebar : sidebar?.get() === true) {
			yield ctx.slots.inject("sidebar.panellist", () =>
				ctx.slots.register(
					{
						name: "sidebar.panellist",
						id: panelId,
						label: () => ctx.locale.resolveText(tasksLabel),
					},
					PanelIcon,
				),
			);
		}
	});
}
