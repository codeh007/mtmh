新建会话，选择 **Preset author**。试着说：“帮我起草一个校对预设，用待办清单跟踪修改。”展开 `propose_preset` 工具调用，查看返回的预设条目、指令和工具。

![propose_preset 为校对预设返回角色指令和 todo 工具配置](preview.png)

先确认条目 ID 和预设 ID 没有冲突，逐项核对要启用的工具。决定采用后，手动把条目追加到当前配置文件 `cordis.patch.yml` 的 `insert` 列表中，保留原有补丁。重启 Web 宿主后，即可在新会话中选择该预设。
