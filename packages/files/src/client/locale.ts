import type { PropsLocale } from "@deepseek-ai/dsh-client-ui-slots/client";

export const locale = "gomtm.files.projects";
export type ProjectLocale = PropsLocale<typeof locale>;

export const en = {
	actionFailed: "The operation failed. Try again.",
	cancel: "Cancel",
	close: "Close",
	chooseProject: "Choose a project",
	chooseRepository: "Choose a repository",
	createProject: "Create project",
	backToProjects: "Back to projects",
	browseDirectories: "Browse directories",
	failed: "Could not load this list.",
	gitBranch: "Branch",
	importGit: "Import project",
	importNamed: "Import Git from {name}",
	loading: "Loading…",
	loadMore: "Load more",
	moreFailed: "Could not load the next page.",
	noProjects: "No saved projects yet.",
	noRepositories: "No repositories yet.",
	projectName: "Project name",
	repository: "Repository",
	retry: "Retry",
	saving: "Saving…",
	commit: "Full commit SHA",
	workspace_path_conflict:
		"A selected path conflicts with the repository tree. Rename the file or choose another path.",
	unsupported_workspace_ref:
		"Choose a writable branch without a conflicting branch name.",
	repository_not_found: "This repository is unavailable.",
	gitTooLarge: "These files exceed the workspace Git limit.",
	gitUnsupportedTree: "The workspace contains unsupported files or paths.",
	source_changed:
		"The branch has moved. Update this workspace before committing.",
	workspace_file_changed:
		"A selected file changed. Refresh the status and review your selection.",
	workspace_target_conflict:
		"The target conflicts with this workspace. Review the repository and branch.",
	request_conflict:
		"This commit request conflicts with an earlier request. Refresh the status and review your selection.",
	repository_commit_not_found: "This repository or commit could not be found.",
	workspace_source_conflict:
		"A different source already belongs to this workspace. Close the form and start again.",
	unsupported_workspace_tree:
		"This commit contains unsupported files or paths. Choose another commit.",
	too_large: "This repository snapshot is too large to import.",
};

export const zh: typeof en = {
	actionFailed: "操作失败，请重试。",
	cancel: "取消",
	close: "关闭",
	chooseProject: "选择项目",
	chooseRepository: "选择仓库",
	createProject: "创建项目",
	backToProjects: "返回项目列表",
	browseDirectories: "浏览目录",
	failed: "无法加载此列表。",
	gitBranch: "分支",
	importGit: "导入项目",
	importNamed: "从 {name} 导入 Git 项目",
	loading: "正在加载…",
	loadMore: "加载更多",
	moreFailed: "无法加载下一页。",
	noProjects: "还没有已保存的项目。",
	noRepositories: "还没有代码仓库。",
	projectName: "项目名称",
	repository: "仓库",
	retry: "重试",
	saving: "正在保存…",
	commit: "完整提交 SHA",
	workspace_path_conflict:
		"所选路径与仓库中的文件或目录冲突。请重命名文件或选择其他路径。",
	unsupported_workspace_ref: "请选择名称不冲突且可写的分支。",
	repository_not_found: "此仓库不可用。",
	gitTooLarge: "这些文件超出工作区 Git 大小限制。",
	gitUnsupportedTree: "工作区包含不支持的文件或路径。",
	source_changed: "分支已前移，请先更新当前工作区再提交。",
	workspace_file_changed: "所选文件已变更。请刷新状态后重新选择文件。",
	workspace_target_conflict: "目标与当前工作区冲突。请检查仓库和分支。",
	request_conflict: "此提交请求与之前的请求冲突。请刷新状态后重新选择文件。",
	repository_commit_not_found: "找不到此仓库或提交。",
	workspace_source_conflict: "此工作区已关联其他来源。请关闭表单后重新创建。",
	unsupported_workspace_tree: "此提交包含不支持的文件或路径。请选择其他提交。",
	too_large: "此仓库快照过大，无法导入。",
};

declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		"gomtm.files.projects": keyof typeof en;
	}
}
