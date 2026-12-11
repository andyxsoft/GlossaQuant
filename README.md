# GlossaQuant · TradingView Free Backtester

在本机用演示行情、CSV 或长桥行情回测兼容的 TradingView Pine Script v5/v6 策略。工作台提供 Pine 编辑器、模拟成交、收益与回撤、逐笔交易和可导出的离线报告。

## 功能对比

| 你想做什么 | GlossaQuant | TradingView | Backtrader（开源） | Freqtrade（开源） |
| --- | --- | --- | --- | --- |
| 看盘与取数 | 长桥实时行情、腾讯和 Yahoo 日线、CSV。支持多图联动和最多四个独立浏览器窗口。 | 平台行情、自选、图表布局 | 读取 CSV 等数据源，用 Python 绘图 | 加密货币交易所 K 线、FreqUI 图表 |
| 写指标和策略 | 本机运行兼容的 Pine v5/v6 脚本。提供预设、编辑器、公开源码导入和 Pine 筛选。 | 原生 Pine 编辑器、社区脚本 | Python 指标和策略 | 面向加密货币的 Python 策略 |
| 回测与调参 | 冻结行情，记录参数和成本。对照草稿修订，也能恢复中断的参数与成本实验。 | 策略报告，符合套餐条件时可深度回测 | 事件驱动回测、参数优化 | 加密货币回测、Hyperopt 参数优化 |
| 复核与留档 | 看净值、回撤和逐笔成交。重开历史运行、用独立引擎复核支持的规则、导出离线 HTML。 | 策略指标、逐笔交易、报告导出 | 分析器和输出组件，可自行生成报告 | 保留回测结果、导出交易记录 |
| 提醒与交易 | 价格、自选和 Pine 提醒。K 线回放可模拟下单。 | 提醒、模拟交易、接入支持的券商实盘交易 | 通过券商适配器实盘交易 | 模拟运行和加密货币自动实盘交易 |
| Agent 与 API | 通过本机 MCP 读取已存行情、编写策略草稿、运行回测和查看报告。 | 官方 MCP 通过账户接入，额度随套餐 | 通过 Python API 自行自动化 | REST API 和 FreqUI |

<details>
<summary>对比依据（官方文档）</summary>

- TradingView · [套餐与功能](https://www.tradingview.com/pricing/) · [策略报告](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [报告导出](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [券商接入](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Backtrader Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Freqtrade Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[免注册试跑](#从本地源码构建与启动)** · [安装](#安装工作台) · [Skills 和 MCP](#skills-和-mcp) · [版本记录](CHANGELOG.md)

## 功能演示

动图使用内置模拟行情。

**Pine 指标**在主图叠加布林带，在副图添加 MACD，再调整 RSI 周期。

![添加布林带和 MACD 并调整 RSI 周期](readme/images/indicator-workflow.gif)

**策略回测**运行 Supertrend，查看净值和回撤，再从模拟成交定位进出场 K 线。

![运行 Supertrend 回测并定位模拟交易](readme/images/strategy-backtest.gif)

## 安装工作台

在任意目录运行对应系统的一条命令，即可下载源码包、解压、构建并创建应用入口。安装后会清理临时源码。安装需要联网，macOS 还需要 Apple 命令行工具。

**macOS 13.5+ 和 Ubuntu 24.04 桌面版**

```sh
bash -o pipefail -c 'curl -fsSL --proto =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh'
```

**Windows 11 x64**（PowerShell）

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.ps1').Content))
```

### 默认安装位置

| 系统 | 程序目录 | 打开方式和快捷入口 |
| --- | --- | --- |
| macOS | `~/Applications/` | 在访达双击同目录的 `GlossaQuant.app` 或 `GlossaQuant Browser.app`。 |
| Ubuntu | `~/.local/opt/GlossaQuant/` | 在应用菜单打开 **GlossaQuant**。快捷文件默认写到 `~/.local/share/applications/quant-workbench.desktop`，设置了 `XDG_DATA_HOME` 时写到 `$XDG_DATA_HOME/applications/`。 |
| Windows | `%LOCALAPPDATA%\GlossaQuant\` | 在开始菜单打开 **GlossaQuant**。快捷文件通常在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`。 |

### 自定义安装路径

运行安装命令前，将 `WORKBENCH_INSTALL_DIR` 设为绝对路径。macOS 将两个应用包安装在指定目录，并在 `~/Applications` 创建指向它们的符号链接。Ubuntu 和 Windows 仍从应用菜单或开始菜单打开，入口会指向指定位置。

在 macOS 或 Ubuntu 中，可直接在一键命令前加上目录。

```sh
WORKBENCH_INSTALL_DIR="$HOME/Tools/GlossaQuant" bash -o pipefail -c 'curl -fsSL --proto =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh'
```

在 Windows PowerShell 中，可在同一行设置目录并执行安装。将示例路径换成要安装的位置。

```powershell
$env:WORKBENCH_INSTALL_DIR = 'D:\Apps\GlossaQuant'; & ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.ps1').Content))
```

首次使用可选演示行情，打开 Pine 编辑器并运行一个 `strategy()` 脚本，然后查看回测报告。

## 从本地源码构建与启动

体验前端演示需 Node.js 22.20 或更新版本。运行 `npm ci`、`npm run dev`，访问终端输出的本机地址。运行 `npm run build` 生成前端产物。

需要从已有源码安装工作台时，在仓库根目录运行对应系统的安装命令。

| 系统 | 命令 |
| --- | --- |
| macOS 13.5+ | `sh scripts/setup.sh` |
| Ubuntu 24.04 桌面版 | `sh scripts/setup-linux.sh` |
| Windows 11 x64 | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

## Skills 和 MCP

在工作台打开 **设置 → Agent 接入**，复制 Codex 或 Qoder 的安装命令。安装命令会安装四个 Skill，并输出 `quant_workbench` 的 STDIO 注册命令。已安装的工作台程序也可用 `--agent-setup codex` 或 `--agent-setup qoder` 生成配置。MCP 的启动参数是 `--research-mcp`，已有独立工作区时保留注册命令中的 `--data-dir`。

- [工作台接入与操作](skills/quant-workbench/SKILL.md)
- [编写与审查 Pine 脚本](skills/pine-script-authoring/SKILL.md)
- [运行策略回测](skills/quant-backtest-run/SKILL.md)
- [复核回测结果](skills/quant-backtest-audit/SKILL.md)
- [连接长桥行情](.agents/skills/longbridge-workbench-setup/SKILL.md)

冻结行情、运行回测和读取报告可通过本机 MCP 完成。需要操作当前图表时，在工作台界面开启 Agent 控制。

内置社区 Pine 脚本的署名、来源与许可证标注在各自源码中。[GPL-3.0 全文](public/licenses/GPL-3.0.txt)

[工作台架构和研究流程](docs/architecture.md) · [文档索引](docs/README.md)
