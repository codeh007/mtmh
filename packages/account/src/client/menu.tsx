import type { Context, RegistryService } from "@deepseek-ai/cordis";
import { brandString } from "@deepseek-ai/dsh-brand";
import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import {
	closeTopModal,
	IconUserOutlineRegular,
	Menu,
	Toast,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-settings/client";
import type {} from "@deepseek-ai/dsh-client-ui-settings-models/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar/client";
import type {
	HostObservable,
	InjectFace,
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import { type ComponentProps, useState } from "react";
import type { AccountIdentity } from "../session.js";
import {
	accountMenuDestinations,
	accountSection,
	developerDocsHref,
	modelLinks,
	workloadLinks,
} from "./destinations.js";

type Inject = RegistryService["inject"];
type Scope = Context & Parameters<Parameters<Inject>[1]>[0];

declare module "@deepseek-ai/cordis" {
	interface Context {
		inject(
			deps: Parameters<Inject>[0],
			callback: (ctx: Scope) => void,
		): ReturnType<Inject>;
	}
}

const locale = "gomtm.account";
const workloadLinksById = new Map<string, string>(
	Object.entries(workloadLinks),
);

type Destination = (typeof accountMenuDestinations)[number];
type SlotIds = ReadonlySet<string | undefined>;
type AccountOperations = {
	hooks: {
		account: AccountIdentity;
		panels: HostObservable<SlotIds>;
		sections: HostObservable<SlotIds>;
	};
	openDestination: (
		destination: Destination,
		openSettings: (section: string) => void,
	) => void;
	openWorkspace?: () => void;
	retry: () => void;
	logout: () => Promise<void>;
};
type AccountProps = PropsLocale<typeof locale> & InjectFace<AccountOperations>;

function requiresAdmin({ group }: Destination) {
	return group === "dailyManagement" || group === "systemSettings";
}

function isVisible(
	item: Destination,
	role: "member" | "admin" | undefined,
	panels: SlotIds,
	sections: SlotIds,
) {
	return (
		role !== undefined &&
		(!requiresAdmin(item) || role === "admin") &&
		(item.slot === "main" ? panels : sections).has(item.id)
	);
}

function AccountMenu({
	wide,
	openSettings,
	settingsShortcut,
	openDestination,
	openWorkspace,
	useAccount,
	usePanels,
	useSections,
	t,
	retry,
	logout,
}: PropsRuntime<"settings.launcher"> & AccountProps) {
	const state = useAccount(
		(value: ReturnType<AccountIdentity["getSnapshot"]>) => value,
	);
	const user = state.phase === "ready" ? state.session.user : null;
	const panels = usePanels((ids: SlotIds) => ids);
	const sections = useSections((ids: SlotIds) => ids);
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const name = user?.displayName || user?.email;
	const identityLabel =
		user?.email || t(state.phase === "unavailable" ? "unavailable" : "loading");
	const visible = accountMenuDestinations.filter((item) =>
		isVisible(item, user?.role, panels, sections),
	);
	const rows = (group: Destination["group"]) =>
		visible
			.filter((item) => item.group === group)
			.map(({ id, label }) => ({ id, label: t(label) }));
	const developer = [
		...rows("developer"),
		{ id: "developerDocs", label: t("developerDocs") },
	];
	const siteAdministration = (
		["dailyManagement", "systemSettings"] as const
	).flatMap((group) => {
		const items = rows(group);
		return items.length
			? [{ type: "label" as const, id: group, text: t(group) }, ...items]
			: [];
	});
	return (
		<div className="gomtm-account-launcher">
			<Menu
				portal
				side="top"
				open={open}
				className="gomtm-account-anchor"
				onClose={() => setOpen(false)}
				anchor={
					<button
						type="button"
						className="gomtm-account-trigger"
						data-wide={wide}
						aria-label={t("menu")}
						title={name || t("menu")}
						aria-haspopup="menu"
						aria-expanded={open}
						onClick={() => setOpen(!open)}
					>
						<span className="gomtm-account-avatar" aria-hidden="true">
							{user ? (
								name?.trim().charAt(0).toUpperCase()
							) : (
								<IconUserOutlineRegular size={16} />
							)}
						</span>
						{wide && (
							<span className="gomtm-account-name">
								{name || identityLabel}
							</span>
						)}
					</button>
				}
				submenuBackLabel={t("back")}
				items={[
					{ type: "label", id: "identity", text: identityLabel },
					...(user
						? [
								{
									id: "myAccount",
									label: t("myAccount"),
									submenu: rows("myAccount"),
								},
								...(openWorkspace
									? [{ id: "openInstance", label: t("openInstance") }]
									: []),
							]
						: []),
					{
						id: "preferences",
						label: t("preferences"),
						shortcut: settingsShortcut,
					},
					{ id: "developer", label: t("developer"), submenu: developer },
					...(siteAdministration.length
						? [
								{
									id: "siteAdministration",
									label: t("siteAdministration"),
									submenu: siteAdministration,
								},
							]
						: []),
					...(state.phase === "unavailable"
						? [{ id: "retry", label: t("retry") }]
						: []),
				]}
				footer={
					user
						? [
								{
									id: "logout",
									label: t("logout"),
									danger: true,
									disabled: busy,
								},
							]
						: []
				}
				onSelect={(id) => {
					setOpen(false);
					const destination = visible.find((entry) => entry.id === id);
					if (destination) openDestination(destination, openSettings);
					else if (id === "openInstance") openWorkspace?.();
					else if (id === "developerDocs")
						window.open(developerDocsHref, "_blank", "noopener");
					else if (id === "preferences") openSettings();
					else if (id === "retry") retry();
					else if (id === "logout") {
						setFailed(false);
						setBusy(true);
						void logout()
							.catch(() => setFailed(true))
							.finally(() => setBusy(false));
					}
				}}
			/>
			{failed && (
				<Toast text={t("logoutFailed")} onDone={() => setFailed(false)} />
			)}
		</div>
	);
}

function WorkloadAccountMenu({
	wide,
	t,
	consoleOrigin,
}: PropsRuntime<"sidebar.footer.action"> &
	PropsLocale<typeof locale> & { consoleOrigin: string }) {
	const [open, setOpen] = useState(false);
	const items = (group: Destination["group"]) =>
		accountMenuDestinations.flatMap(({ group: parent, label }) =>
			parent === group && workloadLinksById.has(label)
				? [{ id: label, label: t(label) }]
				: [],
		);
	return (
		<div className="gomtm-account-launcher">
			<Menu
				portal
				side="top"
				open={open}
				onClose={() => setOpen(false)}
				className="gomtm-account-anchor"
				anchor={
					<button
						type="button"
						className="gomtm-account-trigger"
						data-wide={wide}
						aria-label={t("menu")}
						aria-haspopup="menu"
						aria-expanded={open}
						onClick={() => setOpen(!open)}
					>
						<IconUserOutlineRegular size={16} />
						{wide && t("myAccount")}
					</button>
				}
				submenuBackLabel={t("back")}
				items={[
					{ id: "mainWorkspace", label: t("mainWorkspace") },
					{
						id: "myAccount",
						label: t("myAccount"),
						submenu: items("myAccount"),
					},
					{
						id: "developer",
						label: t("developer"),
						submenu: [
							...items("developer"),
							...(
								["market", "externalClients", "upstreams", "routes"] as const
							).map((id) => ({ id, label: t(id) })),
						],
					},
				]}
				footer={[{ id: "logout", label: t("logout"), danger: true }]}
				onSelect={(id) => {
					setOpen(false);
					const href = workloadLinksById.get(id);
					if (href) location.assign(new URL(href, consoleOrigin));
				}}
			/>
		</div>
	);
}

function ModelLink({
	href,
	...props
}: Omit<ComponentProps<"a">, "href" | "onClick"> & { href: string }) {
	return (
		<a
			{...props}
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
				closeTopModal(event.currentTarget.ownerDocument);
				event.preventDefault();
				history.pushState(history.state, "", href);
				window.dispatchEvent(
					new PopStateEvent("popstate", { state: history.state }),
				);
			}}
		/>
	);
}

