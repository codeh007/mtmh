export const en = {
	title: "Agent browser",
	guide: "Watch this session’s Chrome tabs or take control",
	loading: "Connecting to the browser…",
	idle: "Waiting for the agent",
	intro:
		"Ask the agent to open a page in Chrome. It will appear here automatically. Closing this panel won’t stop the browser.",
	offline: "Browser disconnected",
	retry: "Reconnect",
	agent: "Viewing only",
	pending: "Waiting for the current action to finish…",
	human: "Another window has control",
	paused: "Agent paused after disconnect",
	mine: "You have control",
	take: "Take control",
	release: "Hand back to agent",
	stop: "Stop",
	stopTitle: "Stop this browser?",
	stopWarning:
		"This closes every tab in this session and clears its sign-ins and unsaved work. To keep the browser running, just close the panel.",
	stopConfirm: "Stop browser",
	cancel: "Cancel",
	close: "Close",
	view: "Choose a tab to watch",
	follow: "Follow agent",
	pin: "Pin a tab",
	closed: "Pinned tab closed",
	empty: "No open tabs",
	frame: "Waiting for the page…",
	input: "Remote page input",
	help: "Click the page to type. Press Shift + Esc to leave the page. The agent stays paused until you hand back control.",
	pausedHelp:
		"Take control again to continue or hand the browser back to the agent.",
};

export const zh: typeof en = {
	title: "Agent 浏览器",
	guide: "查看或接管本次会话的 Chrome 标签页",
	loading: "正在连接浏览器…",
	idle: "等待 Agent 打开网页",
	intro:
		"在对话中让 Agent 用 Chrome 打开网页，画面会自动显示在这里。关闭面板不会停止浏览器。",
	offline: "浏览器连接已中断",
	retry: "重新连接",
	agent: "只读旁观",
	pending: "正在等待当前操作结束…",
	human: "其他窗口正在操作",
	paused: "连接中断，Agent 已暂停",
	mine: "你正在操作",
	take: "我来操作",
	release: "交还 Agent",
	stop: "停止",
	stopTitle: "停止此浏览器？",
	stopWarning:
		"这会关闭本次会话中的所有标签页，丢失登录状态和尚未保存的内容。如需保持运行，只需关闭面板。",
	stopConfirm: "停止浏览器",
	cancel: "取消",
	close: "关闭",
	view: "选择观看的标签页",
	follow: "跟随 Agent",
	pin: "固定观看标签页",
	closed: "固定的标签页已关闭",
	empty: "暂无打开的标签页",
	frame: "正在等待页面画面…",
	input: "远程页面输入",
	help: "点击页面即可输入，按 Shift + Esc 移出焦点。交还控制权前，Agent 将保持暂停。",
	pausedHelp: "请重新接管浏览器，继续操作或交还给 Agent。",
};

declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		localBrowserUse: keyof typeof en;
	}
}
