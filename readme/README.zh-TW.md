<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant 應用程式圖示">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>免費的本機 TradingView Pine Script 回測工作台</strong></p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong aria-current="page">繁體中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

## 功能比較

| 用途 | GlossaQuant | TradingView | Backtrader<br><sub>開源</sub> | Freqtrade<br><sub>開源</sub> |
| --- | --- | --- | --- | --- |
| **行情與圖表** | 長橋即時行情、騰訊或 Yahoo 日線、CSV<br>圖表連動、最多四個視窗 | 平台行情、自選、連動版面 | 資料來源與 Python 繪圖 | 加密貨幣 K 線、FreqUI |
| **指標與腳本** | 相容 Pine v5/v6<br>範例、編輯器、公開腳本匯入、Pine 篩選 | 原生 Pine 編輯器、社群腳本 | Python 指標與策略 | 加密貨幣 Python 策略 |
| **回測與調參** | 凍結行情、比對策略草稿、續跑參數與成本實驗 | 策略報告、依方案提供深度回測 | 事件驅動回測與參數最佳化 | 回測與 Hyperopt |
| **複驗與保存** | 淨值、回撤、逐筆成交<br>獨立複驗、離線 HTML | 績效、交易明細、匯出 | 分析器與自訂報告 | 保存結果、匯出成交 |
| **提醒與交易** | 價格、自選及 Pine 提醒<br>K 線回放模擬下單 | 提醒、紙上交易、券商實盤 | 券商介接 | 模擬運行與實盤機器人 |
| **Agent 與 API** | 本機 MCP 讀取行情、草稿、回測與報告 | 官方 MCP（依方案） | Python API | REST API、FreqUI |

<details>
<summary>官方比較資料</summary>

- TradingView · [方案與功能](https://www.tradingview.com/pricing/) · [策略報告](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [報告匯出](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [券商串接](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[安裝並啟動](#在瀏覽器中執行-glossaquant)** · [從原始碼執行](#從原始碼執行前端) · [連接 Agent](#skills-與-mcp) · [查看文件](#文件)

## 功能示範

<table width="100%">
  <tr>
    <th width="50%">疊加指標</th>
    <th width="50%">執行策略回測</th>
  </tr>
  <tr>
    <td><a href="images/indicator-workflow.gif"><img src="images/indicator-workflow.gif" alt="在 K 線加入布林帶和 MACD，然後調整 RSI 週期" width="420"></a></td>
    <td><a href="images/strategy-backtest.gif"><img src="images/strategy-backtest.gif" alt="查看 Supertrend 的淨值、回撤與逐筆模擬成交" width="420"></a></td>
  </tr>
  <tr>
    <td valign="top">將布林帶疊在主圖，並在副圖顯示 MACD。</td>
    <td valign="top">從模擬成交明細跳到進場和出場的位置。</td>
  </tr>
</table>

兩段示範都使用內建模擬行情。點選圖片可看原始尺寸。

## 在瀏覽器中執行 GlossaQuant

GlossaQuant 在本機執行服務，並在預設瀏覽器開啟完整工作台。安裝指令會下載原始碼、補齊缺少的建置工具、安裝專案相依套件和研究引擎，並建立啟動捷徑。

安裝需要網路。macOS 可能提示安裝 Apple 命令列工具。Windows 安裝 C++ 建置工具或 Windows SDK 時可能需要系統管理員核准。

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

### 預設安裝位置

| 平台 | 全新安裝位置 | 啟動方式 |
| --- | --- | --- |
| macOS | `~/Applications/` | 從 Finder 開啟 **GlossaQuant Browser.app**。**GlossaQuant.app** 會在桌面視窗開啟同一個工作台。 |
| Ubuntu | `~/.local/opt/GlossaQuant/` | 在應用程式選單開啟 **GlossaQuant**。 |
| Windows | `%LOCALAPPDATA%\GlossaQuant\` | 在開始功能表開啟 **GlossaQuant**。 |

### 自訂安裝位置

<details>
<summary>查看自訂命令、捷徑及從原始碼安裝</summary>

將 `WORKBENCH_INSTALL_DIR` 設為絕對路徑，再執行上方對應系統的安裝指令。

```sh
export WORKBENCH_INSTALL_DIR="$HOME/Tools/GlossaQuant"
```

```powershell
$env:WORKBENCH_INSTALL_DIR = 'D:\Apps\GlossaQuant'
```

macOS 在 `~/Applications` 建立兩個應用程式的連結。Ubuntu 預設寫入 `~/.local/share/applications/quant-workbench.desktop`，有設定 `XDG_DATA_HOME` 時會使用其 `applications/` 目錄。Windows 開始功能表捷徑位於 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`。

已有原始碼時，可在儲存庫根目錄執行對應指令安裝。

| 平台 | 指令 |
| --- | --- |
| macOS | `sh scripts/setup.sh` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

## 從原始碼執行前端

獨立前端可使用內建樣本或本機 CSV 查看圖表並執行 Pine 回測。即時行情、研究紀錄及 MCP 可透過上方安裝的瀏覽器工作台使用。

複製程式碼儲存庫後，在原始碼目錄中使用 Node.js 22.20 或更新版本執行。

```sh
npm ci --include=optional
npm run dev
```

1. 打開終端機顯示的本機位址。
2. 在 **指標與策略 → 工作台策略示例** 選擇 **均線交叉回測**。
3. 在 **圖表策略** 按策略旁的 **回測**，查看權益曲線、回撤與模擬成交。

執行 `npm run build` 產生前端建置結果。

## Skills 與 MCP

在 **設定 → Agent 接入** 複製 Codex 或 Qoder 安裝命令。它會安裝四個 Skill 並提供 `quant_workbench` 的 STDIO 註冊命令。

透過本機 MCP 凍結行情、執行回測並查看報告。操作目前圖表前，請在工作台啟用 Agent 控制。

- [連接工作台](../skills/quant-workbench/SKILL.md) · [編寫與審查 Pine 腳本](../skills/pine-script-authoring/SKILL.md) · [執行回測](../skills/quant-backtest-run/SKILL.md) · [複核回測結果](../skills/quant-backtest-audit/SKILL.md)

已安裝程式也支援用 `--agent-setup codex` 或 `--agent-setup qoder` 產生設定。MCP 入口為 `--research-mcp`，使用獨立工作區時請在註冊命令中保留 `--data-dir`。

## 文件

- [文件索引](../docs/README.md)
- [內建指標與範例策略](../docs/indicators/README.zh-TW.md)
- [連接長橋（簡體中文）](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP 工具參考（簡體中文）](../skills/quant-workbench/references/mcp.md)
- [架構與研究流程（英文）](../docs/architecture.md)
- [版本記錄（簡體中文）](../CHANGELOG.md)

隨附社群 Pine 腳本的作者、來源與授權資訊見各自的原始碼。 [GPL-3.0 全文](../public/licenses/GPL-3.0.txt)
