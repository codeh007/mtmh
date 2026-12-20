import {
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import {
	type ReactNode,
	useEffect,
	useEffectEvent,
	useId,
	useMemo,
	useState,
} from "react";
import type { createTranslator } from "use-intl/core";
import {
	harnessCreateTokenDestination,
	harnessTokensDestination,
} from "../navigation.js";
import {
	type CreateTokenBody,
	type DeveloperApi,
	type PersonalApiToken,
	personalTokensListOptions,
	type StorageBucket,
	tokenScopesOptions,
} from "./developer-api.js";
import { codeOf, denied, readClientLocale } from "./shared.js";
import { en } from "./tokens-locale.js";

type Translator = ReturnType<typeof createTranslator<typeof en>>;
type TokenProps = {
	client: DeveloperApi;
	t: (...args: Parameters<Translator>) => string;
};
type Access = "read" | "write";
type ScopeOptions = Map<string, Map<Access, string>>;

function groupScopes(scopes: readonly string[]): ScopeOptions {
	const grouped: ScopeOptions = new Map();
	for (const scope of scopes) {
		const [service, access, extra] = scope.split(":");
		if (
			!service ||
			extra !== undefined ||
			(access !== "read" && access !== "write")
		)
			continue;
		const options = grouped.get(service) ?? new Map<Access, string>();
		options.set(access, scope);
		grouped.set(service, options);
	}
	return grouped;
}

function serviceLabel(t: TokenProps["t"], service: string) {
	return Object.hasOwn(en.services, service)
		? t(`services.${service as keyof typeof en.services}`)
		: service;
}
const day = 86_400_000;

function RequestError({
	error,
	retry,
	t,
}: {
	error: unknown;
	retry: () => void;
	t: TokenProps["t"];
}) {
	const code = codeOf(error);
	return (
		<div role="alert">
			{t(code ? `requestError.codes.${code}` : "requestError.other")}{" "}
			<button type="button" onClick={retry}>
				{t("requestError.retry")}
			</button>
		</div>
	);
}

function CopyField({
	label,
	value,
	t,
}: {
	label: string;
	value: string;
	t: TokenProps["t"];
}) {
	const [feedback, setFeedback] = useState<
		"copied" | "copyFeedback.manualCopy"
	>();
	return (
		<div>
			<label>
				{label}
				<input readOnly autoComplete="off" value={value} />
			</label>
			<div className="gomtm-token-actions">
				<button
					type="button"
					onClick={async () => {
						try {
							await navigator.clipboard.writeText(value);
							setFeedback("copied");
						} catch {
							setFeedback("copyFeedback.manualCopy");
						}
					}}
				>
					{t("copy")}
				</button>
				<span role="status">{feedback && t(feedback)}</span>
			</div>
		</div>
	);
}

type TokenPageProps = TokenProps & {
	navigation: (action: "create" | "cancel" | "done") => ReactNode;
};

function CreateToken({ client, t, navigation }: TokenPageProps) {
	const queries = useQueryClient();
	const permissions = useQuery({
		...tokenScopesOptions(client),
		select: groupScopes,
	});
	const [name, setName] = useState("");
	const [scopes, setScopes] = useState<string[]>([]);
	const filesAccess = scopes.some((scope) => scope.startsWith("files:"));
	const buckets = useInfiniteQuery({
		queryKey: ["gomtm-account", "buckets"],
		initialPageParam: null as string | null,
		queryFn: ({ pageParam, signal }) => client.listBuckets(pageParam, signal),
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		enabled: filesAccess,
		select: (data) => data.pages.flatMap((page) => page.buckets),
	});
	const [selectedBuckets, setSelectedBuckets] = useState<StorageBucket[]>([]);
	const checked = new Set(selectedBuckets.map(({ id }) => id));
	const loaded = new Set(buckets.data?.map(({ id }) => id));
	const choices = [
		...(buckets.data ?? []),
		...selectedBuckets.filter(({ id }) => !loaded.has(id)),
	];
	const create = useMutation({
		mutationFn: (body: CreateTokenBody) => client.createToken(body),
		gcTime: 0,
		onSuccess: () => {
			setScopes([]);
			setSelectedBuckets([]);
			setName("");
			void queries.invalidateQueries({
				queryKey: personalTokensListOptions(client).queryKey,
			});
		},
	});
	const forget = useEffectEvent(create.reset);
	useEffect(() => {
		window.addEventListener("pagehide", forget);
		return () => window.removeEventListener("pagehide", forget);
	}, []);
	if (permissions.isPending) return <p role="status">{t("loadingAccess")}</p>;
	if (permissions.isError)
		return (
			<>
				<RequestError
					t={t}
					error={permissions.error}
					retry={() => void permissions.refetch()}
				/>
				{navigation("cancel")}
			</>
		);
	if (create.isSuccess)
		return (
			<section aria-label={t("secretOnce")}>
				<h2>{t("secretOnce")}</h2>
				<CopyField t={t} label={t("token")} value={create.data.secret} />
				{create.data.s3 && (
					<>
						<CopyField
							t={t}
							label={t("s3Endpoint")}
							value={create.data.s3.endpoint}
						/>
						<CopyField
							t={t}
							label={t("s3AccessKeyId")}
							value={create.data.s3.accessKeyId}
						/>
						<CopyField
							t={t}
							label={t("s3SecretAccessKey")}
							value={create.data.s3.secretAccessKey}
						/>
					</>
				)}
				{navigation("done")}
			</section>
		);
	const disabled =
		create.isPending ||
		!name.trim() ||
		!scopes.length ||
		(filesAccess && denied(buckets.error));
	return (
		<form
			aria-label={t("create")}
			onSubmit={(event) => {
				event.preventDefault();
				if (disabled) return;
				const data = new FormData(event.currentTarget);
				const expiry = data.get("expiry");
				create.mutate({
					name: name.trim(),
					scopes,
					...(filesAccess && { buckets: selectedBuckets.map(({ id }) => id) }),
					expires_at:
						expiry === "never"
							? null
							: new Date(Date.now() + Number(expiry) * day).toISOString(),
				});
			}}
		>
			<p>{t("description")}</p>
			<label>
				{t("name")}
				<input
					name="name"
					maxLength={100}
					required
					value={name}
					onChange={(event) => setName(event.target.value)}
					disabled={create.isPending}
				/>
			</label>
			<fieldset disabled={create.isPending}>
				<legend>{t("access")}</legend>
				<p>{t("accessRequired")}</p>
				{[...permissions.data].map(([service, options]) => (
					<div key={service}>
						<label className="gomtm-token-select">
							{serviceLabel(t, service)}
							<select
								aria-label={serviceLabel(t, service)}
								defaultValue="none"
								onChange={(event) => {
									const access = event.currentTarget.value;
									const selected =
										access === "read" || access === "write"
											? options.get(access)
											: undefined;
									if (service === "files" && !selected) setSelectedBuckets([]);
									setScopes((current) => {
										const rest = current.filter(
											(scope) => !scope.startsWith(`${service}:`),
										);
										return selected ? [...rest, selected] : rest;
									});
								}}
							>
								{(["none", ...options.keys()] as const).map((access) => (
									<option key={access} value={access}>
										{t(`accessLevels.${access}`)}
									</option>
								))}
							</select>
						</label>
						{service === "connections" && <p>{t("connectionsAccess")}</p>}
						{service === "files" && filesAccess && (
							<fieldset>
								<legend>{t("buckets")}</legend>
								<p>{t("bucketsHelp")}</p>
								{buckets.isPending && (
									<p role="status">{t("loadingBuckets")}</p>
								)}
								{buckets.isError && (
									<RequestError
										t={t}
										error={buckets.error}
										retry={() =>
											void (buckets.isFetchNextPageError
												? buckets.fetchNextPage()
												: buckets.refetch())
										}
									/>
								)}
								{!denied(buckets.error) &&
									choices.map((bucket) => (
										<label className="gomtm-token-check" key={bucket.id}>
											<input
												type="checkbox"
												name="buckets"
												value={bucket.id}
												checked={checked.has(bucket.id)}
												onChange={(event) => {
													const add = event.currentTarget.checked;
													setSelectedBuckets((current) =>
														add
															? [...current, bucket]
															: current.filter(({ id }) => id !== bucket.id),
													);
												}}
											/>{" "}
											{bucket.name}
										</label>
									))}
								{buckets.hasNextPage && !buckets.isError && (
									<button
										type="button"
										disabled={buckets.isFetching}
										onClick={() => void buckets.fetchNextPage()}
									>
										{t(buckets.isFetchingNextPage ? "loadingMore" : "loadMore")}
									</button>
								)}
							</fieldset>
						)}
					</div>
				))}
			</fieldset>
			<label className="gomtm-token-select">
				{t("expiration")}
				<select
					aria-label={t("expiration")}
					name="expiry"
					defaultValue="30"
					disabled={create.isPending}
				>
					{[7, 30, 90].map((days) => (
						<option key={days} value={days}>
							{t("expiresInDays", { count: days })}
						</option>
					))}
					<option value="never">{t("noExpiry")}</option>
				</select>
			</label>
			{create.isError && <p role="alert">{t("createFailed")}</p>}
			<div className="gomtm-token-actions">
				<button type="submit" disabled={disabled}>
					{t("create")}
				</button>
				{navigation("cancel")}
			</div>
		</form>
	);
}

function TokenList({ client, t, navigation }: TokenPageProps) {
	const [revoking, setRevoking] = useState<PersonalApiToken>();
	const id = useId();
	const tokens = useInfiniteQuery({
		...personalTokensListOptions(client),
		select: (data) => data.pages.flatMap((page) => page.tokens),
	});
	const revoke = useMutation({
		mutationFn: (id: string) => client.revokeToken(id),
		onSuccess: () => {
			setRevoking(undefined);
			void tokens.refetch();
		},
	});
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 60_000);
		return () => window.clearInterval(timer);
	}, []);
	const formatter = useMemo(
		() =>
			new Intl.DateTimeFormat(readClientLocale(), {
				dateStyle: "medium",
				timeStyle: "short",
			}),
		[],
	);
	const date = (value: string | null) =>
		value ? formatter.format(new Date(value)) : t("never");
	const rows = denied(tokens.error) ? undefined : tokens.data;
	return (
		<section aria-label={t("title")}>
			<div className="gomtm-token-actions">
				{navigation("create")}
				<button
					type="button"
					disabled={tokens.isFetching}
					onClick={() => void tokens.refetch()}
				>
					{t("refresh")}
				</button>
			</div>
			{tokens.isPending && <p role="status">{t("loading")}</p>}
			{tokens.isError && (
				<RequestError
					t={t}
					error={tokens.error}
					retry={() =>
						void (tokens.isFetchNextPageError
							? tokens.fetchNextPage()
							: tokens.refetch())
					}
				/>
			)}
			{rows?.length === 0 && <p>{t("empty")}</p>}
			{rows?.length ? (
				<ul aria-label={t("list")}>
					{rows.map((token) => {
						const remaining = token.expires_at
							? Date.parse(token.expires_at) - now
							: Infinity;
						const status = token.revoked_at
							? "revoked"
							: remaining <= 0
								? "expired"
								: remaining <= 7 * day
									? "expiresSoon"
									: "active";
						return (
							<li key={token.id}>
								<details>
									<summary
										aria-label={t("details", {
											name: token.name,
											prefix: token.prefix,
										})}
									>
										<strong>{token.name}</strong> · {t(status)}
										<br />
										<code>{token.prefix}…</code> · {t("lastUsed")}{" "}
										{date(token.last_used_at)}
									</summary>
									<dl>
										<dt>{t("access")}</dt>
										{token.scopes.map((scope) => {
											const [service, access, extra] = scope.split(":");
											return (
												<dd key={scope}>
													{extra === undefined &&
													(access === "read" || access === "write")
														? t("serviceAccess", {
																service: serviceLabel(t, service),
																access: t(`accessLevels.${access}`),
															})
														: scope}
												</dd>
											);
										})}
										<dt>{t("created")}</dt>
										<dd>{date(token.created_at)}</dd>
										<dt>{t("expires")}</dt>
										<dd>
											{token.expires_at
												? date(token.expires_at)
												: t("noExpiry")}
										</dd>
										{token.revoked_at && (
											<>
												<dt>{t("revokedAt")}</dt>
												<dd>{date(token.revoked_at)}</dd>
											</>
										)}
									</dl>
									{!token.revoked_at && (
										<button
											type="button"
											aria-label={t("revokeNamed", {
												name: token.name,
												prefix: token.prefix,
											})}
											onClick={() => {
												revoke.reset();
												setRevoking(token);
											}}
										>
											{t("revoke")}
										</button>
									)}
								</details>
							</li>
						);
					})}
				</ul>
			) : null}
			{rows && tokens.hasNextPage && (
				<button
					type="button"
					disabled={tokens.isFetching}
					onClick={() => void tokens.fetchNextPage()}
				>
					{t(tokens.isFetchingNextPage ? "loadingMore" : "loadMore")}
				</button>
			)}
			{revoking && rows && (
				<dialog
					ref={(node) => {
						if (node && !node.open) node.showModal();
					}}
					aria-label={t("revoke")}
					aria-describedby={id}
					onCancel={(event) => {
						event.preventDefault();
						if (!revoke.isPending) setRevoking(undefined);
					}}
				>
					<h2>{t("revoke")}</h2>
					<p id={id}>
						{t("revokeConfirm", {
							name: revoking.name,
							prefix: revoking.prefix,
						})}
					</p>
					{revoke.isError && <p role="alert">{t("revokeFailed")}</p>}
					<div className="gomtm-token-actions">
						<button
							type="button"
							disabled={revoke.isPending}
							onClick={() => setRevoking(undefined)}
						>
							{t("cancel")}
						</button>
						<button
							type="button"
							disabled={revoke.isPending}
							onClick={() => revoke.mutate(revoking.id)}
						>
							{t("revoke")}
						</button>
					</div>
				</dialog>
			)}
		</section>
	);
}

export function Tokens({
	client,
	create,
	t,
}: TokenProps & { create?: boolean }) {
	const [creating, setCreating] = useState(false);
	const navigation: TokenPageProps["navigation"] = (action) => {
		const next = action === "create";
		return create === undefined ? (
			<button type="button" onClick={() => setCreating(next)}>
				{t(action)}
			</button>
		) : (
			<a href={next ? harnessCreateTokenDestination : harnessTokensDestination}>
				{t(action)}
			</a>
		);
	};
	return (
		<div className="gomtm-tokens">
			{(create ?? creating) ? (
				<CreateToken client={client} t={t} navigation={navigation} />
			) : (
				<TokenList client={client} t={t} navigation={navigation} />
			)}
		</div>
	);
}
