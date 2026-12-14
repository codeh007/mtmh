export const en = {
	title: "Request failed",
	retry: "Retry",
	other: "The request could not be completed. Try again.",
	codes: {
		files_unavailable:
			"File storage is temporarily unavailable. Try again later.",
		files_not_configured: "File storage is not enabled.",
		bucket_not_empty:
			"This bucket still contains files. Delete them before deleting the bucket.",
		quota_exceeded:
			"Your storage limit was reached. Delete files to free up space.",
		files_storage_credentials_required:
			"Credentials are required to enable or switch the storage target.",
		files_storage_invalid_fields:
			"Review the file storage settings and try again.",
		files_storage_check_failed:
			"Storage check failed. Review the selected target and credentials.",
		unauthenticated: "Session expired. Sign in again.",
		forbidden: "Permission denied.",
		insufficient_scope: "You do not have permission for this request.",
		origin_not_allowed: "Requests from this origin are not allowed.",
		operation_not_implemented:
			"This feature is not available on this deployment yet.",
		capacity_exhausted:
			"Running capacity is full. Stop an instance or try again later.",
		lifecycle_outcome_unknown:
			"The outcome is unknown. Retry the same operation to confirm.",
		instance_not_found: "This Harness instance could not be found.",
		workload_unavailable:
			"The instance launch domain is unavailable. Use console chat to open this Harness.",
		harness_unavailable: "Harness is temporarily unavailable. Try again.",
		source_changed:
			"The profile branch changed. Try again to use the latest commit.",
		instance_stopped: "Start this instance before accessing its files.",
		instance_unavailable: "The instance could not be reached. Try again.",
		file_not_found: "No file exists at this path.",
		file_access_denied: "Access to this file path was denied.",
		not_regular_file:
			"Choose a regular file rather than a directory or special file.",
		file_too_large: "The file exceeds the 8 MiB limit.",
		invalid_text_file: "This editor can only read UTF-8 text files.",
		host_unavailable: "This host is disabled. Reload the available hosts.",
		tasks_unavailable:
			"The task service is temporarily unavailable. Try again later.",
		conflict: "Changed elsewhere. Reload and retry.",
		not_found: "Item not found. Reload.",
		invalid_request: "Invalid values.",
		not_configured: "Not configured on this deployment.",
		rate_limited: "Too many attempts. Wait a minute and try again.",
		concurrency_limit_exceeded:
			"Another model request is still running. Wait for it to finish and try again.",
		rpm_limit_exceeded:
			"Too many model tests were started. Wait a minute and try again.",
		model_not_found:
			"This model is unavailable. Check that the model and connection are enabled.",
		call_ledger_unavailable:
			"The gateway could not record this test. Try again.",
		admin_dependency_failed:
			"An administrator dependency is unavailable. Try again.",
		identity_unavailable:
			"The gateway identity service is unavailable. Try again.",
		unauthorized: "The model is unavailable to this account.",
		upstream_unauthorized:
			"The upstream service rejected the credential. Check the credential saved for this upstream connection.",
		redemption_code_redeemed: "Code already redeemed.",
		redemption_code_voided: "Code voided.",
		unpublishable: "Some route candidates cannot be published.",
		version_limit_exceeded: "Too many published versions.",
	},
};

export const zh: typeof en = {
	title: "请求失败",
	retry: "重试",
	other: "请求未能完成，请重试。",
	codes: {
		files_unavailable: "文件存储暂时不可用，请稍后重试。",
		files_not_configured: "文件存储尚未启用。",
		bucket_not_empty: "此存储桶仍有文件。请先删除文件，再删除存储桶。",
		quota_exceeded: "已达到存储上限。删除文件可腾出空间。",
		files_storage_credentials_required: "启用或切换存储目标时需要提供凭据。",
		files_storage_invalid_fields: "请检查文件存储设置后重试。",
		files_storage_check_failed: "存储检查失败。请检查所选目标和凭据。",
		unauthenticated: "会话已过期，请重新登录。",
		forbidden: "没有权限。",
		insufficient_scope: "没有权限执行此请求。",
		origin_not_allowed: "不允许来自此来源的请求。",
		operation_not_implemented: "当前部署尚未提供此功能。",
		capacity_exhausted: "运行容量已满，请停止一个实例或稍后再试。",
		lifecycle_outcome_unknown: "操作结果未知，请重试同一操作以确认。",
		instance_not_found: "找不到此 Harness 实例。",
		workload_unavailable:
			"暂时无法通过实例域名访问，可通过控制台对话打开此 Harness。",
		harness_unavailable: "Harness 暂时不可用，请重试。",
		source_changed: "配置分支已更新，请重试以使用最新提交。",
		instance_stopped: "请先启动实例，再访问文件。",
		instance_unavailable: "暂时无法连接实例，请重试。",
		file_not_found: "此路径下没有文件。",
		file_access_denied: "无权访问此文件路径。",
		not_regular_file: "请选择普通文件，不能选择目录或特殊文件。",
		file_too_large: "文件超出 8 MiB 上限。",
		invalid_text_file: "此编辑器只能读取 UTF-8 文本文件。",
		host_unavailable: "此主机已停用，请刷新可用主机列表。",
		tasks_unavailable: "任务服务暂时不可用，请稍后重试。",
		conflict: "数据已在别处更改，请刷新后重试。",
		not_found: "条目不存在，请刷新。",
		invalid_request: "输入值无效。",
		not_configured: "当前部署尚未配置。",
		rate_limited: "尝试次数过多，请稍等一分钟再试。",
		concurrency_limit_exceeded: "模型请求正在运行，请等待完成后重试。",
		rpm_limit_exceeded: "模型调用次数已达每分钟上限，请稍等一分钟再试。",
		model_not_found: "模型不可用，请检查模型和连接是否已启用。",
		call_ledger_unavailable: "网关无法记录本次测试，请重试。",
		admin_dependency_failed: "管理服务所依赖的系统暂时不可用，请重试。",
		identity_unavailable: "网关身份服务暂时不可用，请重试。",
		unauthorized: "当前账号无法使用此模型。",
		upstream_unauthorized: "上游服务拒绝了凭据，请检查此上游连接保存的凭据。",
		redemption_code_redeemed: "兑换码已被兑换。",
		redemption_code_voided: "兑换码已作废。",
		unpublishable: "部分路由候选无法发布。",
		version_limit_exceeded: "已发布的版本数已达上限。",
	},
};