export function mountConsoleMenu(ctx: Context, account: AccountIdentity): void {
	const registeredIds = (
		slot: Destination["slot"],
	): HostObservable<SlotIds> => {
		let version = -1;
		let ids: SlotIds = new Set();
		return {
			getSnapshot() {
				const current = ctx.slots.getVersion(slot);
				if (current !== version) {
					ids = new Set(
						ctx.slots
							.entriesOfSlot(slot)
							.map(({ options }) =>
								slot === "main" ? options.key : options.id,
							),
					);
					version = current;
				}
				return ids;
			},
			subscribe: (listener: () => void) => ctx.slots.subscribe(slot, listener),
		};
	};
	const panels = registeredIds("main");
	const sections = registeredIds("settings.section");
	const operations: AccountOperations = {
		hooks: { account, panels, sections },
		openDestination(item, openSettings) {
			const state = account.getSnapshot();
			const user = state.phase === "ready" ? state.session.user : null;
			if (
				user?.phase !== "registered" ||
				!isVisible(
					item,
					user.role,
					panels.getSnapshot(),
					sections.getSnapshot(),
				)
			)
				return;
			if (item.slot === "main")
				ctx.layout.selectPanel(brandString<MainPanelId>(item.id));
			else openSettings(item.id);
		},
		openWorkspace: ctx.gomtmAccountNavigation?.openWorkspace,
		retry: () => void account.refresh(),
		logout: () => account.signOut(),
	};
	ctx.inject(["gomtmAccountOwner"], (child) => {
		child.slots.inject("settings.models.footer", () =>
			child.slots.register(
				{ name: "settings.models.footer", id: "gomtm-model-links", locale },
				({ t }) => (
					<nav className="gomtm-model-links" aria-label={t("models")}>
						<ModelLink href={modelLinks.market}>{t("market")}</ModelLink>
						<ModelLink href={modelLinks.myModels}>{t("myModels")}</ModelLink>
						<div>
							<ModelLink
								href={modelLinks.externalClients}
								aria-describedby="gomtm-external-clients-help"
							>
								{t("externalClients")}
							</ModelLink>
							<small id="gomtm-external-clients-help">
								{t("externalClientsHelp")}
							</small>
						</div>
						<details>
							<summary>{t("advanced")}</summary>
							<ModelLink href={modelLinks.upstreams}>
								{t("upstreams")}
							</ModelLink>
							<ModelLink href={modelLinks.routes}>{t("routes")}</ModelLink>
						</details>
					</nav>
				),
			),
		);
	});
	ctx.slots.inject("settings.launcher", () =>
		ctx.slots.register(
			{ name: "settings.launcher", locale, inject: () => operations },
			AccountMenu,
		),
	);
}

export function mountWorkloadMenu(ctx: Context, consoleOrigin: string): void {
	ctx.slots.inject("sidebar.footer.action", () =>
		ctx.slots.register(
			{ name: "sidebar.footer.action", id: accountSection.id, locale },
			(props) => (
				<WorkloadAccountMenu {...props} consoleOrigin={consoleOrigin} />
			),
		),
	);
}
