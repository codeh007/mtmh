import type { PropsLocale } from "@deepseek-ai/dsh-client-ui-slots/client";
import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { TasksView } from "../navigation.js";
import type { TaskRequests } from "./api.js";
import { label, type ns } from "./locale.js";
import type { TaskNavigation } from "./navigation.js";

export type PanelProps = PropsLocale<typeof ns> & {
	requests: TaskRequests;
	queries: QueryClient;
	href: TaskNavigation["href"];
	navigate: TaskNavigation["navigate"];
	language: string;
};

export function PanelLink({
	view,
	href,
	navigate,
	children,
	className,
}: Pick<PanelProps, "href" | "navigate"> & {
	view: TasksView;
	children: ReactNode;
	className?: string;
}) {
	return (
		<a
			className={className}
			href={href(view)}
			onClick={(event) => {
				if (
					event.defaultPrevented ||
					event.button !== 0 ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey ||
					event.shiftKey
				)
					return;
				event.preventDefault();
				navigate(view);
			}}
		>
			{children}
		</a>
	);
}

export function Refresh({
	t,
	busy,
	refresh,
}: Pick<PanelProps, "t"> & { busy: boolean; refresh: () => void }) {
	return (
		<button type="button" disabled={busy} onClick={refresh}>
			{t(busy ? "refreshing" : "refresh")}
		</button>
	);
}

export function Failure({
	t,
	message,
	retry,
}: Pick<PanelProps, "t"> & { message: string; retry?: () => void }) {
	return (
		<div className="mtm-tasks-notice" role="alert">
			<span>{message}</span>
			{retry && (
				<button type="button" onClick={retry}>
					{t("retry")}
				</button>
			)}
		</div>
	);
}

export function Timestamp({
	language,
	value,
}: {
	language: string;
	value: number;
}) {
	const date = new Date(value);
	return (
		<time dateTime={date.toISOString()}>
			{new Intl.DateTimeFormat(language, {
				dateStyle: "medium",
				timeStyle: "short",
			}).format(date)}
		</time>
	);
}

export function Badge({
	t,
	group,
	value,
}: Pick<PanelProps, "t"> & { group: string; value: string }) {
	return (
		<span
			className="mtm-tasks-badge"
			data-tone={group === "value" ? value : undefined}
		>
			{label(t, group, value)}
		</span>
	);
}
