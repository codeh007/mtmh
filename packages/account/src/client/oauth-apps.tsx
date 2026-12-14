import {
	type UseQueryResult,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { createTranslator } from "use-intl/core";
import {
	authMethods,
	type CreateAppBody,
	type DeveloperApi,
	discoveryPath,
	issuerDiscoveryOptions,
	type OAuthApp,
	oauthAppsListOptions,
} from "./developer-api.js";
import type { en } from "./oauth-apps-locale.js";
import { codeOf, denied } from "./shared.js";

type Translator = ReturnType<typeof createTranslator<typeof en>>;
type Props = {
	client: DeveloperApi;
	t: (...args: Parameters<Translator>) => string;
};
type IssuedSecret = { clientId: string; value: string };
type FormProps = Props & { onIssue: (secret: IssuedSecret) => void };
const readRedirects = (form: FormData) =>
	String(form.get("redirectUrls") ?? "")
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

function RequestError({
	error,
	retry,
	t,
}: Pick<Props, "t"> & { error: unknown; retry?: () => void }) {
	const code = codeOf(error);
	return (
		<p role="alert">
			{t(code ? `requestError.codes.${code}` : "requestError.other")}{" "}
			{retry && (
				<button type="button" onClick={retry}>
					{t("requestError.retry")}
				</button>
			)}
		</p>
	);
}

function QueryState<T>({
	query,
	loading,
	t,
	children,
}: Pick<Props, "t"> & {
	query: UseQueryResult<T, unknown>;
	loading: string;
	children: (data: T) => ReactNode;
}) {
	return (
		<>
			{query.isPending && <p role="status">{loading}</p>}
			{query.isError && (
				<RequestError
					t={t}
					error={query.error}
					retry={() => void query.refetch()}
				/>
			)}
			{query.data !== undefined && !denied(query.error) && children(query.data)}
		</>
	);
}

function IssuerDiscovery({ client, t }: Props) {
	const discovery = useQuery(issuerDiscoveryOptions(client));
	return (
		<QueryState query={discovery} t={t} loading={t("discoveryLoading")}>
			{({ issuer, scopes_supported }) => (
				<dl>
					<dt>{t("issuer")}</dt>
					<dd>
						<code>{issuer}</code>
					</dd>
					<dt>{t("discovery")}</dt>
					<dd>
						<code>{new URL(discoveryPath, issuer).href}</code>
					</dd>
					<dt>{t("scopes")}</dt>
					<dd>
						<code>{scopes_supported.join(" ")}</code>
					</dd>
				</dl>
			)}
		</QueryState>
	);
}

function RedirectUrls({
	t,
	value,
	onChange,
}: Pick<Props, "t"> & { value?: string; onChange?: (value: string) => void }) {
	const help = useId();
	return (
		<div>
			<label>
				{t("redirectUrls")}
				<textarea
					name="redirectUrls"
					value={value}
					onChange={
						onChange ? (event) => onChange(event.target.value) : undefined
					}
					aria-describedby={help}
					required
					rows={3}
					spellCheck={false}
				/>
			</label>
			<small id={help}>{t("redirectHelp")}</small>
		</div>
	);
}

function CreateOAuthApp({
	client,
	t,
	canCreateMcp,
	onFinish,
}: Props & {
	canCreateMcp: boolean;
	onFinish: (secret: IssuedSecret | null) => void;
}) {
	const cache = useQueryClient();
	const kindHelp = useId();
	const create = useMutation({
		mutationFn: (body: CreateAppBody) => client.createOAuthApp(body),
		networkMode: "always",
		gcTime: 0,
		onSuccess: () => {
			void cache.invalidateQueries({
				queryKey: oauthAppsListOptions(client).queryKey,
			});
		},
	});
	const cancel = () => onFinish(null);
	return (
		<Modal title={t("create")} onClose={create.isPending ? undefined : cancel}>
			<form
				onSubmit={(event) => event.currentTarget.closest("dialog")?.focus()}
				onReset={(event) => event.preventDefault()}
				action={(form) => {
					const method = form.get("method");
					create.mutate(
						{
							name: String(form.get("name") ?? "").trim(),
							redirectUrls: readRedirects(form),
							tokenEndpointAuthMethod: authMethods.find(
								(value) => value === method,
							),
							...(canCreateMcp && form.get("kind") === "mcp"
								? { kind: "mcp" }
								: {}),
						},
						{
							onSuccess: ({ app, clientSecret }) =>
								onFinish(
									clientSecret
										? { clientId: app.clientId, value: clientSecret }
										: null,
								),
						},
					);
				}}
			>
				<fieldset aria-label={t("create")} disabled={create.isPending}>
					<label>
						{t("name")}
						<input name="name" required maxLength={80} />
					</label>
					{canCreateMcp && (
						<div>
							<label>
								{t("kind")}
								<select
									name="kind"
									defaultValue="oidc"
									aria-describedby={kindHelp}
								>
									<option value="oidc">{t("oidcKind")}</option>
									<option value="mcp">{t("mcpKind")}</option>
								</select>
							</label>
							<small id={kindHelp}>{t("kindHelp")}</small>
						</div>
					)}
					<RedirectUrls t={t} />
					<label>
						{t("method")}
						<select name="method" defaultValue="client_secret_post">
							{authMethods.map((method) => (
								<option key={method} value={method}>
									{t(method)}
								</option>
							))}
						</select>
					</label>
					{create.isError && <RequestError t={t} error={create.error} />}
					<div className="gomtm-oauth-actions">
						<button type="button" onClick={cancel}>
							{t("cancel")}
						</button>
						<button type="submit">{t("create")}</button>
					</div>
				</fieldset>
			</form>
		</Modal>
	);
}

function CopyField({
	label,
	value,
	copyLabel,
	t,
}: Pick<Props, "t"> & { label: string; value: string; copyLabel: string }) {
	const [feedback, setFeedback] = useState<"copied" | "manualCopy">();
	return (
		<div>
			<label>
				{label}
				<input value={value} readOnly autoComplete="off" spellCheck={false} />
			</label>
			<div className="gomtm-oauth-actions">
				<button
					type="button"
					onClick={async () => {
						try {
							await navigator.clipboard.writeText(value);
							setFeedback("copied");
						} catch {
							setFeedback("manualCopy");
						}
					}}
				>
					{copyLabel}
				</button>
				<span role="status">{feedback && t(`copyFeedback.${feedback}`)}</span>
			</div>
		</div>
	);
}

function openModal(node: HTMLDialogElement | null) {
	if (!node) return;
	node.showModal();
	return () => node.close();
}

function Modal({
	title,
	description,
	onClose,
	children,
}: {
	title: string;
	description?: string;
	onClose: (() => void) | undefined;
	children: ReactNode;
}) {
	const id = useId();
	return (
		<dialog
			ref={openModal}
			aria-labelledby={id}
			aria-describedby={description ? `${id}-description` : undefined}
			onKeyDown={(event) => {
				if (event.key === "Escape" || event.key === "Tab")
					event.stopPropagation();
			}}
			onCancel={(event) => {
				event.preventDefault();
				onClose?.();
			}}
		>
			<h2 id={id}>{title}</h2>
			{description && <p id={`${id}-description`}>{description}</p>}
			{children}
		</dialog>
	);
}

function OAuthAppCard({
	app,
	client,
	t,
	onIssue,
}: FormProps & { app: OAuthApp }) {
	const cache = useQueryClient();
	const { clientId } = app;
	const refresh = () =>
		cache.invalidateQueries({
			queryKey: oauthAppsListOptions(client).queryKey,
		});
	const [draft, setDraft] = useState<string>();
	const [confirm, setConfirm] = useState<"rotate" | "remove">();
	const update = useMutation({
		mutationFn: (input: Parameters<DeveloperApi["updateOAuthApp"]>[0]) =>
			client.updateOAuthApp(input),
		onSuccess: async () => {
			await refresh();
			setDraft(undefined);
		},
	});
	const remove = useMutation({
		mutationFn: (clientId: string) => client.deleteOAuthApp(clientId),
		onSuccess: refresh,
	});
	const rotate = useMutation({
		mutationFn: (clientId: string) => client.rotateOAuthAppSecret(clientId),
		networkMode: "always",
		gcTime: 0,
	});
	const busy = update.isPending || remove.isPending || rotate.isPending;
	const error = update.error ?? remove.error ?? rotate.error;
	return (
		<article aria-label={app.name}>
			<h3>{app.name}</h3>
			<p>
				{t(app.kind === "mcp" ? "mcpKind" : "oidcKind")} ·{" "}
				{t(app.tokenEndpointAuthMethod)}
			</p>
			<CopyField
				t={t}
				value={app.clientId}
				label={t("clientId")}
				copyLabel={t("copyId")}
			/>
			<form
				action={(form) =>
					update.mutate({ clientId, redirectUrls: readRedirects(form) })
				}
			>
				<fieldset disabled={busy}>
					<RedirectUrls
						t={t}
						value={draft ?? app.redirectUrls.join("\n")}
						onChange={setDraft}
					/>
					<div className="gomtm-oauth-actions">
						<button type="submit">{t("saveRedirects")}</button>
						{app.tokenEndpointAuthMethod !== "none" && (
							<button type="button" onClick={() => setConfirm("rotate")}>
								{t("rotate")}
							</button>
						)}
						<button type="button" onClick={() => setConfirm("remove")}>
							{t("remove")}
						</button>
					</div>
				</fieldset>
			</form>
			{error && <RequestError t={t} error={error} />}
			{confirm && (
				<Modal
					title={t(confirm === "rotate" ? "rotateNamed" : "removeNamed", {
						name: app.name,
					})}
					description={t(
						confirm === "rotate" ? "rotateWarning" : "removeWarning",
					)}
					onClose={rotate.isPending ? undefined : () => setConfirm(undefined)}
				>
					<div className="gomtm-oauth-actions">
						<button
							type="button"
							disabled={rotate.isPending}
							onClick={() => setConfirm(undefined)}
						>
							{t("cancel")}
						</button>
						<button
							type="button"
							disabled={rotate.isPending}
							onClick={(event) => {
								if (confirm === "remove") {
									setConfirm(undefined);
									remove.mutate(clientId);
									return;
								}
								event.currentTarget.closest("dialog")?.focus();
								rotate.mutate(clientId, {
									onSuccess: ({ clientSecret }) => {
										setConfirm(undefined);
										onIssue({ clientId: app.clientId, value: clientSecret });
										rotate.reset();
									},
									onError: () => setConfirm(undefined),
								});
							}}
						>
							{t(confirm)}
						</button>
					</div>
				</Modal>
			)}
		</article>
	);
}

export function OAuthApps({ client, t }: Props) {
	const query = useQuery(oauthAppsListOptions(client));
	const [dialog, setDialog] = useState<"create" | IssuedSecret | null>(null);
	useEffect(() => {
		const forget = () => setDialog(null);
		window.addEventListener("pagehide", forget);
		return () => window.removeEventListener("pagehide", forget);
	}, []);
	return (
		<section className="gomtm-oauth-apps" aria-label={t("title")}>
			<IssuerDiscovery client={client} t={t} />
			<QueryState query={query} t={t} loading={t("loading")}>
				{({ items, canCreate, canCreateMcp }) => (
					<>
						<header className="gomtm-oauth-actions">
							<h2>{t("myApps")}</h2>
							{canCreate && (
								<button
									type="button"
									aria-haspopup="dialog"
									onClick={() => setDialog("create")}
								>
									{t("create")}
								</button>
							)}
						</header>
						{items.length ? (
							items.map((app) => (
								<OAuthAppCard
									key={app.clientId}
									app={app}
									client={client}
									t={t}
									onIssue={setDialog}
								/>
							))
						) : (
							<p>{t("empty")}</p>
						)}
						{!canCreate && <p>{t("createRestricted")}</p>}
						{dialog === "create"
							? canCreate && (
									<CreateOAuthApp
										client={client}
										t={t}
										canCreateMcp={canCreateMcp}
										onFinish={setDialog}
									/>
								)
							: dialog && (
									<Modal
										title={t("clientSecret")}
										description={t("secretOnce")}
										onClose={() => setDialog(null)}
									>
										<CopyField
											t={t}
											value={dialog.clientId}
											label={t("clientId")}
											copyLabel={t("copyId")}
										/>
										<CopyField
											t={t}
											value={dialog.value}
											label={t("clientSecret")}
											copyLabel={t("copySecret")}
										/>
										<button type="button" onClick={() => setDialog(null)}>
											{t("dismissSecret")}
										</button>
									</Modal>
								)}
					</>
				)}
			</QueryState>
		</section>
	);
}
