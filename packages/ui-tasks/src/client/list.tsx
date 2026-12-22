import { useInfiniteQuery } from "@tanstack/react-query";
import { isDenied } from "mtmh-worker-client";
import { taskFilters } from "../navigation.js";
import type { TaskFilters } from "./api.js";
import { label } from "./locale.js";
import {
	Badge,
	Failure,
	PanelLink,
	type PanelProps,
	Refresh,
	Timestamp,
} from "./shared.js";

const filterKeys = ["operation", "state", "origin"] as const;

export function Tasks({
	filters,
	requests,
	queries,
	t,
	href,
	navigate,
	language,
}: PanelProps & { filters: TaskFilters }) {
	const tasks = useInfiniteQuery(
		{
			queryKey: ["tasks", filters],
			initialPageParam: filters.cursor,
			queryFn: ({ pageParam, signal }) =>
				requests.list(filters, pageParam, signal),
			getNextPageParam: (page) => page.next ?? undefined,
		},
		queries,
	);
	const rows = tasks.data?.pages.flatMap((page) => page.tasks);
	const refresh = () => void tasks.refetch();
	const more = () => void tasks.fetchNextPage();
	return (
		<>
			<div className="mtm-tasks-toolbar">
				<div className="mtm-tasks-filters">
					{filterKeys.map((filter) => (
						<label key={filter}>
							{t(filter)}
							<select
								value={filters[filter] ?? ""}
								onChange={(event) => {
									const value = taskFilters[filter].options.find(
										(option) => option === event.currentTarget.value,
									);
									navigate({ ...filters, [filter]: value, cursor: undefined });
								}}
							>
								<option value="">{t("all")}</option>
								{taskFilters[filter].options.map((option) => (
									<option value={option} key={option}>
										{label(t, "value", option)}
									</option>
								))}
							</select>
						</label>
					))}
				</div>
				<Refresh t={t} busy={tasks.isFetching} refresh={refresh} />
			</div>
			{filters.cursor && (
				<PanelLink
					view={{ ...filters, cursor: undefined }}
					href={href}
					navigate={navigate}
				>
					{t("newest")}
				</PanelLink>
			)}
			{isDenied(tasks.error) ? (
				<Failure t={t} message={t("denied")} />
			) : (
				<>
					{tasks.isPending && <p role="status">{t("loading")}</p>}
					{tasks.isError && (
						<Failure
							t={t}
							message={t(
								tasks.isFetchNextPageError
									? "loadMoreFailed"
									: rows
										? "refreshFailed"
										: "requestFailed",
							)}
							retry={tasks.isFetchNextPageError ? more : refresh}
						/>
					)}
					{rows?.length ? (
						<ul className="mtm-tasks-items">
							{Array.from(
								new Map(rows.map((row) => [row.id, row])).values(),
								(row) => (
									<li className="mtm-tasks-row" key={row.id}>
										<div>
											<PanelLink
												className="mtm-tasks-row-title"
												view={{ ...filters, task: row.id }}
												href={href}
												navigate={navigate}
											>
												<strong>{row.model}</strong>
												<code>{row.id}</code>
											</PanelLink>
											<p>
												{label(t, "value", row.operation)} ·{" "}
												{label(t, "value", row.origin)} ·{" "}
												<Timestamp language={language} value={row.created_at} />
											</p>
										</div>
										<Badge t={t} group="value" value={row.state} />
									</li>
								),
							)}
						</ul>
					) : (
						rows && !tasks.hasNextPage && <p role="status">{t("empty")}</p>
					)}
					{tasks.hasNextPage && !tasks.isFetchNextPageError && (
						<button
							className="mtm-tasks-more"
							type="button"
							disabled={tasks.isFetching}
							onClick={more}
						>
							{t(tasks.isFetchingNextPage ? "loadingMore" : "loadMore")}
						</button>
					)}
				</>
			)}
		</>
	);
}
