import {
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
	{ group: "myAccount", slot: "main", id: "models", label: "models" },
	{ group: "myAccount", slot: "main", id: "gomtm-routes", label: "routes" },
	{
		group: "myAccount",
		slot: "main",
		id: "gomtm-gateway-keys",
		label: "externalClients",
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
	{ group: "myAccount", slot: "main", id: "gomtm-tasks", label: "tasks" },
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

export const workloadLinks = {
	mainWorkspace: harnessHome,
	account: harnessSecurityDestination,
	models: "/harness/?panel=models",
	wallet: "/harness/?panel=billing",
	files: "/harness/?panel=gomtm-files",
	appServices: "/harness/?panel=appservices",
	connections: "/harness/?panel=connections",
	tasks: "/harness/?panel=tasks",
	tokens: harnessTokensDestination,
	oauthApps: harnessOAuthAppsDestination,
	market: "/harness/?panel=models&scope=visible",
	externalClients: "/harness/?panel=gateway-keys",
	upstreams: "/harness/?panel=upstreams",
	routes: "/harness/?panel=routes",
	logout: harnessLogoutDestination,
} as const;

export const developerDocsHref = "/openapi.json";
