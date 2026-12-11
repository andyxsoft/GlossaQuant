<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant 应用图标">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>免费的本机 TradingView Pine Script 回测工作台</strong></p>

<p align="center">
  <a href="../README.md">English</a> · <strong aria-current="page">简体中文</strong> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

## 功能对比

| 用途 | GlossaQuant | TradingView | Backtrader<br><sub>开源</sub> | Freqtrade<br><sub>开源</sub> |
| --- | --- | --- | --- | --- |
| **行情与图表** | 长桥实时、腾讯或 Yahoo 日线、CSV<br>多图联动、最多四个窗口 | 自带行情、自选、联动布局 | 数据源、Python 绘图 | 加密货币 K 线、FreqUI |
| **指标与脚本** | 兼容 Pine v5/v6<br>预设、编辑器、公开脚本导入、Pine 筛选 | 原生 Pine 编辑器、社区脚本 | Python 指标与策略 | Python 加密货币策略 |
| **回测与调参** | 冻结行情、对照策略草稿、续跑参数与成本实验 | 策略报告、深度回测（按套餐） | 事件驱动回测、调参 | 回测、Hyperopt 调参 |
| **复核与留档** | 净值、回撤、逐笔成交<br>独立复验、离线 HTML | 绩效、逐笔交易、导出 | 分析器、自定义报告 | 保存结果、导出成交 |
| **提醒与交易** | 价格、自选及 Pine 提醒<br>K 线回放模拟下单 | 提醒、模拟交易、券商实盘 | 券商适配器 | 模拟运行及实盘机器人 |
| **Agent 与 API** | 本机 MCP 读取行情和草稿、运行回测、打开报告 | 官方 MCP（按套餐） | Python API | REST API、FreqUI |

<details>
<summary>对比依据（官方文档）</summary>

- TradingView · [套餐与功能](https://www.tradingview.com/pricing/) · [策略报告](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [报告导出](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [券商接入](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[安装并启动](#在浏览器中运行-glossaquant)** · [从源码运行](#从源码运行前端) · [接入 Agent](#skills-和-mcp) · [查看文档](#文档)

## 功能演示

<table width="100%">
  <tr>
    <th width="50%">叠加指标</th>
    <th width="50%">运行策略回测</th>
  </tr>
  <tr>
    <td><a href="images/indicator-workflow.gif"><img src="images/indicator-workflow.gif" alt="在 K 线上添加布林带和 MACD，再修改 RSI 周期" width="420"></a></td>
    <td><a href="images/strategy-backtest.gif"><img src="images/strategy-backtest.gif" alt="查看 Supertrend 的净值、回撤和逐笔模拟成交" width="420"></a></td>
  </tr>
  <tr>
    <td valign="top">布林带叠加在主图，MACD 放在副图。</td>
    <td valign="top">从成交明细跳到图表上的进出场位置。</td>
  </tr>
</table>

两段演示使用内置模拟行情。点图可以看原尺寸。

## 在浏览器中运行 GlossaQuant

GlossaQuant 在本机运行服务，通过默认浏览器打开完整工作台。安装命令会下载源码，补齐缺少的构建工具，安装项目依赖和研究引擎，并创建启动入口。

安装需要联网。macOS 可能提示安装 Apple 命令行工具。Windows 安装 C++ 构建工具或 Windows SDK 时可能需要管理员批准。

**macOS 13.5+**

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh'
```

**Ubuntu 24.04 Desktop**

```bash
bash -o pipefail -c '
  if ! command -v curl >/dev/null 2>&1; then
    apt=()
    if (( EUID != 0 )); then apt=(sudo); fi
    "${apt[@]}" apt-get update &&
      "${apt[@]}" apt-get install -y ca-certificates curl || exit 1
  fi
  curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh
'
```

**Windows 11 x64（PowerShell）**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.ps1').Content))
```

### 默认安装位置

| 系统 | 新装目录 | 启动入口 |
| --- | --- | --- |
| macOS | `~/Applications/` | 从访达打开 **GlossaQuant Browser.app**。**GlossaQuant.app** 会在桌面窗口打开同一个工作台。 |
| Ubuntu | `~/.local/opt/GlossaQuant/` | 从应用菜单打开 **GlossaQuant**。 |
| Windows | `%LOCALAPPDATA%\GlossaQuant\` | 从开始菜单打开 **GlossaQuant**。 |

### 自定义安装路径

<details>
<summary>查看自定义命令、快捷入口及从源码安装</summary>

将 `WORKBENCH_INSTALL_DIR` 设为绝对路径，再执行上方对应系统的安装命令。

```sh
export WORKBENCH_INSTALL_DIR="$HOME/Tools/GlossaQuant"
```

```powershell
$env:WORKBENCH_INSTALL_DIR = 'D:\Apps\GlossaQuant'
```

macOS 在 `~/Applications` 为两个应用包创建链接。Ubuntu 默认写入 `~/.local/share/applications/quant-workbench.desktop`，设置了 `XDG_DATA_HOME` 时使用其 `applications/` 目录。Windows 的开始菜单快捷方式位于 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`。

已有源码时，可在仓库根目录直接运行以下命令安装。

| 系统 | 命令 |
| --- | --- |
| macOS | `sh scripts/setup.sh` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

## 从源码运行前端

独立前端可用内置样本和本地 CSV 看图、运行 Pine 回测。实时行情、研究档案和 MCP 通过上方安装的浏览器工作台使用。

克隆仓库后，在源码目录用 Node.js 22.20 或更新版本运行。

```sh
npm ci --include=optional
npm run dev
```

1. 打开终端显示的本机地址。
2. 在 **指标与策略 → 工作台策略示例** 勾选 **均线交叉回测**。
3. 在 **图表策略** 点击策略旁的 **回测**，查看净值、回撤和模拟成交。

运行 `npm run build` 生成前端产物。

## Skills 和 MCP

在 **设置 → Agent 接入** 复制 Codex 或 Qoder 的安装命令。它会安装四个 Skill，并输出 `quant_workbench` 的 STDIO 注册命令。

通过本机 MCP 冻结行情、运行回测和读取报告。操作当前图表前，在工作台开启 Agent 控制。

- [工作台接入与操作](../skills/quant-workbench/SKILL.md) · [编写与审查 Pine 脚本](../skills/pine-script-authoring/SKILL.md) · [运行策略回测](../skills/quant-backtest-run/SKILL.md) · [复核回测结果](../skills/quant-backtest-audit/SKILL.md)

已安装的程序也可用 `--agent-setup codex` 或 `--agent-setup qoder` 生成配置。MCP 入口是 `--research-mcp`，使用独立工作区时保留 `--data-dir`。

## 文档

- [文档索引](../docs/README.md)
- [内置指标与示例策略](../docs/indicators/README.zh-CN.md)
- [连接长桥行情](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [Agent 工具参考](../skills/quant-workbench/references/mcp.md)
- [架构与研究流程（英文）](../docs/architecture.md)
- [版本记录](../CHANGELOG.md)

随附社区 Pine 脚本的署名、来源及许可证见各自源码。 [GPL-3.0 全文](../public/licenses/GPL-3.0.txt)
