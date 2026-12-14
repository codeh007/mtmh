import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import { Button, Modal } from "@deepseek-ai/dsh-client-ui-primitives/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ComponentProps, type ReactNode, useState } from "react";
import {
	harnessAccountDestination,
	harnessArchiveDestination,
	harnessCreateTokenDestination,
	harnessEnvironmentsDestination,
	harnessHome,
	harnessLogoutDestination,
	harnessOAuthAppsDestination,
	harnessSecurityDestination,
	harnessSecurityReturn,
} from "../navigation.js";
import type { AccountIdentity, AccountSettingsHost } from "../session.js";
import { AccountSettings } from "./account-settings.js";
import type {} from "./context.js";
import {
	accountSection,
	accountSections,
	developerDocsHref,
} from "./destinations.js";
import grantsCss from "./grants.css";
import * as grantsMessages from "./grants-locale.js";
import { accountTranslator, en, zh } from "./locale.js";
import menuCss from "./menu.css";
import { mountConsoleMenu, mountWorkloadMenu } from "./menu.js";
import oauthCss from "./oauth-apps.css";
import { OAuthApps } from "./oauth-apps.js";
import * as appsMessages from "./oauth-apps-locale.js";
import securityCss from "./security.css";
import { restoreSessionLink } from "./session-navigation.js";
import { readClientLocale } from "./shared.js";
import tokensCss from "./tokens.css";
import { Tokens } from "./tokens.js";
import * as tokenMessages from "./tokens-locale.js";

export type { DeveloperApi } from "./developer-api.js";
export type { ProfileApi } from "./profile-api.js";

const locale = "gomtm.account";
export const inject = ["slots", "locale", "layout"];

function DeepLink({
	path,
	title,
	children,
}: {
	path: string;
	title: string;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(true);
	const t = accountTranslator(readClientLocale(), { en, zh });
	if (!open) return null;
	return (
		<Modal
			open
			title={title}
			closeLabel={t("backToChat")}
			onClose={() => {
				setOpen(false);
				if (location.pathname + location.search === path)
					history.replaceState(history.state, "", harnessHome);
			}}
		>
			{children}
		</Modal>
	);
}

function mountSettings(
	ctx: Parameters<Parameters<Context["inject"]>[1]>[0],
	account: AccountIdentity,
) {
	const {
		developer,
		profile,
		scopes,
		archiveTitle,
		renderArchive,
		renderEnvironments,
	}: AccountSettingsHost = ctx.gomtmAccountSettings;
	const { signal } = ctx.gomtmAccountOwner;
	const queries = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	ctx.effect(() => {
		const clear = () => queries.clear();
		signal.addEventListener("abort", clear, { once: true });
		return () => {
			signal.removeEventListener("abort", clear);
			clear();
		};
	});
	const wrap = (content: ReactNode) => (
		<QueryClientProvider client={queries}>{content}</QueryClientProvider>
	);
	const t = ctx.locale.bind(locale);
	const language = () =>
		ctx.locale.getSnapshot().active.startsWith("zh") ? "zh" : "en";
	const settings = (
		text: ComponentProps<typeof AccountSettings>["t"],
		lang: "en" | "zh",
		returnedError = false,
	) => (
		<AccountSettings
			t={text}
			account={account}
			client={profile}
			signal={signal}
			grantsT={accountTranslator(lang, grantsMessages)}
			returnedError={returnedError}
		/>
	);
	const pages = {
		account: () => settings(t, language()),
		myEnvironments: () => renderEnvironments(language()),
		tokens: () => (
			<>
				<a href={developerDocsHref} target="_blank" rel="noopener">
					{t("developerDocs")}
				</a>
				<Tokens
					client={developer}
					scopes={scopes}
					t={accountTranslator(language(), tokenMessages)}
				/>
			</>
		),
		oauthApps: () => (
			<OAuthApps
				client={developer}
				t={accountTranslator(language(), appsMessages)}
			/>
		),
	};
	for (const { id, label } of [accountSection, ...accountSections]) {
		ctx.slots.inject("settings.section", () =>
			ctx.slots.register(
				{ name: "settings.section", id, label: () => t(label), locale },
				() => wrap(pages[label]()),
			),
		);
	}
	const path = location.pathname + location.search;
	const destination = harnessAccountDestination(path);
	if (!destination) return;
	ctx.slots.inject("shell.overlay", () =>
		ctx.slots.register(
			{ name: "shell.overlay", id: "gomtm-account-link" },
			() => {
				const lang = readClientLocale();
				const text = accountTranslator(lang, { en, zh });
				let title: string;
				let content: ReactNode;
				switch (destination) {
					case harnessLogoutDestination:
						title = text("logout");
						content = (
							<Button
								onClick={() =>
									void account
										.signOut()
										.catch(() => window.alert(text("logoutFailed")))
								}
							>
								{title}
							</Button>
						);
						break;
					case harnessSecurityDestination:
						title = text("account");
						content = settings(
							text,
							lang,
							harnessSecurityReturn(path) === "error",
						);
						break;
					case harnessArchiveDestination:
						title = archiveTitle[lang];
						content = renderArchive(lang);
						break;
					case harnessEnvironmentsDestination:
						title = text("myEnvironments");
						content = renderEnvironments(lang);
						break;
					case harnessOAuthAppsDestination: {
						const apps = accountTranslator(lang, appsMessages);
						title = apps("title");
						content = <OAuthApps client={developer} t={apps} />;
						break;
					}
					default: {
						const tokens = accountTranslator(lang, tokenMessages);
						const create = destination === harnessCreateTokenDestination;
						title = tokens(create ? "create" : "title");
						content = (
							<Tokens
								client={developer}
								scopes={scopes}
								create={create}
								t={tokens}
							/>
						);
					}
				}
				return wrap(
					<DeepLink path={path} title={title}>
						{content}
					</DeepLink>,
				);
			},
		),
	);
}

export function apply(ctx: Parameters<Parameters<Context["inject"]>[1]>[0]) {
	const { consoleOrigin } = document.documentElement.dataset;
	const workload = consoleOrigin && consoleOrigin !== location.origin;
	ctx.effect(() => ctx.locale.register(locale, { en, zh }));
	ctx.effect(() => {
		const style = document.createElement("style");
		style.textContent = workload
			? menuCss
			: [menuCss, securityCss, tokensCss, oauthCss, grantsCss].join("\n");
		document.head.append(style);
		return () => style.remove();
	});
	restoreSessionLink(ctx);
	if (workload) {
		mountWorkloadMenu(ctx, consoleOrigin);
		return;
	}
	ctx.inject(["gomtmIdentity", "gomtmAccountNavigation"], (scope) => {
		const account = scope.gomtmIdentity;
		mountConsoleMenu(scope, account);
		scope.inject(["gomtmAccountOwner", "gomtmAccountSettings"], (owner) =>
			mountSettings(owner, account),
		);
	});
}
