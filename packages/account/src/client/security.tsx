import {
	Button,
	Input,
	Modal,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import {
	mutationOptions,
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { errorCode } from "mtmh-worker-client";
import { useId, useState } from "react";
import type { AccountIdentity, AccountUser } from "../session.js";
import type { en } from "./locale.js";
import {
	type ProfileApi,
	type SocialProvider,
	socialAuthorizationUrl,
} from "./profile-api.js";
import { denied } from "./shared.js";

export type SecurityProps = {
	t: (key: keyof typeof en, args?: { provider: string }) => string;
	client: ProfileApi;
};

function EmailVerification({
	t,
	client,
	user,
	refresh,
	close,
}: SecurityProps & {
	user: AccountUser;
	refresh: AccountIdentity["profileChanged"];
	close: () => void;
}) {
	const [sent, setSent] = useState(false);
	const id = useId();
	const verification = useMutation(
		mutationOptions({
			mutationFn: (body: Parameters<ProfileApi["verifyEmail"]>[0]) =>
				client.verifyEmail(body),
			gcTime: 0,
			networkMode: "always",
			onSuccess: async (_, body) => {
				if (body.action === "send") setSent(true);
				else {
					await refresh();
					close();
				}
			},
		}),
	);
	return (
		<Modal
			open
			title={t("verifyEmail")}
			description={user.email}
			closeLabel={t("close")}
			onClose={() => {
				if (!verification.isPending) close();
			}}
		>
			<div className="gomtm-account-form">
				<Button
					type="button"
					variant="outline"
					data-modal-autofocus
					disabled={verification.isPending}
					onClick={() => verification.mutate({ action: "send" })}
				>
					{t(sent ? "resendCode" : "sendCode")}
				</Button>
				{sent && <p role="status">{t("checkInbox")}</p>}
				<form
					className="gomtm-account-form"
					action={(data) =>
						verification.mutate({
							action: "verify",
							code: String(data.get("code")),
						})
					}
				>
					<label htmlFor={id}>{t("verificationCode")}</label>
					<Input
						id={id}
						name="code"
						autoComplete="one-time-code"
						inputMode="numeric"
						pattern="[0-9]{6}"
						maxLength={6}
						required
						disabled={verification.isPending}
					/>
					<Button
						type="submit"
						variant="primary"
						disabled={verification.isPending}
					>
						{t("verifyEmail")}
					</Button>
				</form>
				{verification.isError && <p role="alert">{t("emailFailed")}</p>}
			</div>
		</Modal>
	);
}

const passwordFields = [
	"currentPassword",
	"newPassword",
	"confirmPassword",
] as const;
const emptyPasswords = {
	currentPassword: "",
	newPassword: "",
	confirmPassword: "",
};

function Password({
	t,
	client,
	close,
	updated,
}: SecurityProps & { close: () => void; updated: () => void }) {
	const id = useId();
	const [passwords, setPasswords] = useState(emptyPasswords);
	const [status, setStatus] = useState<
		"saving" | "passwordMismatch" | "passwordFailed"
	>();
	return (
		<Modal
			open
			title={t("updatePassword")}
			description={t("revokeOthers")}
			closeLabel={t("close")}
			onClose={() => {
				if (status !== "saving") close();
			}}
		>
			<form
				className="gomtm-account-form"
				action={async () => {
					const {
						currentPassword,
						newPassword: password,
						confirmPassword,
					} = passwords;
					if (password !== confirmPassword)
						return setStatus("passwordMismatch");
					setStatus("saving");
					try {
						await client.updatePassword({ currentPassword, password });
						updated();
					} catch {
						setStatus("passwordFailed");
					}
				}}
			>
				{passwordFields.map((field) => (
					<div className="gomtm-account-form" key={field}>
						<label htmlFor={`${id}-${field}`}>{t(field)}</label>
						<Input
							data-modal-autofocus={field === "currentPassword" || undefined}
							id={`${id}-${field}`}
							name={field}
							type="password"
							autoComplete={
								field === "currentPassword"
									? "current-password"
									: "new-password"
							}
							required
							maxLength={4096}
							disabled={status === "saving"}
							value={passwords[field]}
							onChange={(event) => {
								setPasswords({ ...passwords, [field]: event.target.value });
								setStatus(undefined);
							}}
						/>
					</div>
				))}
				<Button type="submit" variant="primary" disabled={status === "saving"}>
					{t("updatePassword")}
				</Button>
				{(status === "passwordMismatch" || status === "passwordFailed") && (
					<p role="alert">{t(status)}</p>
				)}
			</form>
		</Modal>
	);
}

function SocialAccounts({
	t,
	client,
	verified,
	returnedError,
	signal,
}: SecurityProps & {
	verified: boolean;
	returnedError: boolean;
	signal: AbortSignal;
}) {
	const [attempted, setAttempted] = useState(false);
	const showReturnError = returnedError && !attempted;
	const queries = useQueryClient();
	const options = queryOptions({
		queryKey: ["gomtm-account", "social"],
		queryFn: ({ signal }) => client.listSocialAccounts(signal),
	});
	const list = useQuery(options);
	const link = useMutation(
		mutationOptions({
			async mutationFn(provider: SocialProvider) {
				const { redirectUrl } = await client.linkAccount(provider);
				return socialAuthorizationUrl(provider, redirectUrl);
			},
			gcTime: 0,
		}),
	);
	const unlink = useMutation(
		mutationOptions({
			mutationFn: (provider: SocialProvider) => client.unlinkAccount(provider),
			onSuccess: () =>
				queries.invalidateQueries({ queryKey: options.queryKey }),
		}),
	);
	const busy = link.isPending || unlink.isPending;
	const providers = denied(list.error)
		? undefined
		: list.data?.providers.filter(({ enabled, linked }) => enabled || linked);
	if (!list.isError && !showReturnError && providers?.length === 0) return null;
	return (
		<section aria-label={t("socialAccounts")}>
			<h2>{t("socialAccounts")}</h2>
			{!verified && <p>{t("verifyFirst")}</p>}
			{list.isPending && <p role="status">{t("loadingProviders")}</p>}
			{(showReturnError || link.isError || unlink.isError || list.isError) && (
				<p role="alert">
					{t(
						errorCode(unlink.error) === "social_last_sign_in_method"
							? "lastMethod"
							: "socialFailed",
					)}
				</p>
			)}
			{list.isError && (
				<Button
					type="button"
					variant="outline"
					disabled={list.isFetching}
					onClick={() => void list.refetch()}
				>
					{t("retry")}
				</Button>
			)}
			{providers?.map(({ provider, enabled, linked }) => (
				<div className="gomtm-account-row" key={provider}>
					<strong>{t(provider)}</strong>
					<span>
						{t(!enabled ? "disabledLinked" : linked ? "linked" : "unlinked")}
					</span>
					<Button
						variant="outline"
						type="button"
						disabled={busy || (!linked && !verified)}
						onClick={() => {
							setAttempted(true);
							link.reset();
							unlink.reset();
							if (linked) unlink.mutate(provider);
							else
								link.mutate(provider, {
									onSuccess: (redirectUrl) => {
										if (!signal.aborted) window.location.assign(redirectUrl);
									},
								});
						}}
					>
						{t(linked ? "unlink" : "link", { provider: t(provider) })}
					</Button>
				</div>
			))}
		</section>
	);
}

export function Security({
	t,
	client,
	user,
	refresh,
	signal,
	returnedError,
}: SecurityProps & {
	user: AccountUser;
	refresh: AccountIdentity["profileChanged"];
	signal: AbortSignal;
	returnedError: boolean;
}) {
	const [action, setAction] = useState<
		"email" | "password" | "passwordUpdated" | null
	>(null);
	const close = () => setAction(null);
	return (
		<>
			<div className="gomtm-account-row">
				<Button
					type="button"
					variant="outline"
					aria-haspopup="dialog"
					onClick={() => setAction("password")}
				>
					{t("updatePassword")}
				</Button>
				{!user.emailVerified && (
					<Button
						type="button"
						variant="outline"
						aria-haspopup="dialog"
						onClick={() => setAction("email")}
					>
						{t("verifyEmail")}
					</Button>
				)}
			</div>
			{action === "passwordUpdated" && (
				<p role="status">{t("passwordUpdated")}</p>
			)}
			{action === "password" && (
				<Password
					t={t}
					client={client}
					close={close}
					updated={() => setAction("passwordUpdated")}
				/>
			)}
			{action === "email" && !user.emailVerified && (
				<EmailVerification
					t={t}
					client={client}
					user={user}
					refresh={refresh}
					close={close}
				/>
			)}
			<SocialAccounts
				t={t}
				client={client}
				signal={signal}
				verified={user.emailVerified}
				returnedError={returnedError}
			/>
		</>
	);
}
