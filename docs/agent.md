# 智能体接入与安装位置

[文档中心](README.md) · [项目入门](projects.md) · [运行架构](architecture.md)

## Connect a client

In the installed workbench, choose **Settings → Agent access**. For WorkBuddy, follow the [custom connector setup](#workbuddy). For Codex, Claude Code or Qoder, select the matching client, install the nine bundled Skills using the command shown, then register the local STDIO server. In a new chat, ask “Which GlossaQuant workspace am I connected to?” Check the path before saving any changes. Project creation, writing to an existing project and window control each require a separate grant. Start with a [read-only project review](projects.md#english-walkthrough) if you already have results.

## 首次接入

Codex、Claude Code 和 Qoder 使用工作台生成的安装命令。[WorkBuddy 的 MCP 配置](#workbuddy)可直接复制后替换本机路径。

1. 在工作台打开 **设置 → Agent 接入**。为 Codex、Claude Code 或 Qoder 运行生成的 Skill 安装命令，再按输出注册 `quant_workbench`。其他支持 STDIO 的客户端可以使用输出中的程序路径与参数。
2. 新开对话，问「我现在用的是哪个工作区？」核对程序和数据的实际位置。需要排查连接时，可查看 `get_workbench_capabilities` 返回的下列字段。

| 字段 | 用途 |
| --- | --- |
| `installation.executable` | 启动当前 MCP 的工作台程序，可用于核对注册命令。 |
| `installation.upgrade_cli` | 为 `true` 时支持本机升级命令。 |
| `installation.docs_directory` | 随该程序安装的文档目录。打开其中的 [README.md](README.md) 查阅索引。 |
| `workspace_directory` | 当前连接实际使用的数据工作区。显式传入的 `--data-dir` 可以指向另一个工作区。 |
| `mcp_version`、`contract_version`、`skill_bundle_version` | 当前 MCP 和随包 Skill 的版本，可与 App **设置 → Agent 接入** 对照。 |
| `desktop.available` | MCP 是否连到当前已授权的工作台。关闭界面或撤销本机控制会终止桌面连接。 |

使用 `WORKBENCH_INSTALL_DIR` 自定义安装目录后，按新程序生成的命令核对客户端注册。如果 MCP 尚未连接，可在设置页查看接入命令，或用 `codex mcp get quant_workbench` 核对已有注册。macOS 随包文档位于 `Contents/Resources/docs/`，Ubuntu 和 Windows 的文档位于工作台程序旁的 `docs/`。

研究工具可在工作台窗口关闭时使用。操作图表和脚本库前，用户需要在当前工作台界面开启本机控制。

授权后可用 `list_watchlist_scopes` 和 `read_watchlist` 查自选范围，用 `read_screener_result` 读最后一次已完成的选股或 Pine 筛选，用 `list_observations` 查已保存的草稿观察状态。筛选结果附带完成时间、范围、当前界面状态和分页。

## Upgrading an existing installation

Ask “Is there a newer version of GlossaQuant?” to check the latest stable tag. To install it, ask “Upgrade GlossaQuant.” The Skill uses a local terminal. Close the workbench first. An active alert can keep the service running, in which case the upgrade will stop and leave the alert alone.

If you installed v0.4.1 from its release tag or use an older build, run the original installer once in the same location to get the new commands from `main`. Older builds may open a window when given an unknown flag. For a standalone Mac browser service, use the browser-only command below from the updated source directory. Keep your data outside the program directory. Refresh the client Skills and reconnect MCP, keeping any local edits.

## 升级工作台

先问「GlossaQuant 有更新吗？」。确认要安装时再说「帮我升级」。Skill 会沿用当前工作区。也可以直接把下面的参数传给「设置 → Agent 接入」中 `--agent-setup` 前面的程序。以 Mac 上默认安装的桌面版为例，独立网页版请把 `exe` 换成对应目录里的 `trading-workbench`。

```sh
exe="$HOME/Applications/GlossaQuant.app/Contents/MacOS/trading-workbench"
"$exe" --version
"$exe" --check-update
"$exe" --upgrade
```

如果是从 v0.4.1 标签或更早的代码安装的，请先按原安装方式在原位置更新一次。旧程序遇到不认识的参数可能会打开窗口。Mac 独立网页版请从更新后的源码目录执行下面的命令，把路径换成原来的程序目录，工作区应单独存放。

```sh
WORKBENCH_INSTALL_DIR="/path/to/existing/web" sh scripts/setup.sh --browser-only
```

查版本时可以照常使用工作台。升级前保存任务并退出，网页全部关闭后通常需要等 60 秒。若后台提醒仍在运行，命令会停止并保留提醒设置。完成后从原入口重开，更新客户端里的 Skill，保留本地改动，再重连 MCP。

自定义工作区沿用 `--data-dir` 和原路径。自动化可加 `--json`。要固定检查时的版本与提交，将返回的 `latest` 和 `commit` 分别传给 `--upgrade --to` 和 `--commit`。Windows PowerShell 用 `& $exe` 调用，返回 `started` 表示已启动安装。等 `outcome` 文件出现并核对标签与 `failed` 为 `false`，再运行 `--version`。

## WorkBuddy

WorkBuddy connects to the same local MCP service through a [custom connector](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector). In the installed workbench, open **Settings → Agent access**. Read the executable path before `--agent-setup` in the displayed command. You can use this path without running the Skill installer for another client.

1. 在本机工作台打开 **设置 → Agent 接入**，从安装命令中找到 `--agent-setup` 前的程序绝对路径。只复制路径，去掉命令行引号和 PowerShell 起始的 `&`。WorkBuddy 使用自定义连接器，无需执行其他客户端的安装命令。
2. 在 WorkBuddy 打开 **连接器 → 自定义连接器 → 添加 MCP**。下面以 macOS 的默认应用位置为例。已有其他连接时，把 `quant_workbench` 这一项合入现有的 `mcpServers`，保留其他服务。

```json
{
  "mcpServers": {
    "quant_workbench": {
      "type": "stdio",
      "command": "/Users/YOUR_NAME/Applications/GlossaQuant.app/Contents/MacOS/trading-workbench",
      "args": ["--research-mcp"]
    }
  }
}
```

Replace `command` with your installed executable. On Windows, escape each backslash as `\\` in JSON. If the displayed setup command includes `--data-dir`, use `["--research-mcp", "--data-dir", "/absolute/path/to/workspace"]` with that exact workspace path. Save the connector and start a new chat. [STDIO configuration](https://www.workbuddy.cn/docs/ide/User-guide/MCP)

3. 将 `command` 换成第一步的路径。Windows 路径的每个反斜线要写成 `\\`。安装命令中若有 `--data-dir`，把它和后面的原工作区绝对路径作为两个参数追加到 `args`。保存并启用后，新开会话，先发下面这句话。

> Call `quant_workbench.get_workbench_capabilities`. Report the MCP version, the connected workspace and `desktop.available`. Do not change anything.

> 请调用 `quant_workbench` 的 `get_workbench_capabilities`，告诉我 MCP 版本、当前工作区和 `desktop.available`。只读检查。

确认工作区与设置页相同。`desktop.available` 为 `false` 时，研究服务仍可能已经连通。要操作图表，先在目标窗口的 **设置 → Agent 接入** 允许本机控制，再关掉设置页，切换到演示行情。

> 在当前图表保留标的和周期，叠加布林带，把 MACD 放在独立窗格。放大 MACD，等我说“还原”再恢复之前的布局。

本例使用 `list_pine_scripts` 确认脚本，`set_chart_script` 添加指标，`set_workbench_view` 放大窗格，`restore_workbench_view` 还原。修改研究项目有单独的授权开关。

## 固定策略和样本

> 请只读检查已有项目里使用的行情快照和 Pine 修订。列出预热、计分区间、方向与成本，并指出哪些报告可以直接比较。

先核对 `workspace_directory`。用 `list_research_projects` 和 `get_project_overview` 确认项目。存在同名项目时按 ID 区分。用 `get_snapshot` 核对数据，使用原草稿修订检查参数。没有项目时可在工作台创建一个，添加脚本修订和行情快照。需要对照实验时，基线和候选应使用同一段行情和相同计分口径。

## 权限与恢复

- 契约 6 提供 96 个 MCP 工具。以实际连接返回的工具列表为准。工具可见与当前允许写入是两个独立条件。
- 窗口控制、创建项目、写入指定项目分别授权。归档会撤销项目写权限。项目事件导入和资讯收录由用户在工作台操作。
- 找不到项目先检查数据目录。缺少工具先核对程序路径和随包版本。任务中断后凭原任务 ID 读进度，再按[项目指南](projects.md)继续。
