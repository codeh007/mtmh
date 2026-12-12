import type { PropsLocale } from "@deepseek-ai/dsh-client-ui-slots/client";
import type { ConnectionResult } from "./navigation.js";

export type { ConnectionResult } from "./navigation.js";

export const locale = "gomtm.connections";
export type Text = PropsLocale<typeof locale>;
const enResults = {
	connection_state_invalid:
		"The return from GitHub could not be verified. Start again from this page.",
	github_authorization_failed:
		"GitHub authorization did not complete. Try connecting again.",
	github_app_not_configured:
		"Ask your administrator to configure the GitHub App before connecting.",
	github_unavailable: "GitHub is unavailable. Try again later.",
	dependency_failed: "The connection service is unavailable. Try again later.",
	unauthenticated: "Your session expired. Sign in again.",
	failed: "GitHub authorization failed. Try connecting again.",
} satisfies Record<ConnectionResult, string>;

export const en = {
	title: "App connections",
	back: "Back to conversation",
	connect: "Connect GitHub",
	manage: "Install on GitHub or change repository access",
	disconnect: "Disconnect",
	confirm: "Disconnect {name}? Scripts using this connection will lose access.",
	cancel: "Cancel",
	loading: "Loading connections",
	empty: "No accounts connected yet.",
	accountId: "GitHub account ID: {id}",
	more: "Load more",
	retry: "Retry",
	loadFailed: "Could not load the connection.",
	disconnectFailed: "Could not disconnect this account.",
	...enResults,
	denied: "Reopen the workspace to check your access.",
	reopen: "Reopen workspace",
};
export const zh: typeof en = {
	title: "应用连接",
	back: "返回对话",
	connect: "连接 GitHub",
	manage: "在 GitHub 安装或调整仓库",
	disconnect: "断开",
	confirm: "断开与 {name} 的连接？使用此连接的脚本将失去访问权限。",
	cancel: "取消",
	loading: "正在加载连接",
	empty: "尚未连接任何账号。",
	accountId: "GitHub 账号 ID：{id}",
	more: "加载更多",
	retry: "重试",
	loadFailed: "无法加载连接。",
	disconnectFailed: "无法断开此账号。",
	connection_state_invalid: "无法验证 GitHub 回调，请从此页重新连接。",
	github_authorization_failed: "GitHub 授权未完成，请重新连接。",
	github_app_not_configured: "请联系管理员配置 GitHub App 后再连接。",
	github_unavailable: "GitHub 暂时不可用，请稍后再试。",
	dependency_failed: "应用连接服务暂时不可用，请稍后再试。",
	unauthenticated: "登录已过期，请重新登录。",
	failed: "GitHub 授权失败，请重新连接。",
	denied: "请重新打开工作台以验证权限。",
	reopen: "重新打开工作台",
};
declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		"gomtm.connections": keyof typeof en;
	}
}
