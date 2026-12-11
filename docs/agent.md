# 智能体接入与安装位置

1. 在工作台打开 **设置 → Agent 接入**。为 Codex 或 Qoder 运行生成的 Skill 安装命令，再按输出注册 `quant_workbench`。其他支持 STDIO 的客户端可以使用输出中的程序路径与参数。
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
