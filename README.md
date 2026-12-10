# TradingView Pine Backtester

在本机用演示行情、CSV 或长桥行情回测兼容的 TradingView Pine Script v5/v6 策略。工作台提供 Pine 编辑器、模拟成交、收益与回撤、逐笔交易和可导出的离线报告。

## 构建与启动

体验前端演示需 Node.js 22.20 或更新版本。运行 `npm ci`、`npm run dev`，访问终端输出的本机地址。运行 `npm run build` 生成前端产物。

需要本机数据与 MCP 时，在仓库根目录运行对应系统的安装命令。

| 系统 | 命令 |
| --- | --- |
| macOS 13.5+ | `sh scripts/setup.sh` |
| Ubuntu 24.04 桌面版 | `sh scripts/setup-linux.sh` |
| Windows 11 x64 | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

安装后从应用菜单打开 **Quant Workbench**。macOS 的 `~/Applications` 中另有 **Quant Workbench Browser**。首次使用可选演示行情，打开 Pine 编辑器并运行一个 `strategy()` 脚本，然后查看回测报告。

## Skills 和 MCP

在工作台打开 **设置 → Agent 接入**，复制 Codex 或 Qoder 的安装命令。安装命令会安装四个 Skill，并输出 `quant_workbench` 的 STDIO 注册命令。已安装的工作台程序也可用 `--agent-setup codex` 或 `--agent-setup qoder` 生成配置。MCP 的启动参数是 `--research-mcp`，已有独立工作区时保留注册命令中的 `--data-dir`。

- [工作台接入与操作](skills/quant-workbench/SKILL.md)
- [编写与审查 Pine 脚本](skills/pine-script-authoring/SKILL.md)
- [运行策略回测](skills/quant-backtest-run/SKILL.md)
- [复核回测结果](skills/quant-backtest-audit/SKILL.md)
- [连接长桥行情](.agents/skills/longbridge-workbench-setup/SKILL.md)

冻结行情、运行回测和读取报告可通过本机 MCP 完成。需要操作当前图表时，在工作台界面开启 Agent 控制。

内置社区 Pine 脚本的署名、来源与许可证标注在各自源码中。[GPL-3.0 全文](public/licenses/GPL-3.0.txt)
