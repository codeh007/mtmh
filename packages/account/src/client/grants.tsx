import {
	mutationOptions,
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import type { createTranslator } from "use-intl/core";
import type { en } from "./grants-locale.js";
import type { ProfileApi } from "./profile-api.js";
import { codeOf, denied, readClientLocale } from "./shared.js";

type Translator = ReturnType<typeof createTranslator<typeof en>>;

export function Grants({
	client,
	t,
}: {
	client: ProfileApi;
	t: (...args: Parameters<Translator>) => string;
}) {
	const queries = useQueryClient();
	const [selectedId, setSelectedId] = useState<string>();
	const descriptionId = useId();
	const options = queryOptions({
		queryKey: ["gomtm-account", "memory-grants"],
		queryFn: ({ signal }) => client.listMemoryGrants(signal),
	});
	const grants = useQuery(options);
	const revoke = useMutation(
		mutationOptions({
			mutationFn: (id: string) => client.revokeGrant(id),
			onSuccess: () => {
				setSelectedId(undefined);
				return queries.invalidateQueries({ queryKey: options.queryKey });
			},
		}),
	);
	const items = denied(grants.error) ? undefined : grants.data?.items;
	const selected = items?.find((grant) => grant.id === selectedId);
	const formatter = useMemo(
		() =>
			new Intl.DateTimeFormat(readClientLocale(), {
				dateStyle: "medium",
				timeStyle: "short",
			}),
		[],
	);
	const errorMessage = (failure: unknown) => {
		const code = codeOf(failure);
		return t(code ? `requestError.codes.${code}` : "requestError.other");
	};
	return (
		<section aria-label={t("title")} className="gomtm-grants">
			<p>{t("description")}</p>
			<button
				type="button"
				disabled={grants.isFetching}
				onClick={() => void grants.refetch()}
			>
				{t(grants.isError ? "requestError.retry" : "refresh")}
			</button>
			{grants.isPending && <p role="status">{t("loading")}</p>}
			{grants.isError && <p role="alert">{errorMessage(grants.error)}</p>}
			{items?.length === 0 && <p>{t("empty")}</p>}
			{items?.length ? (
				<ul aria-label={t("title")}>
					{items.map((grant) => (
						<li key={grant.id}>
							<details>
								<summary>
									<strong>{grant.clientName}</strong> ·{" "}
									<code>{grant.scope}</code>
								</summary>
								<dl>
									<dt>{t("clientId")}</dt>
									<dd>
										<code>{grant.clientId}</code>
									</dd>
									<dt>{t("resource")}</dt>
									<dd>
										<code>{grant.resource}</code>
									</dd>
									<dt>{t("created")}</dt>
									<dd>
										<time dateTime={grant.createdAt}>
											{formatter.format(new Date(grant.createdAt))}
										</time>
									</dd>
								</dl>
								<button
									type="button"
									disabled={revoke.isPending}
									aria-label={t("revokeNamed", {
										scope: grant.scope,
										name: grant.clientName,
									})}
									onClick={() => {
										revoke.reset();
										setSelectedId(grant.id);
									}}
								>
									{t("revoke")}
								</button>
							</details>
						</li>
					))}
				</ul>
			) : null}
			{selected && (
				<dialog
					aria-label={t("revoke")}
					aria-describedby={descriptionId}
					ref={(node) => {
						if (node && !node.open) node.showModal();
					}}
					onCancel={(event) => {
						event.preventDefault();
						if (!revoke.isPending) setSelectedId(undefined);
					}}
				>
					<p id={descriptionId}>
						{t("revokeConfirm", {
							scope: selected.scope,
							name: selected.clientName,
						})}
					</p>
					{revoke.isError && <p role="alert">{errorMessage(revoke.error)}</p>}
					<button
						type="button"
						disabled={revoke.isPending}
						onClick={() => setSelectedId(undefined)}
					>
						{t("cancel")}
					</button>{" "}
					<button
						type="button"
						disabled={revoke.isPending}
						onClick={() => revoke.mutate(selected.id)}
					>
						{t("revoke")}
					</button>
				</dialog>
			)}
		</section>
	);
}
