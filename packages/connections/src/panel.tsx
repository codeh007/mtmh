import { Button, Modal } from "@deepseek-ai/dsh-client-ui-primitives/client";
import { useState } from "react";
import type { ConnectionsHost } from "./host.js";
import type { ConnectionResult, Text } from "./locale.js";
import styles from "./panel.css";

export type PanelHost = Omit<ConnectionsHost, "panelId" | "mount">;
type PanelProps = Text & { host: PanelHost; back: () => void };

export function Panel({ host, t, back }: PanelProps) {
	const page = host.usePage();

	return (
		<main className="gomtm-connections" aria-label={t("title")}>
			<style>{styles}</style>
			<header>
				<h1>{t("title")}</h1>
				<Button variant="outline" onClick={back}>
					{t("back")}
				</Button>
			</header>
			{page.kind === "denied" ? (
				<p role="alert">
					{t("denied")} <Button onClick={host.reopen}>{t("reopen")}</Button>
				</p>
			) : page.kind === "list" ? (
				<ConnectionList host={host} t={t} result={page.result} />
			) : page.kind === "detail" ? (
				<ConnectionDetail key={page.id} host={host} t={t} id={page.id} />
			) : null}
		</main>
	);
}

function ConnectionList({
	host,
	t,
	result,
}: Text & { host: PanelHost; result?: ConnectionResult }) {
	const query = host.useList();
	const authorize = host.useAuthorize();
	const Link = host.Link;

	return (
		<>
			{result && <p role="alert">{t(result)}</p>}
			<Button
				variant="primary"
				disabled={authorize.disabled}
				onClick={authorize.start}
			>
				{t("connect")}
			</Button>
			{authorize.failure && <p role="alert">{t(authorize.failure)}</p>}
			{query.status === "pending" && <p role="status">{t("loading")}</p>}
			{query.status === "error" && (
				<p role="alert">
					{t("loadFailed")}{" "}
					<Button onClick={query.refetch}>{t("retry")}</Button>
				</p>
			)}
			{query.data?.length === 0 && <p>{t("empty")}</p>}
			<ul>
				{query.data?.map((row) => (
					<li key={row.id}>
						<Link connection={row.id}>{row.displayName}</Link>
						<p>{t("accountId", { id: row.externalId })}</p>
					</li>
				))}
			</ul>
			{query.hasNextPage && (
				<Button disabled={query.isFetching} onClick={query.fetchNextPage}>
					{t("more")}
				</Button>
			)}
		</>
	);
}

function ConnectionDetail({
	host,
	t,
	id,
}: Text & { host: PanelHost; id: string }) {
	const query = host.useDetail(id);
	const disconnect = host.useDisconnect(id);
	const [confirming, setConfirming] = useState(false);
	const Link = host.Link;

	return (
		<>
			<Link>{t("title")}</Link>
			{query.status === "pending" && <p role="status">{t("loading")}</p>}
			{query.status === "error" && (
				<p role="alert">
					{t("loadFailed")}{" "}
					<Button onClick={query.refetch}>{t("retry")}</Button>
				</p>
			)}
			{query.data && (
				<>
					<h2>{query.data.displayName}</h2>
					<p>{t("accountId", { id: query.data.externalId })}</p>
					{query.data.manageUrl && (
						<a href={query.data.manageUrl}>{t("manage")}</a>
					)}
					<Button
						onClick={() => {
							disconnect.reset();
							setConfirming(true);
						}}
					>
						{t("disconnect")}
					</Button>
					{confirming && (
						<Modal
							open
							tone="warning"
							title={t("disconnect")}
							description={t("confirm", { name: query.data.displayName })}
							closeLabel={t("cancel")}
							onClose={() => {
								if (!disconnect.pending) setConfirming(false);
							}}
							footer={
								<>
									<Button
										data-modal-autofocus
										disabled={disconnect.pending}
										onClick={() => setConfirming(false)}
									>
										{t("cancel")}
									</Button>
									<Button
										variant="primary"
										disabled={disconnect.pending}
										onClick={disconnect.disconnect}
									>
										{t("disconnect")}
									</Button>
								</>
							}
						>
							{disconnect.failed && <p role="alert">{t("disconnectFailed")}</p>}
						</Modal>
					)}
				</>
			)}
		</>
	);
}
