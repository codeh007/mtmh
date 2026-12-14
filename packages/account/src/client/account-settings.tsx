import {
	Button,
	Input,
	Tag,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import { mutationOptions, useMutation } from "@tanstack/react-query";
import {
	type ComponentProps,
	useId,
	useState,
	useSyncExternalStore,
} from "react";
import type { AccountIdentity } from "../session.js";
import { Grants } from "./grants.js";
import { Security, type SecurityProps } from "./security.js";

export function AccountSettings({
	account,
	t,
	grantsT,
	client,
	signal,
	returnedError = false,
}: SecurityProps & {
	account: AccountIdentity;
	grantsT: ComponentProps<typeof Grants>["t"];
	signal: AbortSignal;
	returnedError?: boolean;
}) {
	const state = useSyncExternalStore(account.subscribe, account.getSnapshot);
	const user = state.phase === "ready" ? state.session.user : null;
	const id = useId();
	const [draft, setDraft] = useState<string>();
	const [grantsOpen, setGrantsOpen] = useState(false);
	const save = useMutation(
		mutationOptions({
			mutationFn: (displayName: string) => client.updateProfile(displayName),
			onSuccess: async () => {
				await account.profileChanged();
				setDraft(undefined);
			},
		}),
	);
	if (!user || signal.aborted) return null;
	const value = draft ?? user.displayName ?? "";
	const trimmed = value.trim();
	return (
		<section className="gomtm-account-settings" aria-label={t("account")}>
			<div className="gomtm-account-row">
				<strong>{user.email}</strong>
				<Tag>{t(user.role)}</Tag>
				<Tag>{t(user.emailVerified ? "verified" : "unverified")}</Tag>
			</div>
			<form
				className="gomtm-account-form"
				aria-busy={save.isPending}
				onSubmit={(event) => {
					event.preventDefault();
					if (trimmed && trimmed !== user.displayName && !save.isPending)
						save.mutate(trimmed);
				}}
			>
				<label htmlFor={id}>{t("displayName")}</label>
				<div className="gomtm-account-row">
					<Input
						id={id}
						autoComplete="nickname"
						value={value}
						maxLength={80}
						required
						disabled={save.isPending}
						onChange={(event) => {
							setDraft(event.target.value);
							save.reset();
						}}
					/>
					<Button
						type="submit"
						variant="primary"
						disabled={
							!trimmed || trimmed === user.displayName || save.isPending
						}
					>
						{t("save")}
					</Button>
				</div>
				{save.isSuccess && <span role="status">{t("saved")}</span>}
				{save.isError && <span role="alert">{t("saveFailed")}</span>}
			</form>
			<Security
				t={t}
				client={client}
				user={user}
				refresh={account.profileChanged}
				signal={signal}
				returnedError={returnedError}
			/>
			<details onToggle={(event) => setGrantsOpen(event.currentTarget.open)}>
				<summary>{grantsT("title")}</summary>
				{grantsOpen && <Grants client={client} t={grantsT} />}
			</details>
		</section>
	);
}
