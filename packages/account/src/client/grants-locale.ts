import { en as enErrors, zh as zhErrors } from "./errors-locale.js";
export const en = {
	title: "Authorized apps",
	description:
		"Apps you’ve authorized to search your saved memories through MCP.",
	loading: "Loading authorized apps",
	empty: "No authorized apps.",
	revoke: "Revoke access",
	revokeNamed: "Revoke {scope} for {name}",
	clientId: "Client ID",
	resource: "Resource address",
	created: "Created",
	cancel: "Cancel",
	refresh: "Refresh",
	requestError: enErrors,
	revokeConfirm:
		"Revoke {scope} for {name}? The app will need your approval to get new tokens. Existing access tokens work until they expire.",
};

export const zh: typeof en = {
	title: "已授权应用",
	description: "你已授权这些应用通过 MCP 搜索你保存的记忆。",
	loading: "正在加载已授权的应用",
	empty: "暂无已授权应用。",
	revoke: "撤销授权",
	revokeNamed: "撤销 {name} 的 {scope} 权限",
	clientId: "客户端 ID",
	resource: "资源地址",
	created: "创建时间",
	cancel: "取消",
	refresh: "刷新",
	requestError: zhErrors,
	revokeConfirm:
		"撤销 {name} 的 {scope} 授权？应用需要你重新授权才能获取新令牌。已签发的访问令牌在到期前仍然有效。",
};
