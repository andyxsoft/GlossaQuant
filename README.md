<p align="center">
  <img src="src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant app icon">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>Free local backtesting for compatible TradingView Pine Script strategies</strong></p>

<p align="center">
  <strong aria-current="page">English</strong> · <a href="readme/README.zh-CN.md">简体中文</a> · <a href="readme/README.zh-TW.md">繁體中文</a> · <a href="readme/README.ja.md">日本語</a> · <a href="readme/README.ko.md">한국어</a>
</p>

## Feature comparison

| Workflow | GlossaQuant | TradingView | Backtrader<br><sub>open source</sub> | Freqtrade<br><sub>open source</sub> |
| --- | --- | --- | --- | --- |
| **Data & charts** | Live Longbridge, Tencent/Yahoo daily bars, CSV<br>Linked charts and up to four windows | Market data, watchlists and linked layouts | Data feeds and Python plots | Crypto candles and FreqUI |
| **Indicators & scripts** | Compatible Pine v5/v6<br>Presets, editor, public-script imports and screening | Native Pine Editor and Community Scripts | Python indicators and strategies | Python crypto strategies |
| **Backtest & tune** | Freeze bars, compare drafts and resume parameter or cost experiments | Strategy Report and plan-based Deep Backtesting | Event-driven backtests and optimization | Backtests and Hyperopt |
| **Review & archive** | Equity, drawdown and fills<br>Independent checks and offline HTML | Strategy metrics, trades and exports | Analyzers and custom reports | Saved results and trade exports |
| **Alerts & trading** | Price, watchlist and Pine alerts<br>Simulated orders in Bar Replay | Alerts, paper trading and broker execution | Broker adapters | Dry runs and live crypto bots |
| **Agent & API** | Local MCP for saved data, drafts, backtests and reports | Official MCP with plan limits | Python API | REST API and FreqUI |

<details>
<summary>Official comparison sources</summary>

- TradingView · [Plans and features](https://www.tradingview.com/pricing/) · [Strategy Report](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [Report export](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [Broker integrations](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[Install and open](#run-glossaquant-in-your-browser)** · [Run from source](#run-the-frontend-from-source) · [Connect an agent](#skills-and-mcp) · [Read the docs](#documentation)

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

GlossaQuant runs a local service and opens the full workbench in your default browser. The installer downloads the source and any missing build tools, installs the project's dependencies and research engines, and creates a launcher.

Installation needs internet access. macOS may prompt you to install Apple Command Line Tools. Windows may prompt for administrator approval when installing Build Tools or the Windows SDK.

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

**Windows 11 x64 (PowerShell)**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.ps1').Content))
```

### Default install locations

| Platform | Fresh install location | Launcher |
| --- | --- | --- |
| macOS | `~/Applications/` | Open **GlossaQuant Browser.app** in Finder. **GlossaQuant.app** opens the same workbench in a desktop window. |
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

macOS creates links for both app bundles in `~/Applications`. Ubuntu creates `~/.local/share/applications/quant-workbench.desktop` by default, or places it in `$XDG_DATA_HOME/applications/` when set. Windows creates `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`.

If you already have the source, run the installer for your platform from the repository root.

| Platform | Command |
| --- | --- |
| macOS | `sh scripts/setup.sh` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

## Run the frontend from source

The standalone frontend supports charts and Pine backtests with built-in data or your CSV files. Use the browser workbench above for live market data, saved research, and MCP.

In a checkout, run these commands with Node.js 22.20 or later.

```sh
npm ci --include=optional
npm run dev
```

1. Open the local address printed in the terminal.
2. Select **EMA crossover backtest** under **Indicators and strategies → Workbench strategy examples**.
3. Click **Backtest** beside the strategy in **Chart strategies** to see equity, drawdown and simulated trades.

Run `npm run build` to create a production build of the frontend.

## Skills and MCP

In **Settings → Agent access**, copy the setup command for Codex or Qoder. It installs four Skills and prints the STDIO registration command for `quant_workbench`.

Use local MCP to freeze data, run backtests and read reports. Enable Agent control in the workbench before operating the active chart.

- [Connect to the workbench](skills/quant-workbench/SKILL.md) · [Write and review Pine scripts](skills/pine-script-authoring/SKILL.md) · [Run a backtest](skills/quant-backtest-run/SKILL.md) · [Audit a backtest](skills/quant-backtest-audit/SKILL.md)

The installed executable also accepts `--agent-setup codex` or `--agent-setup qoder`. The MCP entry point is `--research-mcp`. Keep `--data-dir` in the registration command if you use a separate workspace.

## Documentation

- [Documentation index](docs/README.md)
- [Built-in indicators and examples](docs/indicators/README.md)
- [Connect Longbridge (Chinese)](.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP tool reference (Chinese)](skills/quant-workbench/references/mcp.md)
- [Architecture and research workflow](docs/architecture.md)
- [Version history (Chinese)](CHANGELOG.md)

Included community Pine scripts carry author, source and license information in their source files. [GPL-3.0 text](public/licenses/GPL-3.0.txt)
