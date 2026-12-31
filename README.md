<p align="center">
  <img src="src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant app icon">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>Would a slower moving average have kept you out of that losing trade?</strong></p>

<p align="center">Open a chart in GlossaQuant and ask <strong>Codex, Claude Code, Qoder or WorkBuddy</strong> to test a change. You can follow up about any simulated trade. The charts and reports live on your computer.</p>

<p align="center">
  <strong aria-current="page">English</strong> · <a href="readme/README.zh-CN.md">简体中文</a> · <a href="readme/README.zh-TW.md">繁體中文</a> · <a href="readme/README.ja.md">日本語</a> · <a href="readme/README.ko.md">한국어</a>
</p>

## Install in one command

Open a terminal in any folder and run the command for your system. It downloads `main` from GitHub, sets up the build tools and dependencies, compiles GlossaQuant locally and removes the temporary source files. You can start without Git, Node.js or Rust. Stay online until the installation finishes.

**macOS 13.5+ · Ubuntu 24.04 Desktop**

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh'
```

**Windows 11 x64 · PowerShell**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.ps1').Content))
```

<details>
<summary>Ubuntu without curl</summary>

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

When installation finishes, close the terminal. Open the icon for your system to start the local service and load the chart in your default browser.

| System | Where to find the icon |
| --- | --- |
| macOS | In Finder, press **⇧⌘G**, enter `~/Applications` and double-click **GlossaQuant Browser.app**. |
| Windows | Start → **GlossaQuant** |
| Ubuntu | Applications → **GlossaQuant** |

For a first look without a brokerage account, click **Switch demo** above the chart. To load market data, choose **Market data source**.

