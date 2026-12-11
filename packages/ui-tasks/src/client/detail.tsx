import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef } from "react";
import {
	type ArchiveFile,
	archivedFiles,
	deliveryLinks,
	isDenied,
	RequestError,
	type TaskDetail,
	type TaskFilters,
} from "./api.js";
import { label, type Translate } from "./locale.js";
import {
	Badge,
	Failure,
	PanelLink,
	type PanelProps,
	Refresh,
	Timestamp,
} from "./shared.js";

function Section({
	title,
	children,
	badge,
}: {
	title: string;
	children?: ReactNode;
	badge: ReactNode;
}) {
	return (
		<section className="mtm-tasks-section">
			<div className="mtm-tasks-heading">
				<h3>{title}</h3>
				{badge}
			</div>
			{children}
		</section>
	);
}

function Field({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div>
			<dt>{title}</dt>
			<dd>{children}</dd>
		</div>
	);
}

function Generation({
	task,
	t,
	language,
}: Pick<PanelProps, "t" | "language"> & { task: TaskDetail }) {
	const links = deliveryLinks(task);
	return (
		<Section
			title={t("generation")}
			badge={<Badge t={t} group="value" value={task.state} />}
		>
			<dl className="mtm-tasks-facts">
				<Field title={t("operation")}>
					{label(t, "value", task.operation)}
				</Field>
				<Field title={t("origin")}>
					{label(t, "value", task.origin)}
					{task.agent_id && <code>{task.agent_id}</code>}
				</Field>
				{task.progress !== null && (
					<Field title={t("progress")}>
						{new Intl.NumberFormat(language, { style: "percent" }).format(
							task.progress / 100,
						)}
					</Field>
				)}
				<Field title={t("createdAt")}>
					<Timestamp language={language} value={task.created_at} />
				</Field>
				<Field title={t("updatedAt")}>
					<Timestamp language={language} value={task.updated_at} />
				</Field>
				{task.finished_at !== null && (
					<Field title={t("finishedAt")}>
						<Timestamp language={language} value={task.finished_at} />
					</Field>
				)}
			</dl>
			{task.error && <p>{label(t, "error", task.error.code)}</p>}
			{links.length ? (
				<div className="mtm-tasks-actions">
					{links.map((href) => (
						<a
							className="mtm-tasks-button"
							key={href}
							href={href}
							rel="noopener noreferrer"
							target="_blank"
						>
							{t("openVideo")}
						</a>
					))}
				</div>
			) : (
				task.state === "succeeded" && <p>{t("noVideoLink")}</p>
			)}
		</Section>
	);
}

function Archive({
	task,
	t,
	requests,
	queries,
}: Pick<PanelProps, "t" | "requests" | "queries"> & { task: TaskDetail }) {
	const pending = useRef<AbortController | null>(null);
	useEffect(() => () => pending.current?.abort(), []);
	const download = useMutation(
		{
			async mutationFn(file: ArchiveFile) {
				const controller = new AbortController();
				pending.current?.abort();
				pending.current = controller;
				try {
					await requests.download(file, controller.signal);
				} finally {
					if (pending.current === controller) pending.current = null;
				}
			},
			gcTime: 0,
		},
		queries,
	);
	const files = archivedFiles(task);
	const retry = download.variables;
	const status =
		download.error instanceof RequestError ? download.error.status : null;
	return (
		<Section
			title={t("archive")}
			badge={<Badge t={t} group="archive" value={task.archive} />}
		>
			{download.isError && (
				<Failure
					t={t}
					message={t(
						status === 404
							? "fileNotFound"
							: status === 403
								? "fileDenied"
								: "downloadFailed",
					)}
					retry={retry && (() => download.mutate(retry))}
				/>
			)}
			{files.length > 0 && (
				<ul className="mtm-tasks-items">
					{files.map((file) => (
						<li className="mtm-tasks-actions" key={file.path}>
							<button
								type="button"
								disabled={download.isPending}
								onClick={() => download.mutate(file)}
							>
								{t(
									download.isPending && download.variables?.path === file.path
										? "downloading"
										: "downloadArchive",
								)}
							</button>
							<code>{file.path}</code>
						</li>
					))}
				</ul>
			)}
		</Section>
	);
}

function credits(value: unknown) {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
		return null;
	const amount = BigInt(value);
	return `${amount / 1_000_000n}.${String(amount % 1_000_000n).padStart(6, "0")}`;
}

