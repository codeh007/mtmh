import {
	Button,
	Input,
	Modal,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import {
	type ReactNode,
	useCallback,
	useState,
	useSyncExternalStore,
} from "react";
import { appServicesHref } from "../navigation.js";
import type { AppServicesSession, Instance, Read } from "../session.js";
import type { Translate } from "./locale.js";
import { codeOf, errorText, isAccessError } from "./locale.js";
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
	query: Read<T>;
	t: Translate;
	loading: string;
	children: (data: T) => ReactNode;
	hideMissing?: boolean;
}) {
	if (
		query.isError &&
		(query.data === undefined ||
			isAccessError(query.error) ||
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

export type PanelProps = {
	host: AppServicesSession;
	t: Translate;
	navigation: AppServicesNavigation;
	language: string;
};

export function Panel(props: PanelProps) {
	const { host, t, navigation, language } = props;
	const view = useSyncExternalStore(
		navigation.view.subscribe,
		navigation.view.getSnapshot,
	);
	const denied = useSyncExternalStore(host.subscribe, host.denied);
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
	host,
	t,
	navigation,
	language,
	cursor,
}: PanelProps & { cursor?: string }) {
	const list = host.useList(cursor);
	return (
		<>
			<CreateInstance host={host} t={t} navigation={navigation} />
			<section className="appservices-card" aria-labelledby="my-instances">
				<div className="appservices-row">
					<h2 id="my-instances">{t("instances")}</h2>
					<Button
						variant="outline"
						disabled={list.isFetching}
						onClick={list.refetch}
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

function CreateInstance({ host, t, navigation }: Omit<PanelProps, "language">) {
	const hosts = host.useHosts();
	const created = useCallback(
		(id: string) => navigation.navigate({ instance: id }),
		[navigation],
	);
	const create = host.useCreate(created, hosts.refetch);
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
							create.run({ hostId: enabledHost.id, name: value });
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
	host,
	t,
	navigation,
	language,
	id,
	cursor,
}: PanelProps & { id: string; cursor?: string }) {
	const record = host.useInstance(id);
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
					<LoadedInstance
						host={host}
						t={t}
						navigation={navigation}
						language={language}
						instance={instance}
						cursor={cursor}
					/>
				)}
			</ReadState>
		</>
	);
}

function LoadedInstance({
	host,
	t,
	navigation,
	language,
	instance,
	cursor,
}: PanelProps & { instance: Instance; cursor?: string }) {
	return (
		<>
			<section className="appservices-card" aria-labelledby="instance-title">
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
			<Lifecycle
				host={host}
				t={t}
				navigation={navigation}
				instance={instance}
				cursor={cursor}
			/>
			<TextFile host={host} t={t} id={instance.id} />
		</>
	);
}

