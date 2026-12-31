export const en = {
	title: "Linux desktop",
	tab: "Desktop",
	guide: "Start or reconnect to a desktop on this Host",
	loading: "Checking desktop status…",
	offline: "Could not reach the Host",
	unavailable: "Desktop unavailable",
	setup: "Check the desktop prerequisites on the Host, then reload the plugin.",
	stopped: "Desktop stopped",
	starting: "Starting desktop…",
	ready: "Desktop running",
	stopping: "Stopping desktop…",
	failed: "Desktop failed",
	busy: "Desktop in use",
	connecting: "Connecting…",
	connected: "Connected",
	lost: "Viewer disconnected",
	intro:
		"Sessions on this Host profile share one desktop. Disconnecting keeps your apps running.",
	resume: "Connect to the existing desktop. Disconnecting leaves it running.",
	inUse:
		"Another viewer is connected. Wait for it to disconnect, then connect here.",
	recover: "The desktop is still running. Check your connection and try again.",
	requestError:
		"Could not reach the Host. Check the desktop status and try again.",
	resolution: "Resolution",
	start: "Start and connect",
	connect: "Connect",
	disconnect: "Disconnect",
	reconnect: "Reconnect",
	retry: "Retry",
	stop: "Stop",
	stopTitle: "Stop this desktop?",
	stopWarning:
		"This closes all apps for every session and deletes the desktop’s temporary home folder. Save work outside that folder first. To keep apps running, disconnect instead.",
	stopConfirm: "Stop desktop",
	cancel: "Cancel",
	close: "Close",
};

export const zh: typeof en = {
	title: "Linux 桌面",
	tab: "桌面",
	guide: "启动或重新连接此 Host 上的桌面",
	loading: "正在检查桌面状态…",
	offline: "无法连接 Host",
	unavailable: "桌面不可用",
	setup: "请检查 Host 上的桌面运行环境，然后重新加载插件。",
	stopped: "桌面已停止",
	starting: "正在启动桌面…",
	ready: "桌面运行中",
	stopping: "正在停止桌面…",
	failed: "桌面运行失败",
	busy: "桌面使用中",
	connecting: "正在连接…",
	connected: "已连接",
	lost: "桌面连接已中断",
	intro: "此 Host 配置档下的会话共享一个桌面。断开连接后，应用仍会继续运行。",
	resume: "连接到已有桌面，断开连接不会停止桌面。",
	inUse: "已有其他窗口连接此桌面。请先在该窗口断开连接，再从这里连接。",
	recover: "桌面仍在运行，请检查网络后重新连接。",
	requestError: "无法连接 Host，请检查桌面状态后重试。",
	resolution: "分辨率",
	start: "启动并连接",
	connect: "连接",
	disconnect: "断开连接",
	reconnect: "重新连接",
	retry: "重试",
	stop: "停止",
	stopTitle: "停止此桌面？",
	stopWarning:
		"这会关闭所有会话共用的桌面应用，并删除桌面的临时主目录。请先将文件保存到该目录之外。如需保留应用，请改用断开连接。",
	stopConfirm: "停止桌面",
	cancel: "取消",
	close: "关闭",
};

declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		localDesktop: keyof typeof en;
	}
}
