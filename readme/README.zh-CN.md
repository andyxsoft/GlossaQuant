<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant 应用图标">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>在对话里提出交易想法，在本机回测，逐笔核对模拟成交</strong></p>

<p align="center"><strong>Codex、Claude Code、Qoder、WorkBuddy</strong> 都能通过 MCP 接入 GlossaQuant。用 9 个研究 Skill 和 96 个本机工具编写 Pine 策略、对比回测，再从上次的项目继续研究。</p>

<p align="center">
  <a href="../README.md">English</a> · <strong aria-current="page">简体中文</strong> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

## 一键安装

展开对应系统，复制整段命令到终端执行。安装器联网下载并构建公开仓库的 `main` 分支。下面的演示使用模拟行情，无需券商账号。 [安装位置与环境要求](#在浏览器中运行-glossaquant)

<details>
<summary><strong>macOS 13.5+</strong></summary>

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh'
```

</details>

<details>
<summary><strong>Windows 11 x64（PowerShell）</strong></summary>

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.ps1').Content))
```

</details>

<details>
<summary><strong>Ubuntu 24.04 Desktop</strong></summary>

```bash
bash -o pipefail -c '
  if ! command -v curl >/dev/null 2>&1; then
    apt=()
    if (( EUID != 0 )); then apt=(sudo); fi
    "${apt[@]}" apt-get update &&
      "${apt[@]}" apt-get install -y ca-certificates curl || exit 1
  fi
  curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh
'
```

</details>

macOS 打开 **GlossaQuant Browser**，Windows 和 Ubuntu 从应用菜单打开 **GlossaQuant**。

关闭最后一个工作台标签页后，本机服务会等待 60 秒，方便刷新或重新连接。待请求完成且没有打开的桌面窗口时，只有仍需监控的价格、自选或脚本提醒会让服务继续运行。暂停或到期的提醒不计入。再次使用启动入口即可打开原工作区。

### 连接 AI 客户端

在 **设置 → Agent 接入** 选择 Codex、Claude Code 或 Qoder，运行生成的安装命令，再执行输出的 `mcp add` 命令。WorkBuddy 请添加[自定义 MCP 连接器](../docs/agent.md#workbuddy)。

新开对话，发送「调用 `get_workbench_capabilities`，只告诉我版本和工具数量」。当前版本应返回 **0.4.1 · 96 个工具**。

[接入你的 Agent](#接入你的-agent) · [Skill 与 MCP](#skill-与-mcp-如何配合) · [研究项目](../docs/projects.md) · [文档中心](../docs/README.md)

## 用 Skill 和 MCP 能做什么

**Skill** 告诉 Agent 该按什么顺序操作、要核对哪些细节。**MCP** 让它在你的工作台上执行操作、读取结果。下面两组话可以直接复制。

### 调图后还原布局，保留指标

在图表点 **切换演示**，到 **设置 → Agent 接入** 允许控制当前窗口，关闭设置。逐条发送下面三句话。

1. 保持当前标的和周期，在主图叠加布林带，把 MACD 放进独立窗格。
2. 放大 MACD，让我看清柱子是怎么变化的。
3. 还原刚才的布局，两个指标都保留。

![本机 MCP 实际添加布林带与 MACD，放大 MACD 后回到双指标布局](images/agent.zh-CN.gif)

[工作台 Skill](../skills/quant-workbench/SKILL.md) 先确认当前图表。Agent 通过 MCP 调用 `set_chart_script` 添加指标，调用 `set_workbench_view` 放大 MACD，最后用 `restore_workbench_view` 还原布局。两个指标都留在图上。

### 跑一次回测，再追问第一笔是怎么算的

> 用内置 1 小时模拟行情，跑手册里的 [EMA 5/13 示例](../skills/quant-workbench/references/mcp.md#无缓存试跑)。初始资金 10,000 美元，金叉买 1 份，死叉平仓，手续费和滑点都设为 0。给我运行编号和已平仓笔数。

[回测 Skill](../skills/quant-backtest-run/SKILL.md) 先用 `freeze_snapshot` 固定样本，再用 `run_backtest` 执行 Pine 策略。这次实测得到 **336 根 K 线、7 笔已平仓交易**。

> 沿用刚才的运行编号，只查存档，不重跑。第一笔买入价和卖出价各是多少？盈亏怎么算？

[复核 Skill](../skills/quant-backtest-audit/SKILL.md) 通过 `get_run_inputs` 核对设置，用 `get_report` 读取逐笔记录。第一笔模拟成交买入价 **109.43**，卖出价 **122.20**，买了 1 份，盈利 **12.77 美元**。数字仅用于核对演示。

**隐私提醒** · MCP 会把工具结果返回给你连接的客户端，其中可能包含本机路径、策略源码和成交记录。接入真实工作区前，先检查客户端的数据设置。请勿在对话中粘贴账号凭据或授权链接。

## 选指标时先看效果

打开 **快捷搜索**，输入 `BB`。想看价格和上下轨的关系，选布林带。只关心带子变宽还是变窄，看 BBW。想知道价格在带内的位置，看 %B。点缩略图读说明，确定后点 **添加到图表**。单独运行前端也能试。 **64 个指标 · 27 个策略** · [按用途看图选指标和策略](../docs/indicators/README.zh-CN.md#图文速查表)

![搜索 BB、查看布林带说明并添加到图表](images/picker.zh-CN.gif)

## 进阶示例 · 美联储议息日会影响策略表现吗

> 我觉得美联储议息时股价波动更大。这个现象能当开仓因子吗？用 SPY.US 日线和超级趋势，按内置的 18 组方案分别测做多、做空和双向。扣掉手续费后，跟不加过滤相比怎么样？请把过程和报告留在同一个项目里。

这个问题可以分两步验证。先看议息声明后价格波动是否更大，再看用它筛选开仓时机能否改善策略表现。

| Agent 在本机执行 | 你在工作台能复查什么 |
| --- | --- |
| **核对数据**　固定 SPY 日线和 Pine 脚本版本，按声明发布时间对齐交易日。 | 行情来源、声明原文链接、窗口内外的日期和覆盖缺口。 |
| **检验因子**　选取星期相同的非事件日作对照，再把信号延后一天测试。 | 分别查看涨跌幅和绝对涨跌幅，核对样本数及跳过原因。 |
| **跑 18 组对照回测**　3 种方向 × 3 种开仓规则（不限、仅窗口内、仅窗口外）× 2 档手续费（0.1%、0.2%）。 | 每组的净收益、最大回撤、交易次数和逐笔成交。零成交组也保留。 |

**再追问一次，核对第一笔不同的成交**

> 只看手续费 0.1% 的做空组。对比不限开仓和仅窗口内开仓，找出第一笔被过滤掉的交易。如果有，核对信号时间和声明发布时间。只查原始记录，先别重跑。

在完整工作台中准备连续的美股常规时段日线，授权写入研究项目。内置 FOMC 日历提供声明发布时间。回测按发布时间模拟，收盘判断信号，下一根开盘模拟成交。 [查看完整研究步骤](../docs/projects.md) · [接入你的 Agent](#接入你的-agent)

## 功能对比

| 用途 | GlossaQuant | TradingView | Backtrader<br><sub>开源</sub> | Freqtrade<br><sub>开源</sub> |
| --- | --- | --- | --- | --- |
| **行情与图表** | 长桥实时、腾讯或 Yahoo 日线、CSV<br>多图联动、最多四个窗口 | 自带行情、自选、联动布局 | 数据源、Python 绘图 | 加密货币 K 线、FreqUI |
| **指标与脚本** | 兼容 Pine v5/v6<br>预设、编辑器、公开脚本导入、Pine 筛选 | 原生 Pine 编辑器、社区脚本 | Python 指标与策略 | Python 加密货币策略 |
| **回测与调参** | 冻结行情、对照策略草稿、续跑参数与成本实验 | 策略报告、深度回测（按套餐） | 事件驱动回测、调参 | 回测、Hyperopt 调参 |
| **复核与留档** | 净值、回撤、逐笔成交<br>独立复验、离线 HTML | 绩效、逐笔交易、导出 | 分析器、自定义报告 | 保存结果、导出成交 |
| **提醒与交易** | 价格、自选及 Pine 提醒<br>K 线回放模拟下单 | 提醒、模拟交易、券商实盘 | 券商适配器 | 模拟运行及实盘机器人 |
| **Agent 与 API** | Codex、Claude Code、Qoder、WorkBuddy · 9 个 Skill 和 96 个 MCP 工具，支持因子检验、批量回测与逐笔复核 | 官方 MCP（按套餐） | Python API | REST API、FreqUI |

<details>
<summary>对比依据（官方文档）</summary>

- TradingView · [套餐与功能](https://www.tradingview.com/pricing/) · [策略报告](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [报告导出](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [券商接入](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[安装并启动](#在浏览器中运行-glossaquant)** · [从源码运行](#从源码运行前端)

[内置指标](#内置指标) · [四屏看盘](#四屏看盘) · [行情来源](#免费行情怎么选) · [导入 Pine](#导入-tradingview-的-pine-脚本) · [回测与复核](#三种回测方案与交叉验证) · [接入 Agent](#接入你的-agent)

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

> 如果旧版检查更新失败，请在原安装位置重新执行一次页首对应系统的命令。安装命令获取 `main` 最新源码，应用内升级按[正式标签](https://github.com/andyxsoft/GlossaQuant/tags)推送。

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

安装后可先选 **模拟行情**，在 **指标与策略 → 内置策略** 添加 **均线交叉回测**，然后在 **图表策略** 点击策略旁的 **回测**。

## 从源码运行前端

独立前端可用内置样本和本地 CSV 看图、运行 Pine 回测。实时行情、研究档案和 MCP 通过上方安装的浏览器工作台使用。

克隆仓库后，在源码目录用 Node.js 22.20 或更新版本运行。

```sh
npm ci --include=optional
npm run dev
```

1. 打开终端显示的本机地址。
2. 在 **指标与策略 → 内置策略** 勾选 **均线交叉回测**。
3. 在 **图表策略** 点击策略旁的 **回测**，查看净值、回撤和模拟成交。

运行 `npm run build` 生成前端产物。

## 内置指标

在 **指标与策略 → 内置指标** 中添加下列指标。截图使用同一份模拟行情。 [指标与示例策略手册](../docs/indicators/README.zh-CN.md)

| 指标 | 图表截图 | 看什么 |
| --- | --- | --- |
| EMA 均线交叉 | <img src="indicator-images/ema-cross.zh-CN.png" width="380" alt="K 线图上的 EMA 快线和慢线"> | 20 期和 50 期 EMA 在哪里交叉。 [计算与信号](../docs/indicators/README.zh-CN.md#ema-均线交叉) |
| RSI | <img src="indicator-images/rsi.zh-CN.png" width="380" alt="显示 30 和 70 参考线的 RSI 副图"> | 近期上涨和下跌的相对强度，取值 0 到 100。 [计算与参数](../docs/indicators/README.zh-CN.md#rsi) |
| MACD 柱图 | <img src="indicator-images/macd.zh-CN.png" width="380" alt="MACD 线、信号线和柱图"> | MACD 线与信号线的差值如何变化。 [双线与柱体](../docs/indicators/README.zh-CN.md#macd) |
| 布林带 | <img src="indicator-images/bollinger-bands.zh-CN.png" width="380" alt="布林带阴影通道与 K 线"> | 20 期均线周围的波动范围如何扩张和收窄。 [通道的计算](../docs/indicators/README.zh-CN.md#布林带) |
| Supertrend | <img src="indicator-images/supertrend.zh-CN.png" width="380" alt="带方向标记的红绿 Supertrend 追踪线"> | ATR 追踪线何时切换方向。 [参数与翻转](../docs/indicators/README.zh-CN.md#supertrend) |

## 四屏看盘

1. 打开安装版网页。macOS 可以双击 **GlossaQuant Browser.app**，也可以从原生 App 选择 **在浏览器中打开**。
2. 点顶部 **多屏 → 打开屏幕 2**，按需要再打开屏幕 3 和屏幕 4，把各窗口拖到对应显示器。
3. 每屏独立选择标的、周期、指标和布局。再次打开同一编号会恢复该屏设置。实时看盘需要连接长桥，并具备对应标的的推送权限。

| 屏幕 | 画面展示 |
| --- | --- |
| 第 1 屏 · 5 分钟 | 用 **EMA 均线交叉** 和 **RSI** 看短线趋势和动量。 |
| 第 2 屏 · 15 分钟 | 用 **布林带** 看价格波动范围，用 **MACD** 看动量。 |
| 第 3 屏 · 1 小时 | 运行 **Supertrend 回测**，在图表上定位模拟进出场。 |
| 第 4 屏 · 日线 | 用 **均线交叉回测** 比较快线与慢线的交叉信号。 |

在 **指标与策略** 中可以按脚本名或作者查找这些预设。 [社区指标来源](../src/community-presets.ts)

四屏共用自选、脚本库、历史行情和研究档案。标的、底层周期和交易时段相同的实时行情只订阅一份。等价的历史补载请求和近期报价快照也可复用。某一屏关闭后，其余窗口需要的行情会继续更新。

## 免费行情怎么选

**所有依赖行情的功能，优先用长桥数据开发与验证。** 长桥 OpenAPI 覆盖美股、港股和 A 股等市场，支持多周期历史 K 线与行情推送。符合条件的账号可用免费基础行情，实际覆盖和更新时效取决于市场与账号权限。 [长桥行情覆盖](https://open.longbridge.com/zh-CN/docs) · [行情定价](https://open.longbridge.com/zh-CN/pricing)

**长桥覆盖下表中的行情功能，需要看盘、追踪策略信号或接收提醒时优先选长桥。** 腾讯行情和 Yahoo Finance 在本应用中提供已收盘交易日的历史日线，可用于看历史图表和回测。

| 本应用接入的数据维度 | 长桥（首选） | 腾讯行情 | Yahoo Finance |
| --- | --- | --- | --- |
| 覆盖的股票市场 | 美股、港股、沪深 A 股 | 港股、沪深 A 股 | 美股、港股、沪深 A 股 |
| 历史日线 | 有 | 有，限已收盘交易日 | 有，限已收盘交易日 |
| 分钟线等多周期历史 K 线 | 有 | 仅日线 | 仅日线 |
| 盘中报价和实时更新 | 有，按市场和账号权限 | 无 | 无 |
| 行情订阅推送、图表盘中更新 | 有，按市场和账号权限 | 无 | 无 |
| 盘前盘后行情 | 有，限支持的市场和标的 | 无 | 无 |
| 价格、自选及 Pine 实时提醒 | 有 | 无 | 无 |
| 证券资料、新闻和公司事件 | 有 | 无 | 无 |
| 盘口和逐笔成交 | 有 | 无 | 无 |
| 交易日历与交易所状态 | 有 | 无 | 无 |
| 股票筛选和 Pine 筛选 | 有 | 无 | 无 |
| 冻结样本与历史回测 | 有 | 有 | 有 |
| 价格口径 | 默认不复权，部分图表周期支持前复权 | 不复权 | 按拆股调整 |
| 接入条件 | 注册开户、开通 OpenAPI 并授权，符合条件的账号可用免费基础行情 | 免注册 | 免注册 |

### 免注册打开历史日线

安装工作台后，在主图上方点 **行情来源**，选择腾讯行情或 Yahoo Finance，再输入 `700.HK` 或 `AAPL.US` 等支持的代码。回测时可以在 **回测 → 在线历史行情** 选择来源和日期范围，报告会记录数据来源和价格口径。

### 接入长桥行情

1. 在长桥 App 注册并开户。 [长桥美国开户指南](https://longbridge.com/us/en/support/articles/17852034260879)
2. 为账号开通 OpenAPI 权限。 [OpenAPI 开通说明](https://open.longbridge.cn/zh-CN/docs)
3. 在工作台打开 **设置 → 数据接入 → 在线数据接入**，点击 **连接长桥**。选择 **已有长桥账号** 后继续在浏览器完成授权，或选择 **还没有长桥账号** 查看新加坡开户活动。 [长桥新加坡开户活动](https://sg.longbridge.com/VnDyu48KLm6qRJSS6j)

符合条件的账号可用免费基础行情，部分高级行情需要另行订阅。 [长桥行情定价](https://open.longbridge.com/zh-CN/pricing)

![英文界面的长桥 OpenAPI 设置和开户指南](images/longbridge-setup.png)

### CSV 和模拟行情

用内置模拟行情看图和验证 Pine 策略，直接打开就能用。已有本地数据时，打开 **回测**，导入包含 `time,open,high,low,close,volume` 列的 CSV，再确认标的和周期。对照多次回测时，使用相同的冻结样本和复权口径。

## 导入 TradingView 的 Pine 脚本

安装完整版后，工作台可通过发布链接读取 TradingView 的公开 Pine 源码，并保存到本机脚本库。

1. 在 TradingView 打开一项能查看源码的公开指标或策略，复制该发布页的链接。
2. 在工作台点 **指标与策略 → 添加 TradingView 链接**，粘贴链接，选择 **导入并添加到图表**。
3. 指标可叠加到图表。策略可点击旁边的 **回测**，用当前图表样本运行。

![英文 TradingView 脚本导入窗口，已填入公开发布链接](images/tradingview-import.png)

[试用截图里的公开脚本](https://www.tradingview.com/script/rfqg1mLY/)

自己的脚本也能用。把完整源码粘贴到 **Pine 编辑器**，或打开本地 `.pine` 文件。受保护或仅限邀请的公开发布可以收藏链接，取得有权使用的源码后再导入。脚本需与本机 Pine 引擎兼容。 [TradingView 发布类型](https://www.tradingview.com/support/solutions/43000482573-what-are-the-different-types-of-published-scripts/)

## 图表研究功能

### 在一个窗口联动多图

点 **添加副图** 可开启双图布局或最多四张图的网格。各张图可以独立选标的、周期和指标，也可以联动十字线或时间范围，在几张图上查看同一时刻。用 **布局 → 管理图表布局** 保存常用配置。

### 回放 K 线和模拟下单

点 **K 线回放** 选历史起点，可以逐根推进，也可以调速播放。展开 **回放模拟交易**，设置初始资金、手续费和数量。市价单在下一根回放 K 线开盘时模拟成交，面板会显示委托记录、持仓、现金和净值。

### 筛选股票和 Pine 信号

打开 **选股器**，按价格、涨跌幅、市值、成交额、估值或受支持的日线 RSI、MACD 信号筛选长桥覆盖的证券。常用条件可以保存，结果可以直接在图表上打开。用 **Pine 筛选** 可以选一个指标，批量查看它在自选标的上的输出。

### 设置价格、自选和脚本提醒

用 **价格提醒** 监测单个标的的阈值，用 **自选提醒** 监测列表或分组的成员，也可通过 **脚本提醒** 跟踪受支持的 Pine 条件、调用或模拟成交。只要本机工作台服务仍在运行，关闭浏览器窗口后也会检查已保存的规则。重新打开提醒面板即可查看规则和触发历史。

在长桥分钟或小时图表应用指标后，点 **脚本提醒 → 新建提醒**。选择 **盘中实时**，再选择指标输出、Pine 命名条件或 `alert()`，即可按长桥盘中 K 线更新计算。需要分别收到买入和卖出通知时，可为两种条件各建一条规则。只在 K 线收盘计算的信号可以选择 **收盘确认**。策略的模拟成交提醒沿用收盘确认。

点 **开启系统通知** 接收桌面横幅。需要停止监控时，在对应规则上点 **暂停**；只想保留触发记录时，点 **关闭系统通知**。

## 研究项目

同一个项目可以固定多份脚本修订、多个标的和行情快照。换一个会话，仍可按项目和任务 ID 找回当时的证据。

- **继续上次的实验**　打开议息项目，列出已完成和失败的组合。只继续中断的任务，保留原报告。
- **再加一个因子**　在同一份快照上算 20 日动量，选两个因子都有数据的日期，与议息窗口因子比较。把最后一年留作样本外检验。
- **复核结论**　交易减少能解释多少回撤变化？把能确认的事实、证据不足的地方和运行 ID 一起写进项目记录。
- **导出对照报告**　把同一份行情上的基线和过滤组做成离线 HTML 对照页，给我本机文件链接。

[项目入门与断点续跑](../docs/projects.md)

## 三种回测方案与交叉验证

| 引擎 | 用途 |
| --- | --- |
| **PineTS** | 在当前图表或冻结样本上运行兼容的 Pine 策略，查看净值、回撤和模拟成交。 |
| **OpenPineScript** | 用同一份 Pine 源码、冻结行情和生效参数，对受支持的策略进行独立复验。报告列出核对范围和各项首处分歧。 |
| **ML4T Backtest（Python）** | 在同一份冻结样本上运行内置的 SMA 或 EMA 双均线交叉模板，与等价规则的 Pine 结果对照。 |

交叉验证时，先对齐信号规则、初始资金、下单数量、费用和成交时点，再对比各引擎共同覆盖的模拟成交、费用和净值。

![英文独立复验报告，逐项核对 PineTS 与 OpenPineScript 的 SMA 策略结果](images/independent-verification.png)

*图中是 SMA 演示的 PineTS 与 OpenPineScript 复验结果。ML4T 在同一份样本上独立计算出的期末净值也一致。*

### 保存、重开和对照报告

可以用已保存的历史行情、导入自己的 CSV，或用内置演示样本试跑。在本机工作台冻结样本并保存运行，随后可在 **历史回测** 用运行 ID 重开结果，也可导出可交互的离线 HTML。

用同一份样本比较基线和候选，可以查看净值、回撤和成交笔数的变化。

在 **参数与成本实验** 中，对同一份冻结样本测试多组参数和费率。实验保存进度，支持续跑。归档报告记录预热区间、计分区间、策略输入和成本设置。

<table width="100%">
  <tr>
    <th width="50%">离线回测报告</th>
    <th width="50%">两次回测对照</th>
  </tr>
  <tr>
    <td><a href="images/backtest-report.png"><img src="images/backtest-report.png" alt="离线报告中的性能指标、价格图和净值曲线" width="420"></a></td>
    <td><a href="images/run-comparison.png"><img src="images/run-comparison.png" alt="同一份行情样本上的两条策略净值曲线" width="420"></a></td>
  </tr>
</table>

## 接入你的 Agent

Agent 可以按来源选择本机已保存的长桥、腾讯、Yahoo Finance 或导入的 CSV 行情，冻结或复用快照，检查 Pine 参数，运行成本或参数不同的候选方案，并读取原始输入、成交和净值。关闭工作台界面后仍可使用研究工具。 [接入步骤、场景示例与 MCP 参数参考](../skills/quant-workbench/references/mcp.md)

| 客户端 | 接入方式 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | 在 **设置 → Agent 接入** 选择 **Codex**。运行生成的安装命令，再执行输出中的 `codex mcp add` 命令。 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | 同一位置选择 **Claude Code**，运行安装命令，再执行输出中的 `claude mcp add` 命令。 |
| [Qoder](https://docs.qoder.com/cli/mcp-servers) | 选择 **Qoder**，安装后执行输出中的 `qoder mcp add` 命令。使用 IDE 时也可在 MCP 设置中手动配置 STDIO。 |
| [WorkBuddy](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector) | 进入 **连接器 → 自定义连接器 → 添加 MCP**，按 [本地配置示例](../docs/agent.md#workbuddy) 添加 `quant_workbench`。 |
| DeepSeek Harness | 使用项目的 `skills/`，在 Harness 的 MCP 客户端里配置工作台的本机 STDIO 命令。 [MCP 配置](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) · [Skills 配置](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) |

手动接入时，将命令设为**已安装的工作台程序**，首个参数设为 `--research-mcp`。独立工作区可追加 `--data-dir` 和工作区绝对路径。需要让 Agent 操作图表时，在当前界面开启控制许可。Agent 的模型使用费由各自服务商决定。

**在新会话里先试一次只读检查**

> 使用 `quant_workbench` 调用 `get_workbench_capabilities`。告诉我连到了哪个工作区、能用哪些研究工具，再查一下已有项目和 FOMC 数据覆盖。先别下载数据、写入或回测。

可以直接把这段交给 Agent

> 写一个 Pine EMA 双均线交叉策略，把 5/13 和 8/21 存为两份草稿，用同一份冻结行情分别回测，再比较收益、回撤、成交笔数和费用。

### Skill 与 MCP 如何配合

你只需说研究目标。Skill 告诉 Agent 怎样拆解任务和检查结果，Agent 通过 MCP 调用本机工作台执行这些步骤。MCP 接口第 6 版提供 **1 个能力查询、66 个研究工具和 29 个工作台工具**。下表列出常用组合。

| 你可以直接说 | 用到的 Skill | MCP 调用示例 |
| --- | --- | --- |
| 把右图切到 SPY 日线。 | [工作台](../skills/quant-workbench/SKILL.md) | `get_workbench_views`<br>`set_chart_market` |
| 扫描我的自选股，列出符合条件的标的。 | [工作台](../skills/quant-workbench/SKILL.md) | `start_screener`<br>`get_screener_scan` |
| 找回上次的项目，确认数据覆盖。 | [项目管理](../skills/quant-project/SKILL.md)<br>[数据核查](../skills/quant-data/SKILL.md) | `get_project_overview`<br>`get_source_coverage` |
| 用 Pine 写一个新版本，保留基线，在同一快照上回测。 | [Pine 编写](../skills/pine-script-authoring/SKILL.md)<br>[回测](../skills/quant-backtest-run/SKILL.md) | `fork_draft`<br>`run_draft_backtest` |
| 检验议息窗口，再比较动量和波动率。 | [因子研究](../skills/quant-factor-research/SKILL.md) | `run_event_study`<br>`compare_factors` |
| 先检查计划，再继续上次中断的批量回测。 | [任务规划](../skills/quant-research-planning/SKILL.md) | `validate_research_task`<br>`resume_research_task` |
| 查第一笔不同的成交，把证据写进项目。 | [回测复核](../skills/quant-backtest-audit/SKILL.md)<br>[研究报告](../skills/quant-research-report/SKILL.md) | `compare_project_results`<br>`append_project_note` |

创建项目、写入指定项目、控制当前窗口分别授权。窗口关闭后仍可查已有研究档案。批量任务由客户端分步推进，断线后可按原任务 ID 继续。策略订单只做模拟。

## 本机工作台架构

浏览器连接电脑上的本机服务，由服务管理行情、提醒和工作区。浏览器关闭后，MCP 依然可以操作已保存的研究档案。

```mermaid
flowchart TB
    Browser["浏览器工作台"] <-->|HTTP| Service["本机工作台服务"]
    Desktop["macOS 桌面窗口"] <-->|IPC| Service
    Providers["行情提供商"] --> Service
    Service <--> Storage[("SQLite 与研究档案")]
    Service <--> Research["研究引擎"]
    Agent["Agent 通过本机 MCP"] <-->|STDIO| Research
    Research <--> Storage
```

## 文档

- [文档索引](../docs/README.md)
- [内置指标与示例策略](../docs/indicators/README.zh-CN.md)
- [连接长桥行情](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [Agent 工具参考](../skills/quant-workbench/references/mcp.md)
- [架构与研究流程（英文）](../docs/architecture.md)
- [版本记录](../CHANGELOG.md)

随附社区 Pine 脚本的署名、来源及许可证见各自源码。 [GPL-3.0 全文](../public/licenses/GPL-3.0.txt)
