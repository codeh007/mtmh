import {
	Button,
	Input,
	Modal,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import {
	type UseQueryResult,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { isDenied } from "mtmh-worker-client";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { appServicesHref } from "../navigation.js";
import { codeOf, type Instance, type Requests } from "./api.js";
import { errorText, type Translate } from "./locale.js";
import styles from "./panel.css";
import type { AppServicesNavigation } from "./panel-navigation.js";

function ErrorBox({
	t,
	error,
	retry,
}: {
	t: Translate;
	error: unknown;
	retry?: () => void;
}) {
	return (
		<p role="alert">
			{t("requestError")}: {errorText(t, error)}{" "}
			{retry && (
				<Button variant="outline" onClick={retry}>
					{t("retry")}
				</Button>
			)}
		</p>
	);
}

function ReadState<T>({
	query,
	t,
	loading,
	children,
	hideMissing = false,
}: {
	query: UseQueryResult<T>;
	t: Translate;
	loading: string;
	children: (data: T) => ReactNode;
	hideMissing?: boolean;
}) {
	if (
		query.isError &&
		(query.data === undefined ||
			isDenied(query.error) ||
			(hideMissing && codeOf(query.error) === "not_found"))
	) {
		return <ErrorBox t={t} error={query.error} retry={query.refetch} />;
	}
	if (query.data === undefined) return <p role="status">{loading}</p>;
	return (
		<>
			{query.isRefetchError && (
				<ErrorBox t={t} error={query.error} retry={query.refetch} />
			)}
			{children(query.data)}
		</>
	);
}

function PanelLink({
	href,
	children,
	onNavigate,
}: {
	href: string;
	children: ReactNode;
	onNavigate: () => void;
}) {
	return (
		<a
			href={href}
			onClick={(event) => {
				if (
					event.button ||
					event.ctrlKey ||
					event.metaKey ||
					event.shiftKey ||
					event.altKey
				)
					return;
				event.preventDefault();
				onNavigate();
			}}
		>
			{children}
		</a>
	);
}

type PanelProps = {
	api: Requests;
	t: Translate;
	navigation: AppServicesNavigation;
	language: string;
};

export function Panel({
	grant,
	...props
}: PanelProps & { grant: AbortSignal }) {
	const { t, navigation, language } = props;
	const view = useSyncExternalStore(
		navigation.view.subscribe,
		navigation.view.getSnapshot,
	);
	const denied = useSyncExternalStore(
		(notify) => {
			grant.addEventListener("abort", notify);
			return () => grant.removeEventListener("abort", notify);
		},
		() => grant.aborted,
	);
	return (
		<main className="gomtm-appservices" aria-label={t("title")} lang={language}>
			<style>{styles}</style>
			<header>
				<h1>{t("title")}</h1>
				<Button variant="outline" onClick={navigation.close}>
					{t("back")}
				</Button>
			</header>
			{denied ? (
				<div role="alert">
					{t("denied")}{" "}
					<Button onClick={() => location.reload()}>{t("reload")}</Button>
				</div>
			) : view?.instance ? (
				<InstanceDetail
					{...props}
					key={view.instance}
					id={view.instance}
					cursor={view.cursor}
				/>
			) : view ? (
				<InstanceList {...props} cursor={view.cursor} />
			) : null}
		</main>
	);
}

function InstanceList({
	api,
	t,
	navigation,
	language,
	cursor,
}: PanelProps & { cursor?: string }) {
	const list = useQuery(api.list(cursor));
	return (
		<>
			<CreateInstance api={api} t={t} navigation={navigation} />
			<section className="appservices-card" aria-labelledby="my-instances">
				<div className="appservices-row">
					<h2 id="my-instances">{t("instances")}</h2>
					<Button
						variant="outline"
						disabled={list.isFetching}
						onClick={() => list.refetch()}
					>
						{t("refresh")}
					</Button>
				</div>
				{cursor && (
					<PanelLink
						href={appServicesHref()}
						onNavigate={() => navigation.navigate({})}
					>
						{t("newest")}
					</PanelLink>
				)}
				<ReadState query={list} t={t} loading={t("loading")}>
					{({ instances, next }) => (
						<>
							{instances.length ? (
								<ul>
									{instances.map((record) => (
										<li key={record.id}>
											<PanelLink
												href={appServicesHref({ instance: record.id, cursor })}
												onNavigate={() =>
													navigation.navigate({ instance: record.id, cursor })
												}
											>
												<strong>{record.name}</strong>
												<span className="appservices-muted">
													{record.hostId} ·{" "}
													<time dateTime={record.createdAt}>
														{formatDate(record.createdAt, language)}
													</time>
												</span>
											</PanelLink>
										</li>
									))}
								</ul>
							) : (
								<p className="appservices-muted">{t("empty")}</p>
							)}
							{next && (
								<PanelLink
									href={appServicesHref({ cursor: next })}
									onNavigate={() => navigation.navigate({ cursor: next })}
								>
									{t("older")}
								</PanelLink>
							)}
						</>
					)}
				</ReadState>
			</section>
		</>
	);
}

function CreateInstance({ api, t, navigation }: Omit<PanelProps, "language">) {
	const queries = useQueryClient();
	const hosts = useQuery(api.hosts);
	const create = useMutation({
		mutationFn: api.create,
		onSuccess(instance) {
			if (!api.signal.aborted)
				queries.setQueryData(api.instance(instance.id).queryKey, instance);
		},
	});
	const [name, setName] = useState("");
	const enabledHost = hosts.isError ? undefined : hosts.data?.hosts[0];
	return (
		<section className="appservices-card" aria-labelledby="create-instance">
			<h2 id="create-instance">{t("create")}</h2>
			{hosts.data === undefined && !hosts.isError ? (
				<p role="status">{t("loadingHosts")}</p>
			) : null}
			{hosts.isError && (
				<ErrorBox t={t} error={hosts.error} retry={hosts.refetch} />
			)}
			{!hosts.isError && hosts.data && !enabledHost ? (
				<p className="appservices-muted">{t("noHosts")}</p>
			) : null}
			{enabledHost && (
				<form
					onSubmit={(event) => {
						event.preventDefault();
						const value = name.trim();
						if (value && !create.isPending)
							create.mutate(
								{ hostId: enabledHost.id, name: value },
								{
									onSuccess: ({ id }) => navigation.navigate({ instance: id }),
								},
							);
					}}
				>
					<label htmlFor="instance-name">
						{t("name")}
						<Input
							id="instance-name"
							maxLength={80}
							required
							value={name}
							disabled={create.isPending}
							onChange={(event) => setName(event.target.value)}
						/>
					</label>
					<Button type="submit" disabled={create.isPending || !name.trim()}>
						{t("create")}
					</Button>
				</form>
			)}
			{!!create.error && <ErrorBox t={t} error={create.error} />}
		</section>
	);
}

function InstanceDetail({
	id,
	cursor,
	...props
}: PanelProps & { id: string; cursor?: string }) {
	const { api, t, navigation, language } = props;
	const record = useQuery(api.instance(id));
	return (
		<>
			<PanelLink
				href={appServicesHref({ cursor })}
				onNavigate={() => navigation.navigate({ cursor })}
			>
				{t("backToInstances")}
			</PanelLink>
			<ReadState query={record} t={t} loading={t("loading")} hideMissing>
				{(instance) => (
					<>
						<section
							className="appservices-card"
							aria-labelledby="instance-title"
						>
							<h2 id="instance-title">{instance.name}</h2>
							<h3>{t("record")}</h3>
							<dl>
								<dt>{t("id")}</dt>
								<dd>{instance.id}</dd>
								<dt>{t("host")}</dt>
								<dd>{instance.hostId}</dd>
								<dt>{t("createdAt")}</dt>
								<dd>
									<time dateTime={instance.createdAt}>
										{formatDate(instance.createdAt, language)}
									</time>
								</dd>
							</dl>
						</section>
						<Lifecycle {...props} instance={instance} cursor={cursor} />
						<TextFile api={api} t={t} id={instance.id} />
					</>
				)}
			</ReadState>
		</>
	);
}

type LifecycleProps = Omit<PanelProps, "language"> & {
	instance: Instance;
	cursor?: string;
};

function DeleteInstance({
	api,
	instance,
	t,
	navigation,
	cursor,
	close,
}: LifecycleProps & { close: () => void }) {
	const queries = useQueryClient();
	const remove = useMutation({
		mutationFn: () => api.remove(instance.id),
		onSuccess() {
			void queries.invalidateQueries({ queryKey: api.list(cursor).queryKey });
		},
	});
	return (
		<Modal
			open
			tone="warning"
			title={t("deleteNamed", { name: instance.name })}
			description={t("deleteInstanceConfirm")}
			closeLabel={t("cancel")}
			onClose={() => {
				if (!remove.isPending) close();
			}}
			footer={
				<>
					<Button
						disabled={remove.isPending}
						data-modal-autofocus
						onClick={close}
					>
						{t("cancel")}
					</Button>
					<Button
						variant="primary"
						disabled={remove.isPending}
						onClick={() =>
							remove.mutate(undefined, {
								onSuccess: () => navigation.navigate({ cursor }, true),
							})
						}
					>
						{t("delete")}
					</Button>
				</>
			}
		>
			{remove.isError && <ErrorBox t={t} error={remove.error} />}
		</Modal>
	);
}

function Lifecycle(props: LifecycleProps) {
	const { api, t, instance } = props;
	const queries = useQueryClient();
	const statusQuery = api.status(instance.id);
	const status = useQuery(statusQuery);
	const hosts = useQuery(api.hosts);
	const operation = useMutation({
		mutationFn: (action: "start" | "stop") =>
			api.lifecycle(instance.id, action),
		async onSettled() {
			await queries.cancelQueries({ queryKey: statusQuery.queryKey });
			void queries.invalidateQueries({ queryKey: statusQuery.queryKey });
		},
	});
	const [confirming, setConfirming] = useState(false);
	const canStart =
		!hosts.isError &&
		!!hosts.data?.hosts.some((candidate) => candidate.id === instance.hostId);
	const pending = operation.isPending || confirming;
	const action = operation.isPending ? operation.variables : undefined;
	const retry =
		operation.isError &&
		codeOf(operation.error) === "lifecycle_outcome_unknown" &&
		(operation.variables === "stop" || canStart)
			? () => operation.mutate(operation.variables)
			: undefined;
	return (
		<section className="appservices-card" aria-labelledby="instance-actions">
			<h3 id="instance-actions">{t("operations")}</h3>
			<div className="appservices-row">
				<ReadState query={status} t={t} loading={t("status")}>
					{({ status }) => (
						<p>
							{t("status")}: {t(status)}
						</p>
					)}
				</ReadState>
				<Button
					variant="outline"
					disabled={status.isFetching}
					onClick={() => status.refetch()}
				>
					{t("refreshStatus")}
				</Button>
			</div>
			<p className="appservices-muted">{t("diskLifetime")}</p>
			<ReadState query={hosts} t={t} loading={t("loadingHosts")}>
				{() => !canStart && <p className="appservices-muted">{t("noHosts")}</p>}
			</ReadState>
			<div className="appservices-actions">
				<Button
					disabled={!canStart || pending}
					onClick={() => operation.mutate("start")}
				>
					{t(action === "start" ? "starting" : "start")}
				</Button>
				<Button
					variant="outline"
					disabled={pending}
					onClick={() => operation.mutate("stop")}
				>
					{t(action === "stop" ? "stopping" : "stop")}
				</Button>
				<Button
					variant="outline"
					disabled={pending}
					aria-label={t("deleteNamed", { name: instance.name })}
					onClick={() => setConfirming(true)}
				>
					{t("delete")}
				</Button>
			</div>
			{confirming && (
				<DeleteInstance {...props} close={() => setConfirming(false)} />
			)}
			{operation.isSuccess && (
				<p role="status">
					{t(operation.variables === "start" ? "startReady" : "stopDone")}
				</p>
			)}
			{operation.isError && (
				<ErrorBox t={t} error={operation.error} retry={retry} />
			)}
		</section>
	);
}

const fileMessages = {
	GET: "fileRead",
	PUT: "fileWritten",
	DELETE: "fileDeleted",
} as const;

function TextFile({ api, t, id }: { api: Requests; t: Translate; id: string }) {
	const queries = useQueryClient();
	const [path, setPath] = useState("");
	const [text, setText] = useState("");
	const file = useMutation({
		mutationFn: (method: keyof typeof fileMessages) =>
			api.file(id, path, method, text),
		onSuccess(loaded, method) {
			if (typeof loaded === "string") setText(loaded);
			else if (method === "DELETE") setText("");
		},
		onError(error) {
			if (codeOf(error) === "instance_stopped")
				void queries.invalidateQueries({ queryKey: api.status(id).queryKey });
		},
	});
	const [confirming, setConfirming] = useState(false);
	const disabled = file.isPending || !path.trim();
	return (
		<section className="appservices-card" aria-labelledby="instance-file">
			<h3 id="instance-file">{t("textFile")}</h3>
			<label htmlFor="instance-file-path">
				{t("filePath")}
				<Input
					id="instance-file-path"
					autoCapitalize="none"
					spellCheck={false}
					placeholder="/workspace/note.txt"
					value={path}
					disabled={file.isPending}
					onChange={(event) => {
						file.reset();
						setPath(event.target.value);
					}}
				/>
			</label>
			<label htmlFor="instance-file-text">
				{t("text")}
				<textarea
					id="instance-file-text"
					rows={4}
					value={text}
					disabled={file.isPending}
					onChange={(event) => {
						file.reset();
						setText(event.target.value);
					}}
				/>
			</label>
			<div className="appservices-actions">
				<Button disabled={disabled} onClick={() => file.mutate("PUT")}>
					{t("writeFile")}
				</Button>
				<Button
					variant="outline"
					disabled={disabled}
					onClick={() => file.mutate("GET")}
				>
					{t("readFile")}
				</Button>
				<Button
					variant="outline"
					disabled={disabled}
					onClick={() => setConfirming(true)}
				>
					{t("deleteFile")}
				</Button>
			</div>
			{confirming && (
				<Modal
					open
					tone="warning"
					title={t("deleteFile")}
					description={t("deleteConfirm", { path })}
					closeLabel={t("cancel")}
					onClose={() => setConfirming(false)}
					footer={
						<>
							<Button data-modal-autofocus onClick={() => setConfirming(false)}>
								{t("cancel")}
							</Button>
							<Button
								variant="primary"
								onClick={() => {
									setConfirming(false);
									file.mutate("DELETE");
								}}
							>
								{t("delete")}
							</Button>
						</>
					}
				>
					{null}
				</Modal>
			)}
			{file.isError && <ErrorBox t={t} error={file.error} />}
			{file.isSuccess && (
				<p role="status">{t(fileMessages[file.variables], { path })}</p>
			)}
		</section>
	);
}

function formatDate(value: string, language: string) {
	return new Intl.DateTimeFormat(language.startsWith("zh") ? "zh" : "en", {
		dateStyle: "medium",
		timeStyle: "short",
		timeZone: "UTC",
	}).format(new Date(value));
}
