# 智能体接入与安装位置

[文档中心](README.md) · [项目入门](projects.md) · [运行架构](architecture.md)

## Connect a client

In the installed workbench, choose **Settings → Agent access**. Select Codex, Claude Code or Qoder, install the nine bundled Skills using the command shown, then register the local STDIO server. Open a new chat and run `get_workbench_capabilities`. Confirm the workspace and available tools before writing anything. Project creation, writing to an existing project and window control each require a separate grant. Start with a [read-only project review](projects.md#english-walkthrough) if you already have results.

## 首次接入

1. 在工作台打开 **设置 → Agent 接入**。为 Codex、Claude Code 或 Qoder 运行生成的 Skill 安装命令，再按输出注册 `quant_workbench`。其他支持 STDIO 的客户端可以使用输出中的程序路径与参数。
2. 在新会话调用 `get_workbench_capabilities`。用当前连接返回的绝对路径确认所用程序、文档和研究数据。

| 字段 | 用途 |
| --- | --- |
| `installation.executable` | 启动当前 MCP 的工作台程序，可用于核对注册命令。 |
| `installation.docs_directory` | 随该程序安装的文档目录。打开其中的 [README.md](README.md) 查阅索引。 |
| `workspace_directory` | 当前连接实际使用的数据工作区。显式传入的 `--data-dir` 可以指向另一个工作区。 |
| `mcp_version`、`contract_version`、`skill_bundle_version` | 当前 MCP 和随包 Skill 的版本，可与 App **设置 → Agent 接入** 对照。 |
| `desktop.available` | MCP 是否连到当前已授权的工作台。关闭界面或撤销本机控制会终止桌面连接。 |

使用 `WORKBENCH_INSTALL_DIR` 自定义安装目录后，按新程序生成的命令核对客户端注册。如果 MCP 尚未连接，可在设置页查看接入命令，或用 `codex mcp get quant_workbench` 核对已有注册。macOS 随包文档位于 `Contents/Resources/docs/`，Ubuntu 和 Windows 的文档位于工作台程序旁的 `docs/`。

研究工具可在工作台窗口关闭时使用。操作图表和脚本库前，用户需要在当前工作台界面开启本机控制。

授权后可用 `list_watchlist_scopes` 和 `read_watchlist` 查自选范围，用 `read_screener_result` 读最后一次已完成的选股或 Pine 筛选，用 `list_observations` 查已保存的草稿观察状态。筛选结果附带完成时间、范围、当前界面状态和分页。

## 固定策略和样本

> 请只读检查已有项目里使用的行情快照和 Pine 修订。列出预热、计分区间、方向与成本，并指出哪些报告可以直接比较。

先核对 `workspace_directory`。用 `list_research_projects` 和 `get_project_overview` 确认项目。存在同名项目时按 ID 区分。用 `get_snapshot` 核对数据，使用原草稿修订检查参数。没有项目时可在工作台创建一个，添加脚本修订和行情快照。需要对照实验时，基线和候选应使用同一段行情和相同计分口径。

## 权限与恢复

- 契约 6 提供 96 个 MCP 工具。以实际连接返回的工具列表为准。工具可见与当前允许写入是两个独立条件。
- 窗口控制、创建项目、写入指定项目分别授权。归档会撤销项目写权限。项目事件导入和资讯收录由用户在工作台操作。
- 找不到项目先检查数据目录。缺少工具先核对程序路径和随包版本。任务中断后凭原任务 ID 读进度，再按[项目指南](projects.md)继续。
