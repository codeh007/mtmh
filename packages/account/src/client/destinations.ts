import { tasksHref, tasksPanel } from "mtm-ui-tasks/navigation";
import {
	harnessEnvironmentsDestination,
	harnessHome,
	harnessLogoutDestination,
	harnessOAuthAppsDestination,
	harnessSecurityDestination,
	harnessTokensDestination,
} from "../navigation.js";

export const accountSection = {
	group: "myAccount",
	slot: "settings.section",
	id: "gomtm-account",
	label: "account",
} as const;
export const accountSections = [
	{
		group: "myAccount",
		slot: "settings.section",
		id: "gomtm-environments",
		label: "myEnvironments",
	},
	{
		group: "developer",
		slot: "settings.section",
		id: "gomtm-tokens",
		label: "tokens",
	},
	{
		group: "developer",
		slot: "settings.section",
		id: "gomtm-oauth-apps",
		label: "oauthApps",
	},
] as const;

export const accountMenuDestinations = [
	accountSection,
	{
		group: "myAccount",
		slot: "settings.section",
		id: "models",
		label: "models",
	},
	{ group: "myAccount", slot: "main", id: "gomtm-billing", label: "wallet" },
	{ group: "myAccount", slot: "main", id: "gomtm-files", label: "files" },
	{
		group: "myAccount",
		slot: "main",
		id: "gomtm-appservices",
		label: "appServices",
	},
	{ group: "myAccount", slot: "main", id: "connections", label: "connections" },
	{ group: "myAccount", slot: "main", id: tasksPanel, label: "tasks" },
	...accountSections,
	{ group: "dailyManagement", slot: "main", id: "gomtm-admin", label: "users" },
	{
		group: "dailyManagement",
		slot: "main",
		id: "gomtm-admin-dashboard",
		label: "dashboard",
	},
	{
		group: "dailyManagement",
		slot: "main",
		id: "gomtm-redemption-codes",
		label: "redemptionCodes",
	},
	{
		group: "systemSettings",
		slot: "main",
		id: "gomtm-admin-environments",
		label: "environments",
	},
	{
		group: "systemSettings",
		slot: "main",
		id: "gomtm-identity",
		label: "identity",
	},
	{
		group: "systemSettings",
		slot: "main",
		id: "gomtm-github-app",
		label: "githubApp",
	},
	{
		group: "systemSettings",
		slot: "main",
		id: "gomtm-gateway",
		label: "gateway",
	},
	{
		group: "systemSettings",
		slot: "main",
		id: "gomtm-file-storage",
		label: "fileStorage",
	},
	{
		group: "systemSettings",
		slot: "main",
		id: "gomtm-credit-display",
		label: "creditDisplay",
	},
	{ group: "systemSettings", slot: "main", id: "gomtm-apps", label: "apps" },
] as const;

export const modelLinks = {
	market: "/harness/?panel=market",
	myModels: "/harness/?panel=market&scope=mine",
	externalClients: "/harness/?panel=gateway-keys",
	upstreams: "/harness/?panel=upstreams",
	routes: "/harness/?panel=routes",
} as const;

export const workloadLinks = {
	mainWorkspace: harnessHome,
	account: harnessSecurityDestination,
	myEnvironments: harnessEnvironmentsDestination,
	wallet: "/harness/?panel=billing",
	files: "/harness/?panel=gomtm-files",
	appServices: "/harness/?panel=appservices",
	connections: "/harness/?panel=connections",
	tasks: tasksHref(),
	tokens: harnessTokensDestination,
	oauthApps: harnessOAuthAppsDestination,
	market: modelLinks.market,
	externalClients: modelLinks.externalClients,
	upstreams: modelLinks.upstreams,
	routes: modelLinks.routes,
	logout: harnessLogoutDestination,
} as const;

export const developerDocsHref = "/docs/";