const sizes = ["512", "1K", "2K", "4K"];
const resolutions = ["low", "medium", "high"];
const tiers = [
	...sizes,
	...resolutions,
	...resolutions.flatMap((quality) =>
		sizes.map((size) => `${quality}/${size}`),
	),
];

function Prices({
	pricing,
	t,
}: {
	pricing: TaskDetail["billing"]["pricing"];
	t: Translate;
}) {
	if (!pricing) return null;
	const { pricing_mode: mode, unit_prices: rates } = pricing;
	const unit = label(t, "price", mode);
	if (
		mode !== "token" &&
		mode !== "per_call" &&
		mode !== "per_image" &&
		mode !== "per_second"
	)
		return null;
	const keys =
		mode === "token"
			? [
					"input_price",
					"cached_input_price",
					"cache_write_price",
					"output_price",
				]
			: ["default"];
	const prices = keys.map((key) => {
		const fallback =
			key === "cached_input_price" || key === "cache_write_price"
				? rates.input_price
				: undefined;
		return {
			key,
			title: label(t, "price", key),
			amount: credits(rates[key] ?? fallback),
		};
	});
	if (mode === "token" && prices.every(({ amount }) => amount === null))
		return null;
	if (mode === "per_image" || mode === "per_second") {
		for (const key of tiers) {
			const amount = credits(rates[key]);
			const title = key
				.split("/")
				.map((part) => label(t, "tier", part))
				.join(" / ");
			if (amount !== null) prices.push({ key, title, amount });
		}
	}
	return (
		<div className="mtm-tasks-prices">
			<p>{unit}</p>
			<dl className="mtm-tasks-facts">
				{prices.map(({ key, title, amount }) => (
					<Field key={key} title={title}>
						{amount ?? t("unknown")}
					</Field>
				))}
			</dl>
		</div>
	);
}

function Billing({
	billing,
	t,
	language,
}: Pick<PanelProps, "t" | "language"> & { billing: TaskDetail["billing"] }) {
	return (
		<Section
			title={t("billing")}
			badge={<Badge t={t} group="billing" value={billing.status} />}
		>
			{(billing.cost !== null || billing.settled_at !== null) && (
				<dl className="mtm-tasks-facts">
					{billing.cost !== null && (
						<Field title={t("cost")}>
							{t("credits", { amount: credits(billing.cost) ?? t("unknown") })}
						</Field>
					)}
					{billing.settled_at !== null && (
						<Field title={t("settledAt")}>
							<Timestamp language={language} value={billing.settled_at} />
						</Field>
					)}
				</dl>
			)}
			<Prices t={t} pricing={billing.pricing} />
		</Section>
	);
}

export function Details({
	id,
	filters,
	requests,
	queries,
	t,
	href,
	navigate,
	language,
}: PanelProps & {
	id: string;
	filters: TaskFilters;
}) {
	const query = useQuery(
		{
			queryKey: ["task", id],
			queryFn: ({ signal }) => requests.detail(id, signal),
		},
		queries,
	);
	const refresh = () => void query.refetch();
	const notFound =
		query.error instanceof RequestError && query.error.status === 404;
	const denied = isDenied(query.error);
	const task = denied || notFound ? undefined : query.data;
	return (
		<>
			<div className="mtm-tasks-toolbar">
				<PanelLink
					className="mtm-tasks-button"
					view={filters}
					href={href}
					navigate={navigate}
				>
					{t("backToTasks")}
				</PanelLink>
				<Refresh t={t} busy={query.isFetching} refresh={refresh} />
			</div>
			{query.isPending && <p role="status">{t("loadingDetail")}</p>}
			{query.isError && (
				<Failure
					t={t}
					message={t(
						denied
							? "denied"
							: notFound
								? "taskNotFound"
								: task
									? "refreshFailed"
									: "requestFailed",
					)}
					retry={denied ? undefined : refresh}
				/>
			)}
			{task && (
				<>
					<div className="mtm-tasks-model">
						<h2>{task.model}</h2>
						<code>{task.id}</code>
					</div>
					<Generation task={task} t={t} language={language} />
					<Archive task={task} t={t} requests={requests} queries={queries} />
					<Billing billing={task.billing} t={t} language={language} />
				</>
			)}
		</>
	);
}
