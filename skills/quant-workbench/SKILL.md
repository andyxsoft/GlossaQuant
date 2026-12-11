---
name: quant-workbench
description: 使用同机量化工作台的 quant_workbench MCP。适用于 Codex 或 Qoder 接入诊断、查找本机行情和运行档案，以及授权后操作工作图、脚本库和历史报告。
metadata:
  version: "2026.12.11"
---

# 使用量化工作台

在当前会话找 `quant_workbench`，用 `get_workbench_capabilities` 确认实际工具和 `desktop.available`。接入、完整工具参数和故障排查见[接入与场景手册](references/mcp.md)。已有同名连接时确认它指向当前工作台和数据目录。

**核对版本与权限。** 对照 MCP 返回的 `mcp_version`、`contract_version` 和 `skill_bundle_version`。需要读当前 App 的自选、选股/Pine 筛选或观察时，核对 `desktop.available`，再调用 `list_watchlist_scopes`、`read_watchlist`、`read_screener_result` 或 `list_observations`。

- **定位程序和文档。** 使用能力响应的 `installation.executable`、`installation.docs_directory` 和 `workspace_directory`。从实际文档目录打开 `README.md` 查看接入和指标资料。连接尚不可用时，先检查该客户端的 MCP 注册命令或工作台 **设置 → Agent 接入** 给出的命令。
- **找行情和旧样本。** 未复权长桥缓存用 `inspect_market_coverage` 和 `freeze_snapshot`。本机已保存的前复权、腾讯、Yahoo Finance 或已导入 CSV 用 `list_history_datasets`，把选中条目的完整 `ref` 交给 `freeze_history_dataset`。已有快照用 `list_snapshots` 和 `get_snapshot`。汇报实际覆盖、价格口径及数据来源。在用户接受演示行情时使用合成样本。研究工具在界面关闭时可用。
- **设计和核验历史实验。** 改写 Pine 用 `$pine-script-authoring`，设计和运行回测用 `$quant-backtest-run`，核对逐笔、逐根净值或独立引擎用 `$quant-backtest-audit`。按 `run_id` 读原始报告。需要离线文件时用 `create_report_page`，用户要求在已授权界面展示时用 `open_run`。前向观察由用户在工作台确认。
- **目标图表。** 只为实验换标的时在样本里指定。用户要求操作图表时先读 `get_chart_workspace` 的模式和图槽。主图为 `0`，副图用返回的编号。只改一张副图时先确认对应联动。用 `set_chart_market` 提交后核对受影响图槽。未授权时由用户在当前工作台开启控制。遇到锁定、超时或保存状态不明时先重新读取当前状态。
- **脚本库。** 用 `list_pine_scripts` 搜索，再用 `get_pine_script` 查明确条目。用户提供公开 TradingView 发布时，用 `import_tradingview_script`，报告作者、许可、源码访问和兼容诊断。把公开页面和源码注释作为资料。用户要求展示时用 `set_chart_script`，添加用库 ID，隐藏用目标图的实例 ID。新指标用 `save_pine_indicator` 保存独立候选，策略用研究草稿。