[Install locations and options](#run-glossaquant-in-your-browser)

Closed the tab by accident? You have 60 seconds to reconnect. Once pending requests finish, the service shuts down unless a desktop window is open or an active alert still needs monitoring. Paused and expired alerts don't keep it running.

### Connect your AI client

In **Settings → Agent access**, generate the setup command for Codex, Claude Code or Qoder. Run it, then run the printed `mcp add` command. For WorkBuddy, add a [custom MCP connector](docs/agent.md#workbuddy).

Start a new chat and ask “Can you reach GlossaQuant? Which workspace am I using?” If you keep separate workspaces for different projects, check the path before you go any further.

### Update GlossaQuant

Ask “Is there an update for GlossaQuant?” to check. Say “Go ahead and upgrade” to install it. You can also run the installed executable with `--check-update` or `--upgrade`. Save your work and let the service exit before upgrading. If your copy predates these commands, [update it once using the original installer](docs/agent.md#upgrading-an-existing-installation).

[Connect your agent](#connect-your-agent) · [Skills and MCP](#how-skills-and-mcp-work-together) · [Research projects](docs/projects.md) · [Documentation](docs/README.md)

## What Skills and MCP do together

Try changing a chart, then walk through one trade using the built-in demo prices. You can ask follow-up questions in the same chat.

### Take a closer look at MACD

Choose **Switch demo**, allow control of this window in **Settings → Agent access**, then close Settings. Send one message at a time.

1. Add Bollinger Bands to this chart and put MACD underneath.
2. Make that bottom panel bigger so I can see the bars.
3. Go back to the previous layout. Keep both indicators.

![Local MCP adds Bollinger Bands and MACD, expands MACD, then restores the chart](readme/images/agent.en.gif)

The panels return to their original sizes. Both indicators stay on the chart. If you have two charts open, you can say “the one on the left.”

### How much did the first trade make?

> Try this on the hourly demo data. Buy one unit when the 5-period EMA crosses above the 13-period EMA. Sell when it crosses back below. Leave out fees and slippage for now.

[This example](skills/quant-workbench/references/mcp.md#无缓存试跑) starts with $10,000. It produces 7 closed trades across 336 hourly bars. Now ask about one of them.

> What did I pay on the first trade? What did I sell for, and how much did I make?

The first purchase was at $109.43 and the sale was at $122.20. With one unit and no fees, the profit came to **$12.77**. Click the trade in the report to see where it happened on the chart.

**Before sharing** · Your MCP client receives tool results, which can include local paths, scripts and trades. Check its data settings before connecting a real workspace. Keep account credentials and authorization links out of chat.

## Browse before adding

Try **Quick search → BB**. Select a thumbnail to compare the bands, their width and %B. Choose **Add to chart** when ready. You can also run the frontend demo without connecting an agent. **91 indicators · 27 strategies** · [Illustrated catalog in Chinese](docs/indicators/README.zh-CN.md#图文速查表)

Filter by type, list and purpose in the sidebar, then narrow the results with a name or author. Try `RSI divergence`, `community @everget` or `volume breakout strategy`. [TradingView coverage and gaps (Chinese)](docs/indicators/tradingview-coverage.zh-CN.md)

![Search for BB, read the Bollinger Bands preview and add it to the chart](readme/images/picker.en.gif)

## Research example · Test a Fed announcement window

> SPY seems to swing more when the Fed announces rates. Would my Supertrend strategy do better if I skipped new entries around those dates?

First, compare daily moves in SPY around announcements with moves on ordinary days. Then run the same strategy with and without the entry restriction. This example also breaks down the results by trade direction and commission.

| What the agent runs locally | What you can inspect in GlossaQuant |
| --- | --- |
| **Check the inputs.** Pin the SPY bars and Pine revision. Align statements to trading sessions by publication time. | Price source, original statement links, dates inside and outside the window, and gaps in coverage. |
| **Test the factor.** Match each event with a control on the same weekday, then test a delayed signal. | Signed returns and absolute moves side by side, sample counts and reasons for exclusions. |
| **Run 18 backtests.** 3 directions × 3 entry rules (unrestricted, inside the window, outside it) × 2 commission rates (0.1%, 0.2%). | Net returns, maximum drawdown, trade counts and individual fills for each case, including cases with no trades. |

**Look at the first trade the filter skipped**

> Take the short trades with 0.1% commission. Which trade did the filter skip first? Had the Fed released its statement by then? Use the saved results.

Use continuous US regular-session daily bars and a project with write access. The bundled FOMC calendar supplies publication times. Bring your own price data. The example checks signals at the close and simulates fills at the next open. [Follow the full study](docs/projects.md) · [Connect your agent](#connect-your-agent)

## Feature comparison

| Workflow | GlossaQuant | TradingView | Backtrader<br><sub>open source</sub> | Freqtrade<br><sub>open source</sub> |
| --- | --- | --- | --- | --- |
| **Data & charts** | Live Longbridge, Tencent/Yahoo daily bars, CSV<br>Linked charts and up to four windows | Market data, watchlists and linked layouts | Data feeds and Python plots | Crypto candles and FreqUI |
| **Indicators & scripts** | Compatible Pine v5/v6<br>Presets, editor, public-script imports and screening | Native Pine Editor and Community Scripts | Python indicators and strategies | Python crypto strategies |
| **Backtest & tune** | Freeze bars, compare drafts and resume parameter or cost experiments | Strategy Report and plan-based Deep Backtesting | Event-driven backtests and optimization | Backtests and Hyperopt |
| **Review & archive** | Equity, drawdown and fills<br>Independent checks and offline HTML | Strategy metrics, trades and exports | Analyzers and custom reports | Saved results and trade exports |
| **Alerts & trading** | Price, watchlist and Pine alerts<br>Simulated orders in Bar Replay | Alerts, paper trading and broker execution | Broker adapters | Dry runs and live crypto bots |
| **Agent & API** | Codex, Claude Code, Qoder and WorkBuddy · 9 Skills and 96 MCP tools for factor studies, batch backtests and trade review | Official MCP with plan limits | Python API | REST API and FreqUI |

<details>
<summary>Official comparison sources</summary>

- TradingView · [Plans and features](https://www.tradingview.com/pricing/) · [Strategy Report](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [Report export](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [Broker integrations](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[Install and open](#run-glossaquant-in-your-browser)** · [Run from source](#run-the-frontend-from-source)

[Indicators](#built-in-indicators) · [Four screens](#monitor-four-screens) · [Market data](#choose-a-free-market-data-source) · [Import Pine](#import-pine-scripts-from-tradingview) · [Backtests](#backtest-and-cross-check-with-three-engines) · [Agent setup](#connect-your-agent)

## Demos

<table width="100%">
  <tr>
    <th width="50%">Add indicators</th>
    <th width="50%">Run a backtest</th>
  </tr>
  <tr>
    <td><a href="readme/images/indicator-workflow.gif"><img src="readme/images/indicator-workflow.gif" alt="Adding Bollinger Bands and MACD, then adjusting the RSI period" width="420"></a></td>
    <td><a href="readme/images/strategy-backtest.gif"><img src="readme/images/strategy-backtest.gif" alt="Inspecting equity, drawdown and simulated fills in a Supertrend backtest" width="420"></a></td>
  </tr>
  <tr>
    <td valign="top">Overlay Bollinger Bands and open MACD in its own pane.</td>
    <td valign="top">Select a simulated fill to locate the entry and exit on the chart.</td>
  </tr>
</table>

Both demos use built-in simulated data. Open either image for a full-size view.

## Run GlossaQuant in your browser

If macOS prompts for Apple Command Line Tools, finish installing them and rerun the command. Ubuntu may ask for `sudo` to install system packages. Windows may ask for administrator approval for C++ Build Tools or the Windows SDK.

On Ubuntu and Windows, the installer also prepares the independent research engines. On macOS, the browser installer reuses any engines already in your workspace.

<details>
<summary>Optional on macOS · Install the native app alongside the browser launcher</summary>

Use this command for **GlossaQuant.app** and the independent research engines, including when updating an existing native installation. Both launchers use the same workspace by default.

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh -s -- --desktop'
```

</details>

> To update an older installation, close the workbench and reinstall in the same location. Use the macOS option above for a native installation, or the command at the top of the page for the browser version. The installer builds the latest `main`. The in-app updater follows [version tags](https://github.com/andyxsoft/GlossaQuant/tags).

### Default install locations

| Platform | Fresh install location | Launcher |
| --- | --- | --- |
| macOS | `~/Library/Application Support/GlossaQuant/web/` | The launcher stays at `~/Applications/GlossaQuant Browser.app`. |
| Ubuntu | `~/.local/opt/GlossaQuant/` | Open **GlossaQuant** from the applications menu. |
| Windows | `%LOCALAPPDATA%\GlossaQuant\` | Open **GlossaQuant** from the Start menu. |

### Custom install paths

<details>
<summary>Show custom commands, shortcuts and source installation</summary>

Set `WORKBENCH_INSTALL_DIR` to an absolute path, then run the corresponding installer above.

```sh
export WORKBENCH_INSTALL_DIR="$HOME/Tools/GlossaQuant"
```

```powershell
$env:WORKBENCH_INSTALL_DIR = 'D:\Apps\GlossaQuant'
```

Use a separate absolute path for `WORKBENCH_DATA_DIR` to choose a workspace. The launcher remembers it. Set the same paths again when reinstalling.

The launcher stays at `~/Applications/GlossaQuant Browser.app`. Ubuntu creates `~/.local/share/applications/quant-workbench.desktop` by default, or places it in `$XDG_DATA_HOME/applications/` when set. Windows creates `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`.

With an existing checkout and Node.js 22.20+ with npm, run `npm run workbench:install` in the repository root. Use `npm run workbench:install -- --check` to check prerequisites only. Without npm, use the scripts below.

| Platform | Command |
| --- | --- |
| macOS | `sh scripts/setup.sh --browser-only` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

For a first backtest in the installed workbench, click **Switch demo**, add **EMA crossover backtest** under **Indicators and strategies → Built-in strategies**, then choose **Backtest** beside the strategy in **Chart strategies**.

## Run the frontend from source

The standalone frontend supports charts and Pine backtests with built-in data or your CSV files. Use the browser workbench above for live market data, saved research, and MCP.

In a checkout, run these commands with Node.js 22.20 or later.

```sh
npm ci --include=optional
npm run dev
```

1. Open the local address printed in the terminal.
2. Select **EMA crossover backtest** under **Indicators and strategies → Built-in strategies**.
3. Click **Backtest** beside the strategy in **Chart strategies** to see equity, drawdown and simulated trades.

Run `npm run build` to create a production build of the frontend.

## Built-in indicators

Add these from **Indicators and strategies → Built-in indicators**. The screenshots use the same simulated price series. [Indicator guide and example strategies](docs/indicators/README.md)

| Indicator | Chart preview | What it shows |
| --- | --- | --- |
| EMA crossovers | <img src="readme/indicator-images/ema-cross.en.png" width="380" alt="Fast and slow EMA lines on a candlestick chart"> | Where the 20- and 50-bar EMAs cross. [Calculation and signals](docs/indicators/README.md#ema-crossovers) |
| RSI | <img src="readme/indicator-images/rsi.en.png" width="380" alt="RSI in a separate pane with 30 and 70 guides"> | Relative strength of recent gains and losses on a 0–100 scale. [Calculation and settings](docs/indicators/README.md#rsi) |
| MACD histogram | <img src="readme/indicator-images/macd.en.png" width="380" alt="MACD and signal lines with a histogram"> | How the gap between MACD and its signal line changes. [Lines and histogram](docs/indicators/README.md#macd) |
| Bollinger Bands | <img src="readme/indicator-images/bollinger-bands.en.png" width="380" alt="Candlesticks within a shaded Bollinger Bands channel"> | How the range around the 20-bar average widens and narrows. [Band calculation](docs/indicators/README.md#bollinger-bands) |
| Supertrend | <img src="readme/indicator-images/supertrend.en.png" width="380" alt="Green and red Supertrend lines with direction markers"> | Direction changes along an ATR-based trailing line. [Parameters and flips](docs/indicators/README.md#supertrend) |

## Monitor four screens

1. Open the **installed browser workbench**. On macOS, use **GlossaQuant Browser.app** or choose **Open in Browser** from the native app.
2. In the top toolbar, choose **Multi-screen → Open screen 2**, then open screens 3 and 4 as needed. Each opens in a browser tab. Drag a tab to a different display if needed.
3. Set the symbol, interval, indicators, and layout in each tab. Reopen the same screen number to restore its chart setup. For live charts, connect a Longbridge account with streaming access for the instruments you want to follow.

| Screen | What to look for |
| --- | --- |
| 1 · 5 min | Follow short-term momentum with **EMA crossovers** and **RSI**. |
| 2 · 15 min | Track the price range with **Bollinger Bands** and momentum with **MACD**. |
| 3 · 1 hour | Run a **Supertrend backtest** and find simulated entries and exits on the chart. |
| 4 · Daily | Compare fast and slow averages with an **EMA crossover backtest**. |

Find the presets under **Indicators and strategies**, or search by script name or author. [Community indicator sources](src/community-presets.ts)

Opening the homepage twice in the same browser gives each tab an independent chart session. Reloading a valid session restores its screen. All tabs share the same watchlists, script library, historical data, and saved research. The local service reuses one live subscription when tabs request the same symbol, source interval, and trading session. It also shares equivalent history requests and recent quote snapshots. Closing a tab releases its subscriptions once the remaining tabs no longer need them.

## Choose a free market data source

For a daily chart or a quick backtest, try Tencent Quotes or Yahoo Finance. Both provide daily bars for completed trading sessions.

For intraday charts, live signals or alerts, connect Longbridge. It offers historical bars and quote updates for US, Hong Kong and mainland Chinese markets. Basic data is free for eligible accounts. Coverage and delays depend on your market and permissions. [Longbridge coverage](https://open.longbridge.com/docs#quote-coverage) · [Market data pricing](https://open.longbridge.com/pricing)

| Data in GlossaQuant | Longbridge (recommended) | Tencent Quotes | Yahoo Finance |
| --- | --- | --- | --- |
| Supported stocks | US, Hong Kong, Shanghai and Shenzhen | Hong Kong, Shanghai and Shenzhen | US, Hong Kong, Shanghai and Shenzhen |
| Historical daily bars | Yes | Yes, completed sessions | Yes, completed sessions |
| Intraday history and multiple intervals | Yes | Daily only | Daily only |
| Intraday quotes and live updates | Yes, subject to entitlement | No | No |
| Streaming quotes and chart updates | Yes, subject to entitlement | No | No |
| Pre-market and after-hours data | Yes, for supported markets and symbols | No | No |
| Live price, watchlist, and Pine alerts | Yes | No | No |
| Security profiles, news, and company events | Yes | No | No |
| Order book and tick-by-tick trades | Yes | No | No |
| Exchange calendar and session status | Yes | No | No |
| Stock and Pine screeners | Yes | No | No |
| Frozen samples and historical backtests | Yes | Yes | Yes |
| Price basis | Unadjusted by default. Some charts support forward adjustment. | Unadjusted | Split-adjusted |
| Account setup | Account, OpenAPI, and authorization. Free basic data for eligible accounts. | No account required | No account required |

### Open a daily chart without an account

In the installed workbench, choose **Market data source** above the main chart, select Tencent Quotes or Yahoo Finance, and enter a ticker such as `700.HK` or `AAPL.US`. For backtests, use **Backtest → Online price history** to set the provider and date range. The report records the source and price adjustment basis.

### Connect Longbridge

1. Open an account in the Longbridge app. [Longbridge US account opening guide](https://longbridge.com/us/en/support/articles/17852034260879)
2. Activate OpenAPI access for the account. [OpenAPI setup](https://open.longbridge.com/docs)
3. In the workbench, open **Settings → Data Sources → Online Data Sources** and choose **Connect Longbridge**. Select **I have a Longbridge account** and continue to browser authorization, or select **I need a Longbridge account** to see the Singapore signup offer. [Longbridge Singapore signup offer](https://sg.longbridge.com/VnDyu48KLm6qRJSS6j)

Eligible accounts include free basic market data. Some advanced feeds require a subscription. [Longbridge market data pricing](https://open.longbridge.com/pricing)

![English Longbridge OpenAPI settings and account setup guide](readme/images/longbridge-setup.png)

### CSV and simulated data

Start with the built-in simulated prices to learn the charts and test Pine strategies without an account. For your own data, open **Backtest**, import a CSV with `time,open,high,low,close,volume` columns, and confirm the symbol and interval. Keep each data source and price-adjustment basis consistent when comparing frozen runs.

## Import Pine scripts from TradingView

The installed workbench can read public Pine source from TradingView publication links and save it to your script library.

1. Copy the TradingView publication URL for an indicator or strategy with visible source code.
2. In **Indicators and strategies → Add TradingView link**, paste the URL and choose **Import and add to chart**.
3. Plot the imported indicator or choose **Backtest** next to an imported strategy.

![English TradingView script import dialog with a public publication URL](readme/images/tradingview-import.png)

[Try the same public script](https://www.tradingview.com/script/rfqg1mLY/)

To bring your own code, paste the complete source into the **Pine editor** or open a local `.pine` file. Protected and invite-only public publications can be saved as links. To run one locally, supply source you have permission to use. Local execution supports compatible Pine scripts. [TradingView publication types](https://www.tradingview.com/support/solutions/43000482573-what-are-the-different-types-of-published-scripts/)

## Chart and research features

### Link charts in one window

Choose **Add chart** to build a two-chart layout or a grid with up to four charts. Each chart can have its own symbol, interval, and indicators. Link crosshairs or time ranges to inspect the same moment across charts. Use the **Layout** menu to save a setup and reopen it later.

### Replay bars and simulate orders

On a chart, choose **Bar replay** and pick a historical starting point. Step forward one bar at a time or play at your chosen speed. Open the paper-trading panel to set capital, commission, and size. A market order fills at the next replay bar’s open, and the panel shows the order record, position, cash, and equity.

### Screen stocks and Pine signals

Use **Stock screener** to filter Longbridge stocks by price, change, market cap, turnover, valuation, or supported daily RSI and MACD signals. Save recurring filter sets and open a result on the chart. Use **Pine screener** to select an indicator and check its outputs across a watchlist.

### Set price, watchlist, and Pine alerts

Use **Price alerts** for threshold conditions on an individual symbol, **Watchlist alerts** for members of a list or group, and **Script alerts** for supported Pine conditions, calls, or simulated fills. The local workbench service monitors saved rules while it is running, including after the browser window closes. Reopen the alert panels to review the rules and trigger history.

## Research projects

A project keeps the exact script versions, symbols and prices you used together. In a new chat, you can pick up by asking about “the Fed study we worked on last week.”

- Which tests finished and which failed? Resume just the interrupted ones and keep the old reports.
- Does 20-day momentum tell us anything more? Compare it with the Fed signal on matching dates. Save the last year for a final test.
- Did drawdown shrink just because we traded less? Save what we know and what's still unclear, with links to the reports.
- Put the filtered and unfiltered results side by side in a file I can open offline.

[Research projects and recovery](docs/projects.md)

## Backtest and cross-check with three engines

| Engine | What to use it for |
| --- | --- |
| **PineTS** | Run compatible Pine strategies on the chart or a frozen sample, then inspect equity, drawdown, and simulated trades. |
| **OpenPineScript** | Independently rerun a supported Pine strategy using the original source, frozen market data, and inputs. The report shows what was checked and the first difference for each field. |
| **ML4T Backtest (Python)** | Run a built-in SMA or EMA crossover template on the same frozen sample. Compare it with the corresponding Pine rules using matching assumptions. |

Choose **Data replay** in the strategy backtest panel to play the selected chart preview or a saved run. Check **Replay after run** to start playback when the next backtest finishes. Candles, volume, simulated fills and closing equity advance together. In **Full screen**, use **Candles only** to expand the price chart. Switching views preserves your place.

Align the signal rules, starting capital, order sizes, fees, and fill timing. Compare the outputs the engines share, such as simulated trades, fees, and equity.

[Review a Pine backtest](docs/agent.md#pine-backtest-review) to see why an order went unfilled and why closing equity drawdown can exceed intrabar drawdown.

![English independent verification report comparing an SMA backtest in PineTS and OpenPineScript](readme/images/independent-verification.png)

*The English report shows PineTS and OpenPineScript checks for the SMA demo. ML4T independently matched ending equity on the same sample.*

### Save, reopen, and compare reports

Use saved historical data, import your own CSV, or start with built-in sample data. Freeze the sample in the installed workbench to save a reproducible run. Reopen the result from **Saved backtests** using its run ID, or export an interactive HTML report.

Compare a baseline and a candidate on the same market sample to see how changes affect equity, drawdown, and trade count.

Open **Parameter and cost experiments** to compare multiple input and fee combinations on a frozen sample. Saved experiments keep progress and can resume. Reports identify the warm-up and scoring windows and retain the original strategy inputs and costs.

<table width="100%">
  <tr>
    <th width="50%">Offline report</th>
    <th width="50%">Compare two runs</th>
  </tr>
  <tr>
    <td><a href="readme/images/backtest-report.png"><img src="readme/images/backtest-report.png" alt="Offline backtest report showing performance metrics, a price chart, and an equity curve" width="420"></a></td>
    <td><a href="readme/images/run-comparison.png"><img src="readme/images/run-comparison.png" alt="Run comparison showing two strategy equity curves on the same sample" width="420"></a></td>
  </tr>
</table>

## Connect your agent

Use MCP to select saved market data from Longbridge, Tencent, Yahoo Finance, or imported CSV, then freeze or reuse a sample. Inspect Pine inputs, run a draft with experimental settings, and audit the saved inputs, trades, and equity. Research commands work while the workbench window is closed. [Setup, examples, and MCP tool reference (Simplified Chinese)](skills/quant-workbench/references/mcp.md)

| Client | Setup |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | Choose **Codex** under **Settings → Agent access**. Run the generated command, then the printed `codex mcp add` command. |
| [Claude Code](https://code.claude.com/docs/en/mcp) | Select **Claude Code** in the same settings. Run the setup command and the printed `claude mcp add` command. |
| [Qoder](https://docs.qoder.com/cli/mcp-servers) | Select **Qoder** and follow the printed `qoder mcp add` command after setup. The IDE also accepts a local STDIO entry. |
| [WorkBuddy](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector) | Open **Connectors → Custom connector → Add MCP**. Add `quant_workbench` using the [local STDIO example](docs/agent.md#workbuddy). |
| DeepSeek Harness | Use the project's `skills/` and configure the Harness MCP client with the workbench's local STDIO command. [MCP setup](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) · [Skills setup](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) |

For manual MCP setup, use the **installed workbench executable** as the command and `--research-mcp` as its first argument. Add `--data-dir` and the absolute workspace path when using a separate workspace. Chart control requires permission in the current workbench view. Your agent provider may charge for model usage.

**Start with a read-only check in a new chat**

> Can you find my last Fed study and tell me how far the data goes? Don't download anything or run another test yet.

To revisit the moving average example, try asking

> If I switch from 5 and 13 to 8 and 21, which pair has the smaller drawdown? Use the same prices and save both reports.

### How Skills and MCP work together

Try “Switch the chart on the right to weekly.” GlossaQuant keeps the same symbol. If you've also been discussing a backtest and it's unclear which one you mean, your assistant can ask before making a change.

| What you can ask | Related Skill | What to check |
| --- | --- | --- |
| Show SPY daily on the right. Leave the left chart alone. | [Workbench](skills/quant-workbench/SKILL.md) | The symbol and interval on the right and any links between the charts. |
| Which stocks on my watchlist are down at least 3% today? | [Workbench](skills/quant-workbench/SKILL.md) | The matching stocks, percentage moves and quote times. |
| Where did we leave that study? | [Project](skills/quant-project/SKILL.md)<br>[Data](skills/quant-data/SKILL.md) | The last completed step and any gaps in the data. |
| Change the fast average from 5 to 8. Keep the original. | [Pine authoring](skills/pine-script-authoring/SKILL.md)<br>[Backtest](skills/quant-backtest-run/SKILL.md) | Trades and drawdowns for both versions over the same dates. |
| Does SPY fall more often on Fed days, or are the moves just bigger? | [Factor research](skills/quant-factor-research/SKILL.md) | The direction and size of the moves, measured separately. |
| Did yesterday's batch finish? Pick up where it left off. | [Task planning](skills/quant-research-planning/SKILL.md) | How many tests finished and what remains. |
| Find the first trade where the versions differ and save it in the project. | [Backtest audit](skills/quant-backtest-audit/SKILL.md)<br>[Research report](skills/quant-research-report/SKILL.md) | The two trade records and a note explaining the difference. |

You grant access separately for creating a project, writing to it and controlling the current window. You can read saved reports with the window closed and pick up an interrupted batch later. All trades are simulated.

<details>
<summary>Want to know how it works?</summary>

A Skill helps your assistant choose what to do and what to verify. MCP connects it to the workbench on your computer.

[9 Skills and 96 MCP tools](skills/quant-workbench/references/mcp.md)

</details>

## How the local workbench fits together

The browser connects to a service on your computer. The service manages market data, alerts, and the workspace. MCP can run saved research while the browser window is closed.

```mermaid
flowchart TB
    Browser["Browser workbench"] <-->|HTTP| Service["Local workbench service"]
    Desktop["macOS desktop window"] <-->|IPC| Service
    Providers["Market data providers"] --> Service
    Service <--> Storage[("SQLite and saved reports")]
    Service <--> Research["Research engines"]
    Agent["Agent via local MCP"] <-->|STDIO| Research
    Research <--> Storage
```

## Documentation

- [Documentation index](docs/README.md)
- [Built-in indicators and examples](docs/indicators/README.md)
- [Connect Longbridge (Chinese)](.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP tool reference (Chinese)](skills/quant-workbench/references/mcp.md)
- [Architecture and research workflow](docs/architecture.md)
- [Version history (Chinese)](CHANGELOG.md)

Included community Pine scripts carry author, source and license information in their source files. [GPL-3.0 text](public/licenses/GPL-3.0.txt)
