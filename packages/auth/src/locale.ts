export const en = {
	access: "Access control",
	manage: "Manage sign-in and accounts for this DSH instance.",
	open: "Open account management",
};

export const zh: typeof en = {
	access: "访问控制",
	manage: "管理此 DSH 实例的登录和账户。",
	open: "打开账户管理",
};

declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		"mtmh-auth": keyof typeof en;
	}
}