function Lifecycle({
	host,
	t,
	navigation,
	instance,
	cursor,
}: Omit<PanelProps, "language"> & { instance: Instance; cursor?: string }) {
	const status = host.useStatus(instance.id);
	const hosts = host.useHosts();
	const start = host.useStart(instance.id, status.refetch, hosts.refetch);
	const stop = host.useStop(instance.id, status.refetch);
	const [confirming, setConfirming] = useState(false);
	const onDeleted = useCallback(
		() => navigation.navigate({ cursor }, true),
		[navigation, cursor],
	);
	const remove = host.useRemove(instance.id, onDeleted);
	const canStart =
		!hosts.isError &&
		!!hosts.data?.hosts.some((candidate) => candidate.id === instance.hostId);
	const pending = start.isPending || stop.isPending;
	const error = start.error ?? stop.error;
	const retry =
		codeOf(error) === "lifecycle_outcome_unknown" && (!start.error || canStart)
			? () => (start.error ? start : stop).run(undefined)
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
					onClick={status.refetch}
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
					onClick={() => {
						stop.reset();
						start.run(undefined);
					}}
				>
					{start.isPending ? t("starting") : t("start")}
				</Button>
				<Button
					variant="outline"
					disabled={pending}
					onClick={() => {
						start.reset();
						stop.run(undefined);
					}}
				>
					{stop.isPending ? t("stopping") : t("stop")}
				</Button>
				<Button
					variant="outline"
					aria-label={t("deleteNamed", { name: instance.name })}
					onClick={() => {
						remove.reset();
						setConfirming(true);
					}}
				>
					{t("delete")}
				</Button>
			</div>
			{confirming && (
				<Modal
					open
					tone="warning"
					title={t("deleteNamed", { name: instance.name })}
					description={t("deleteInstanceConfirm")}
					closeLabel={t("cancel")}
					onClose={() => {
						if (!remove.isPending) setConfirming(false);
					}}
					footer={
						<>
							<Button
								disabled={remove.isPending}
								data-modal-autofocus
								onClick={() => setConfirming(false)}
							>
								{t("cancel")}
							</Button>
							<Button
								variant="primary"
								disabled={remove.isPending}
								onClick={() => remove.run(undefined)}
							>
								{t("delete")}
							</Button>
						</>
					}
				>
					{!!remove.error && <ErrorBox t={t} error={remove.error} />}
				</Modal>
			)}
			{start.isSuccess && <p role="status">{t("startReady")}</p>}
			{stop.isSuccess && <p role="status">{t("stopDone")}</p>}
			{!!error && <ErrorBox t={t} error={error} retry={retry} />}
		</section>
	);
}

function TextFile({
	host,
	t,
	id,
}: {
	host: AppServicesSession;
	t: Translate;
	id: string;
}) {
	const [path, setPath] = useState("");
	const [text, setText] = useState("");
	const files = host.useTextFile(id, () => setText(""));
	const [read, setRead] = useState<
		"idle" | "pending" | "success" | { error: unknown }
	>("idle");
	const [confirming, setConfirming] = useState(false);
	const clear = () => {
		setRead("idle");
		files.write.reset();
		files.remove.reset();
	};
	const readFile = async () => {
		if (!path.trim()) return;
		clear();
		setRead("pending");
		try {
			const loaded = await files.read(path);
			setText(loaded);
			setRead("success");
		} catch (error) {
			setRead({ error });
		}
	};
	const busy =
		read === "pending" || files.write.isPending || files.remove.isPending;
	const disabled = busy || !path.trim();
	const error =
		typeof read === "object"
			? read.error
			: (files.write.error ?? files.remove.error);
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
					disabled={busy}
					onChange={(event) => {
						clear();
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
					disabled={busy}
					onChange={(event) => {
						clear();
						setText(event.target.value);
					}}
				/>
			</label>
			<div className="appservices-actions">
				<Button
					disabled={disabled}
					onClick={() => {
						clear();
						files.write.run({ path, text });
					}}
				>
					{t("writeFile")}
				</Button>
				<Button variant="outline" disabled={disabled} onClick={readFile}>
					{t("readFile")}
				</Button>
				<Button
					variant="outline"
					disabled={disabled}
					onClick={() => {
						files.remove.reset();
						setConfirming(true);
					}}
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
					onClose={() => {
						if (!files.remove.isPending) setConfirming(false);
					}}
					footer={
						<>
							<Button
								disabled={files.remove.isPending}
								data-modal-autofocus
								onClick={() => setConfirming(false)}
							>
								{t("cancel")}
							</Button>
							<Button
								variant="primary"
								disabled={files.remove.isPending}
								onClick={() => {
									setConfirming(false);
									clear();
									files.remove.run(path);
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
			{!!error && <ErrorBox t={t} error={error} />}
			{read === "success" && <p role="status">{t("fileRead", { path })}</p>}
			{files.write.isSuccess && (
				<p role="status">{t("fileWritten", { path })}</p>
			)}
			{files.remove.isSuccess && (
				<p role="status">{t("fileDeleted", { path })}</p>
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
