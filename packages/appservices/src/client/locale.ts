import type { PropsLocale } from "@deepseek-ai/dsh-client-ui-slots/client";

export const ns = "gomtm.appservices";
const en = {
	title: "App services",
	back: "Back to conversation",
	instances: "My instances",
	loading: "Loading instance records",
	loadingHosts: "Loading available hosts",
	empty: "No instance records on this page.",
	noHosts:
		"No available hosts. You can still view and stop existing instances.",
	create: "Create instance",
	name: "Instance name",
	older: "Older instances",
	newest: "Newest instances",
	backToInstances: "Back to my instances",
	record: "Instance record",
	id: "Instance ID",
	host: "Host",
	createdAt: "Created",
	operations: "Instance actions",
	diskLifetime:
		"Stopping the instance erases its workspace files. This also happens when the instance stops after inactivity.",
	start: "Start",
	stop: "Stop",
	starting: "Starting…",
	stopping: "Stopping…",
	startReady: "The instance was ready after this start request.",
	deleteInstanceConfirm:
		"This stops the instance and permanently deletes its record and workspace files.",
	stopDone: "This stop request completed.",
	status: "Status",
	refreshStatus: "Refresh instance status",
	ready: "Ready",
	stopped: "Stopped",
	transitioning: "Transitioning",
	unavailable: "Unavailable",
	textFile: "Text file",
	filePath: "File path",
	text: "Text",
	writeFile: "Write file",
	readFile: "Read file",
	deleteFile: "Delete file",
	deleteConfirm: "Delete {path} from this instance?",
	fileRead: "Read {path}.",
	fileWritten: "Wrote {path}.",
	fileDeleted: "Deleted {path}.",
	denied: "Your session changed. Reopen app services.",
	reload: "Reload",
	requestFailed: "The request could not be completed. Try again.",
	retry: "Retry",
	cancel: "Cancel",
	delete: "Delete",
	requestError: "Request failed",
	refresh: "Refresh",
	deleteNamed: "Delete {name}",
	"error.unauthenticated": "Session expired. Sign in again.",
	"error.forbidden": "Permission denied.",
	"error.insufficient_scope": "You do not have permission for this request.",
	"error.origin_not_allowed": "Requests from this origin are not allowed.",
	"error.identity_unavailable":
		"The gateway identity service is unavailable. Try again.",
	"error.invalid_request": "Invalid values.",
	"error.operation_not_implemented":
		"This feature is not available on this deployment yet.",
	"error.capacity_exhausted":
		"Running capacity is full. Stop an instance or try again later.",
	"error.lifecycle_outcome_unknown":
		"The outcome is unknown. Retry the same operation to confirm.",
	"error.instance_not_found": "This Harness instance could not be found.",
	"error.instance_stopped": "Start this instance before accessing its files.",
	"error.instance_unavailable": "The instance could not be reached. Try again.",
	"error.file_not_found": "No file exists at this path.",
	"error.file_access_denied": "Access to this file path was denied.",
	"error.not_regular_file":
		"Choose a regular file rather than a directory or special file.",
	"error.file_too_large": "The file exceeds the 8 MiB limit.",
	"error.invalid_text_file": "This editor can only read UTF-8 text files.",
	"error.host_unavailable":
		"This host is disabled. Reload the available hosts.",
	"error.not_found": "Item not found. Reload.",
};
const zh: typeof en = {
	title: "应用服务",
	back: "返回对话",
	instances: "我的实例",
	loading: "正在加载实例登记信息",
	loadingHosts: "正在加载可用主机",
	empty: "本页暂无实例。",
	noHosts: "暂无可用主机。仍可查看和停止已有实例。",
	create: "创建实例",
	name: "实例名称",
	older: "较早的实例",
	newest: "最新实例",
	backToInstances: "返回我的实例",
	record: "实例登记信息",
	id: "实例 ID",
	host: "主机",
	createdAt: "创建时间",
	operations: "实例操作",
	diskLifetime: "手动停止实例或实例因闲置自动停止时，工作区文件都会被清除。",
	start: "启动",
	stop: "停止",
	starting: "正在启动…",
	stopping: "正在停止…",
	startReady: "本次启动已就绪。",
	deleteInstanceConfirm: "此操作将停止实例，并永久删除实例记录和工作区文件。",
	stopDone: "本次停止操作已完成。",
	status: "状态",
	refreshStatus: "刷新实例状态",
	ready: "就绪",
	stopped: "已停止",
	transitioning: "正在切换",
	unavailable: "不可用",
	textFile: "文本文件",
	filePath: "文件路径",
	text: "文本内容",
	writeFile: "写入文件",
	readFile: "读取文件",
	deleteFile: "删除文件",
	deleteConfirm: "确定从此实例删除 {path} 吗？",
	fileRead: "已读取 {path}。",
	fileWritten: "已写入 {path}。",
	fileDeleted: "已删除 {path}。",
	denied: "账号状态已更改，请重新打开应用服务。",
	reload: "重新加载",
	requestFailed: "请求未能完成，请重试。",
	retry: "重试",
	cancel: "取消",
	delete: "删除",
	requestError: "请求失败",
	refresh: "刷新",
	deleteNamed: "删除 {name}",
	"error.unauthenticated": "会话已过期，请重新登录。",
	"error.forbidden": "没有权限。",
	"error.insufficient_scope": "没有权限执行此请求。",
	"error.origin_not_allowed": "不允许来自此来源的请求。",
	"error.identity_unavailable": "网关身份服务暂时不可用，请重试。",
	"error.invalid_request": "输入值无效。",
	"error.operation_not_implemented": "当前部署尚未提供此功能。",
	"error.capacity_exhausted": "运行容量已满，请停止一个实例或稍后再试。",
	"error.lifecycle_outcome_unknown": "操作结果未知，请重试同一操作以确认。",
	"error.instance_not_found": "找不到此 Harness 实例。",
	"error.instance_stopped": "请先启动实例，再访问文件。",
	"error.instance_unavailable": "暂时无法连接实例，请重试。",
	"error.file_not_found": "此路径下没有文件。",
	"error.file_access_denied": "无权访问此文件路径。",
	"error.not_regular_file": "请选择普通文件，不能选择目录或特殊文件。",
	"error.file_too_large": "文件超出 8 MiB 上限。",
	"error.invalid_text_file": "此编辑器只能读取 UTF-8 文本文件。",
	"error.host_unavailable": "此主机已停用，请刷新可用主机列表。",
	"error.not_found": "条目不存在，请刷新。",
};

declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		[ns]: keyof typeof en;
	}
}

export const messages = { en, zh };
export type Translate = PropsLocale<typeof ns>["t"];
type AppServicesLabel = keyof typeof en;

export function codeOf(error: unknown) {
	return typeof error === "object" &&
		error !== null &&
		"code" in error &&
		typeof error.code === "string"
		? error.code
		: undefined;
}

export function isAccessError(error: unknown) {
	const code = codeOf(error);
	return (
		code === "unauthenticated" ||
		code === "forbidden" ||
		code === "insufficient_scope" ||
		code === "origin_not_allowed"
	);
}

export function errorText(t: Translate, error: unknown) {
	const key = `error.${codeOf(error)}`;
	return Object.hasOwn(en, key)
		? t(key as AppServicesLabel)
		: t("requestFailed");
}
