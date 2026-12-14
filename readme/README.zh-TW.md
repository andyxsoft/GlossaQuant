<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant 應用程式圖示">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>從一句交易想法開始，在本機回測，逐筆核對模擬成交</strong></p>

<p align="center"><strong>Codex、Claude Code、Qoder、WorkBuddy</strong> 都能透過 MCP 連接 GlossaQuant。使用 9 個研究 Skill 和 96 個本機工具撰寫 Pine 策略、比較回測，再從上次的專案繼續研究。</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong aria-current="page">繁體中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

## 一鍵安裝

展開對應的系統，將整段指令貼到終端機執行。安裝程式會連網下載並建置公開儲存庫的 `main` 分支。下方示範使用模擬行情，無需券商帳號。 [安裝位置與環境需求](#在瀏覽器中執行-glossaquant)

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

macOS 請開啟 **GlossaQuant Browser**，Windows 和 Ubuntu 請從應用程式選單開啟 **GlossaQuant**。

關閉最後一個工作台分頁後，本機服務會等待 60 秒，方便重新整理或重新連線。待請求完成且沒有開啟的桌面視窗時，只有仍需監控的價格、自選或腳本提醒會讓服務繼續執行。已暫停或到期的提醒不計入。請從啟動入口重新開啟原工作區。

### 連接 AI 用戶端

到 **設定 → Agent 接入** 選取 Codex、Claude Code 或 Qoder，執行安裝指令，再執行輸出的 `mcp add` 指令。WorkBuddy 請新增[自訂 MCP 連接器](../docs/agent.md#workbuddy)。

開啟新對話，傳送「呼叫 `get_workbench_capabilities`，只告訴我版本和工具數量」。目前應顯示 **0.4.0 · 96 個工具**。

[連接你的 Agent](#連接你的-agent) · [Skill 與 MCP](#skill-與-mcp-如何搭配) · [研究專案](../docs/projects.md) · [文件中心](../docs/README.md)

## Skill 與 MCP 能做什麼

**Skill** 引導 Agent 安排步驟及核對細節。**MCP** 讓它在工作台實際操作並讀取結果。試著傳送以下訊息。

### 還原圖表版面，保留新增的指標

切換到示範行情。到 **設定 → Agent 接入** 允許控制目前視窗，關閉設定後逐條傳送以下訊息。

1. 保留目前的標的與週期，在價格圖上疊加布林通道，將 MACD 放到獨立窗格。
2. 放大 MACD，讓我看清楚柱狀圖的變化。
3. 還原原來的版面，保留兩個指標。

![透過本機 MCP 加入布林通道與 MACD，放大 MACD 後還原版面](images/agent.zh-TW.gif)

[工作台 Skill](../skills/quant-workbench/SKILL.md) 先確認目前圖表。Agent 透過 MCP 呼叫 `set_chart_script` 加入指標、`set_workbench_view` 放大 MACD，再用 `restore_workbench_view` 還原版面。兩個指標都會保留。

### 執行一次回測，再核對第一筆交易

> 用內建 1 小時模擬行情執行手冊裡的 [EMA 5/13 範例](../skills/quant-workbench/references/mcp.md#无缓存试跑)。初始資金 10,000 美元，黃金交叉買入 1 單位，死亡交叉平倉，手續費與滑價均為 0。請列出執行編號及已平倉筆數。

[回測 Skill](../skills/quant-backtest-run/SKILL.md) 用 `freeze_snapshot` 固定樣本，再以 `run_backtest` 執行 Pine 策略。實測得到 **336 根 K 棒、7 筆已平倉交易**。

> 沿用剛才的執行編號，只讀取存檔。第一筆買入價、賣出價各是多少？請列出損益計算過程。

[複核 Skill](../skills/quant-backtest-audit/SKILL.md) 透過 `get_run_inputs` 確認設定，並用 `get_report` 讀取逐筆紀錄。第一筆模擬交易以 **109.43** 買入 1 單位、以 **122.20** 賣出，獲利 **12.77 美元**。數字僅供核對示範。

**隱私提醒** · MCP 會將工具結果傳回用戶端，內容可能包含本機路徑、策略原始碼和成交紀錄。連接實際工作區前請先確認用戶端的資料設定。請勿將帳號憑證或授權連結貼到對話中。

## 加入前先看圖

在快速搜尋輸入 `BB`，點縮圖比較布林通道、帶寬和 %B 的用途。確認後加入圖表。單獨執行前端也能試用。 **64 個指標 · 27 個策略** · [簡體中文圖文速查表](../docs/indicators/README.zh-CN.md#图文速查表)

![搜尋 BB 並預覽布林通道後加入圖表](images/picker.zh-TW.gif)

## 進階範例 · 聯準會利率決策與策略表現

> 我覺得聯準會公布利率決議時，股價波動比較大。這能當進場因子嗎？用 SPY.US 日線和超級趨勢的 18 組方案，分別測試只做多、只做空和雙向交易。扣掉手續費後，跟未限制進場的結果相比如何？把研究過程和報告保存在同一個專案。

可以分兩步檢驗。先看 FOMC 聲明公布後的股價波動是否較大，再看限定進場時機能否改善扣除成本後的績效。

| Agent 在本機執行 | 在工作台可以查到的依據 |
| --- | --- |
| **核對資料**　固定 SPY 日線和 Pine 腳本版本，依聲明發布時間對齊交易日。 | 行情來源、聲明原文連結、事件視窗內外的日期與資料缺口。 |
| **檢驗因子**　選取星期相同的非事件日作對照，再將訊號延後一天測試。 | 分別查看報酬率與報酬率絕對值，核對樣本數及排除原因。 |
| **執行 18 組回測**　3 種方向 × 3 種進場規則（不限、僅視窗內、僅視窗外）× 2 種手續費率（0.1%、0.2%）。 | 各組的淨報酬、最大回撤、交易次數及逐筆成交。即使沒有成交也保留結果。 |

**接著核對第一筆不同的成交**

> 只看手續費 0.1% 的做空組。比較不限進場和僅限視窗內進場，找出第一筆被篩掉的交易。如果有，核對訊號和聲明發布時間。只查原始紀錄，先不要重跑。

請在完整工作台準備連續的美股一般交易時段日線，並授權寫入研究專案。內建 FOMC 日曆提供聲明發布時間。範例按發布時間模擬，收盤時判斷訊號，於下一根開盤模擬成交。 [查看完整研究步驟](../docs/projects.md) · [連接你的 Agent](#連接你的-agent)

## 功能比較

| 用途 | GlossaQuant | TradingView | Backtrader<br><sub>開源</sub> | Freqtrade<br><sub>開源</sub> |
| --- | --- | --- | --- | --- |
| **行情與圖表** | 長橋即時行情、騰訊或 Yahoo 日線、CSV<br>圖表連動、最多四個視窗 | 平台行情、自選、連動版面 | 資料來源與 Python 繪圖 | 加密貨幣 K 線、FreqUI |
| **指標與腳本** | 相容 Pine v5/v6<br>範例、編輯器、公開腳本匯入、Pine 篩選 | 原生 Pine 編輯器、社群腳本 | Python 指標與策略 | 加密貨幣 Python 策略 |
| **回測與調參** | 凍結行情、比對策略草稿、續跑參數與成本實驗 | 策略報告、依方案提供深度回測 | 事件驅動回測與參數最佳化 | 回測與 Hyperopt |
| **複驗與保存** | 淨值、回撤、逐筆成交<br>獨立複驗、離線 HTML | 績效、交易明細、匯出 | 分析器與自訂報告 | 保存結果、匯出成交 |
| **提醒與交易** | 價格、自選及 Pine 提醒<br>K 線回放模擬下單 | 提醒、紙上交易、券商實盤 | 券商介接 | 模擬運行與實盤機器人 |
| **Agent 與 API** | Codex、Claude Code、Qoder、WorkBuddy · 9 個 Skill 和 96 個 MCP 工具，支援因子檢驗、批次回測與逐筆複核 | 官方 MCP（依方案） | Python API | REST API、FreqUI |

<details>
<summary>官方比較資料</summary>

- TradingView · [方案與功能](https://www.tradingview.com/pricing/) · [策略報告](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [報告匯出](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [券商串接](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[安裝並啟動](#在瀏覽器中執行-glossaquant)** · [從原始碼執行](#從原始碼執行前端)

[內建指標](#內建指標) · [四螢幕看盤](#四螢幕看盤) · [行情來源](#選擇免費行情來源) · [匯入 Pine](#匯入-tradingview-的-pine-腳本) · [回測與複驗](#三種回測方式與交叉驗證) · [連接 Agent](#連接你的-agent)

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

> 若舊版無法檢查更新，請在原安裝位置重新執行一次頁首對應系統的指令。安裝指令會取得 `main` 的最新原始碼，應用程式則依[正式標籤](https://github.com/andyxsoft/GlossaQuant/tags)提示更新。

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

安裝後可先選擇 **模擬行情**，在 **指標與策略 → 內建策略** 加入 **均線交叉回測**，再按下 **圖表策略** 中的 **回測**。

## 從原始碼執行前端

獨立前端可使用內建樣本或本機 CSV 查看圖表並執行 Pine 回測。即時行情、研究紀錄及 MCP 可透過上方安裝的瀏覽器工作台使用。

複製程式碼儲存庫後，在原始碼目錄中使用 Node.js 22.20 或更新版本執行。

```sh
npm ci --include=optional
npm run dev
```

1. 打開終端機顯示的本機位址。
2. 在 **指標與策略 → 內建策略** 選擇 **均線交叉回測**。
3. 在 **圖表策略** 按策略旁的 **回測**，查看權益曲線、回撤與模擬成交。

執行 `npm run build` 產生前端建置結果。

## 內建指標

在 **指標與策略 → 內建指標** 加入下列指標。畫面使用同一份模擬行情。 [指標與範例策略手冊](../docs/indicators/README.zh-TW.md)

| 指標 | 圖表畫面 | 觀察重點 |
| --- | --- | --- |
| EMA 均線交叉 | <img src="indicator-images/ema-cross.zh-TW.png" width="380" alt="K 線圖上的 EMA 快線與慢線"> | 20 期與 50 期 EMA 在哪一根 K 線交叉。 [計算方式與訊號](../docs/indicators/README.zh-TW.md#ema-均線交叉) |
| RSI | <img src="indicator-images/rsi.zh-TW.png" width="380" alt="顯示 30 和 70 參考線的 RSI 副圖"> | 在 0 到 100 的範圍內衡量近期漲跌強度。 [計算方式與設定](../docs/indicators/README.zh-TW.md#rsi) |
| MACD 柱狀圖 | <img src="indicator-images/macd.zh-TW.png" width="380" alt="MACD 線、訊號線與柱狀圖"> | MACD 線與訊號線的差值如何變動。 [雙線與柱狀圖](../docs/indicators/README.zh-TW.md#macd) |
| 布林帶 | <img src="indicator-images/bollinger-bands.zh-TW.png" width="380" alt="帶有陰影通道與 K 線的布林帶"> | 20 期均線周圍的波動範圍如何擴張或收窄。 [軌道計算](../docs/indicators/README.zh-TW.md#布林帶) |
| Supertrend | <img src="indicator-images/supertrend.zh-TW.png" width="380" alt="帶方向標記的紅綠 Supertrend 追蹤線"> | ATR 追蹤線何時切換方向。 [參數與翻轉](../docs/indicators/README.zh-TW.md#supertrend) |

## 四螢幕看盤

1. 開啟已安裝的瀏覽器工作台。在 macOS 上使用 **GlossaQuant Browser.app**。
2. 在工具列開啟 **多螢幕** 選單，依序開啟第 2、3、4 個視窗，再將視窗移到各螢幕。
3. 為每個視窗設定商品、週期、指標與版面。重新開啟同一編號的視窗會還原配置。即時看盤可連接具備對應行情權限的長橋帳戶。

各視窗可使用不同商品與指標，共用自選清單、腳本、歷史行情與研究紀錄。同一商品、週期和交易時段的即時訂閱可由本機服務共用。

## 選擇免費行情來源

**所有依賴行情的功能，優先使用長橋資料開發與驗證。** 長橋 OpenAPI 涵蓋美股、港股和 A 股等市場，支援多週期歷史 K 線與行情推送。符合資格的帳號可使用免費基礎行情，實際涵蓋範圍與更新時效依市場和帳號權限而定。 [長橋行情覆蓋](https://open.longbridge.com/zh-HK/docs) · [行情定價](https://open.longbridge.com/zh-HK/pricing)

**長橋涵蓋下表中的行情功能。平時看盤、追蹤策略訊號和接收提醒，請優先選用長橋。** 騰訊行情和 Yahoo Finance 在本應用提供已收盤交易日的歷史日線，可用於查看歷史圖表與回測。

| 本應用目前接入的資料 | 長橋（首選） | 騰訊行情 | Yahoo Finance |
| --- | --- | --- | --- |
| 涵蓋的股票市場 | 美股、港股、滬深 A 股 | 港股、滬深 A 股 | 美股、港股、滬深 A 股 |
| 歷史日線 | 有 | 有，限已收盤交易日 | 有，限已收盤交易日 |
| 分鐘線等多週期歷史 K 線 | 有 | 僅日線 | 僅日線 |
| 盤中報價和即時更新 | 有，依市場和帳號權限 | 無 | 無 |
| 行情訂閱推送、圖表盤中更新 | 有，依市場和帳號權限 | 無 | 無 |
| 盤前盤後行情 | 有，限支援的市場與標的 | 無 | 無 |
| 價格、自選及 Pine 即時提醒 | 有 | 無 | 無 |
| 證券資料、新聞與公司事件 | 有 | 無 | 無 |
| 委託簿與逐筆成交 | 有 | 無 | 無 |
| 交易日曆與交易所狀態 | 有 | 無 | 無 |
| 股票篩選和 Pine 篩選 | 有 | 無 | 無 |
| 凍結樣本與歷史回測 | 有 | 有 | 有 |
| 價格調整方式 | 預設不還原，部分圖表週期支援前復權 | 不還原 | 依股票分割調整 |
| 接入條件 | 註冊開戶、開通 OpenAPI 並授權，符合資格的帳號可使用免費基礎行情 | 免註冊 | 免註冊 |

### 免註冊開啟歷史日線

安裝工作台後，在主圖上方點選 **行情來源**，選擇騰訊行情或 Yahoo Finance，再輸入 `700.HK` 或 `AAPL.US` 等支援的代號。回測時可在 **回測 → 線上歷史行情** 選擇來源與日期範圍，報告會記錄資料來源與價格調整方式。

### 連接長橋行情

1. 在長橋 App 註冊並開戶。 [長橋美國開戶指南](https://longbridge.com/us/en/support/articles/17852034260879)
2. 開啟帳號的 OpenAPI 權限。 [OpenAPI 開通說明](https://open.longbridge.com/zh-HK/docs)
3. 在工作台開啟 **設定 → 資料接入 → 線上資料接入**，點選 **連接長橋**。選擇 **已有長橋帳號** 後在瀏覽器完成授權，或選擇 **還沒有長橋帳號** 查看新加坡開戶活動。 [長橋新加坡開戶活動](https://sg.longbridge.com/VnDyu48KLm6qRJSS6j)

符合資格的帳號可以使用免費基礎行情，部分進階行情須另外訂閱。 [長橋行情定價](https://open.longbridge.com/zh-HK/pricing)

![英文介面的長橋 OpenAPI 設定與開戶指南](images/longbridge-setup.png)

### CSV 與模擬行情

使用內建模擬行情查看圖表、驗證 Pine 策略。若有自己的資料，可在 **回測** 中匯入含有 `time,open,high,low,close,volume` 欄位的 CSV，再確認商品和週期。比較多次回測時，使用同一份凍結行情與相同的價格調整方式。

## 匯入 TradingView 的 Pine 腳本

安裝工作台後，可透過發布連結讀取 TradingView 公開的 Pine 原始碼，並儲存到本機腳本庫。

1. 在 TradingView 開啟一項可查看原始碼的公開指標或策略，複製發布頁的連結。
2. 在工作台點選 **指標與策略 → 新增 TradingView 連結**，貼上連結，再選擇 **匯入並新增到圖表**。
3. 指標可疊加到圖表。策略可點選旁邊的 **回測**，用目前圖表的樣本執行。

![英文 TradingView 腳本匯入視窗，已填入公開發布連結](images/tradingview-import.png)

[試用截圖中的公開腳本](https://www.tradingview.com/script/rfqg1mLY/)

自己的腳本也能使用。在 **Pine 編輯器** 貼上完整原始碼，或開啟本機 `.pine` 檔案。受保護或僅限邀請的公開發布可先儲存連結，取得有權使用的原始碼後再匯入。腳本需與本機 Pine 引擎相容。 [TradingView 發布類型](https://www.tradingview.com/support/solutions/43000482573-what-are-the-different-types-of-published-scripts/)

## 保存圖表設定與研究紀錄

- **保留常用圖表和腳本。** 整理自選清單、連動圖表、逐根回放 K 線，將常用指標和策略加入收藏。 [TradingView 方案比較](https://www.tradingview.com/pricing/) · [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts)
- **使用自己的資料。** 匯入 CSV 回測自有樣本，或使用內建示範行情試跑新腳本。
- **用同一份樣本驗證變更。** 凍結行情樣本，每次調整一個策略參數或交易成本，再比較儲存的基準與候選結果。

- **多圖連動。** 一個視窗可放最多四張圖，各自設定商品、週期和指標，並可同步十字準線或時間範圍。
- **K 線回放與模擬交易。** 選擇起點逐根播放，設定資金、手續費和數量，市價單在下一根 K 線開盤模擬成交。
- **篩選與提醒。** 篩選長橋股票或掃描自選清單上的 Pine 指標輸出，並設定價格、自選清單或 Pine 提醒。本機服務執行期間會持續監控已儲存的規則。

## 研究專案

同一個專案可固定多份腳本版本、多個標的及行情快照。換一個對話，仍可依專案和任務 ID 找回原始依據。

- **繼續上次的實驗**　打開利率決議專案，列出已完成和失敗的組合。只接續中斷的任務，保留原報告。
- **加入另一個因子**　用同一份快照計算 20 日動能，和事件視窗在共同樣本上比較。保留最後一年做樣本外檢驗。
- **複核結論**　交易次數減少能解釋多少回撤變化？把能確認的事實、證據不足之處和執行 ID 一起寫入專案紀錄。
- **匯出比較報告**　用同一份行情的基準組和篩選組產生離線 HTML 比較頁，給我本機檔案連結。

[專案入門與中斷續跑](../docs/projects.md)

## 三種回測方式與交叉驗證

| 引擎 | 用途 |
| --- | --- |
| **PineTS** | 使用目前圖表或凍結樣本執行相容的 Pine 策略，檢視權益曲線、回撤和模擬成交。 |
| **OpenPineScript** | 使用相同的 Pine 原始碼、凍結行情與有效參數，獨立驗證支援的策略。報告列出驗證範圍與各項第一次出現的差異。 |
| **ML4T Backtest（Python）** | 在同一份凍結樣本執行內建 SMA 或 EMA 雙均線交叉範本，與等價規則的 Pine 結果比較。 |

交叉驗證前先確認訊號規則、初始資金、下單數量、費用與成交時點一致，再比較各引擎共同涵蓋的模擬成交、費用與權益曲線。

![英文獨立驗證報告，比較 PineTS 和 OpenPineScript 的 SMA 策略結果](images/independent-verification.png)

*圖中是 SMA 示範的 PineTS 與 OpenPineScript 驗證結果。ML4T 在同一份樣本上獨立計算的期末權益也一致。*

### 儲存、重新開啟與比較報告

在本機工作台凍結樣本並儲存回測。之後可在 **歷史回測** 用執行 ID 重開結果，也可匯出可互動的離線 HTML。

以同一份樣本比較基準與候選版本，檢視權益、回撤和成交筆數的變化。

開啟 **參數與成本實驗**，在同一份凍結行情上比較多組輸入值與費率。實驗會保存進度，可在稍後繼續執行。報告會記錄暖機區間、計分區間、策略輸入及成本。

<table width="100%">
  <tr>
    <th width="50%">離線回測報告</th>
    <th width="50%">比較兩次回測</th>
  </tr>
  <tr>
    <td><a href="images/backtest-report.png"><img src="images/backtest-report.png" alt="離線報告中的績效指標、價格圖與權益曲線" width="420"></a></td>
    <td><a href="images/run-comparison.png"><img src="images/run-comparison.png" alt="用同一份行情樣本比較兩條策略權益曲線" width="420"></a></td>
  </tr>
</table>

## 連接你的 Agent

Skills 提供研究流程。MCP 讓 Agent 儲存自己撰寫的 Pine 腳本、凍結行情、執行策略回測與讀取結果。關閉工作台介面後仍可使用研究工具。

| 用戶端 | 接入方式 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | 在 **設定 → Agent 接入** 選擇 **Codex**，執行安裝指令，再執行輸出中的 `codex mcp add`。 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | 選擇 **Claude Code**，執行安裝指令，再依輸出執行 `claude mcp add`。 |
| [Qoder](https://docs.qoder.com/cli/mcp-servers) | 選擇 **Qoder**，安裝後依輸出執行 `qoder mcp add`，或在 IDE 中手動設定 STDIO。 |
| [WorkBuddy](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector) | 從 **連接器 → 自訂連接器 → 新增 MCP**，依[設定範例](../docs/agent.md#workbuddy) 加入 `quant_workbench`。 |
| DeepSeek Harness | 使用專案的 `skills/`，並在 Harness 的 MCP 用戶端設定工作台的本機 STDIO 指令。 [MCP 設定](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) · [Skills 設定](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) |

手動接入時，指令填入**已安裝的工作台程式**，首個參數填入 `--research-mcp`。獨立工作區可加上 `--data-dir` 與工作區絕對路徑。需要 Agent 操作圖表時，請在目前介面開啟控制權限。Agent 的模型使用費由各服務商決定。

**在新對話中先做一次唯讀檢查**

> 請用 `quant_workbench` 呼叫 `get_workbench_capabilities`。告訴我連到哪個工作區、有哪些研究工具，再查看現有專案和 FOMC 資料涵蓋範圍。先不要下載、寫入或回測。

可以直接把這段交給 Agent

> 撰寫一個 Pine EMA 雙均線交叉策略，把 5/13 與 8/21 各存為草稿，用同一份凍結行情分別回測，再比較報酬、回撤、成交筆數與費用。

### Skill 與 MCP 如何搭配

只要說明研究目標，Skill 就能引導 Agent 拆解任務並檢查結果，MCP 則讓它呼叫工作台執行。契約 6 提供 **1 個能力查詢、66 個研究工具和 29 個工作台工具**。下表列出常用組合。

| 你可以直接說 | 用到的 Skill | MCP 呼叫範例 |
| --- | --- | --- |
| 把右圖切換至 SPY 日線。 | [工作台](../skills/quant-workbench/SKILL.md) | `get_workbench_views`<br>`set_chart_market` |
| 掃描我的自選清單，列出符合條件的標的。 | [工作台](../skills/quant-workbench/SKILL.md) | `start_screener`<br>`get_screener_scan` |
| 找回上次的專案，確認資料涵蓋範圍。 | [專案管理](../skills/quant-project/SKILL.md)<br>[資料檢查](../skills/quant-data/SKILL.md) | `get_project_overview`<br>`get_source_coverage` |
| 用 Pine 寫一個新版本，保留基準版，在同一份快照上回測。 | [Pine 編寫](../skills/pine-script-authoring/SKILL.md)<br>[回測](../skills/quant-backtest-run/SKILL.md) | `fork_draft`<br>`run_draft_backtest` |
| 檢驗利率決議視窗，再比較動能和波動率。 | [因子研究](../skills/quant-factor-research/SKILL.md) | `run_event_study`<br>`compare_factors` |
| 先檢查計畫，再接續上次中斷的批次回測。 | [任務規劃](../skills/quant-research-planning/SKILL.md) | `validate_research_task`<br>`resume_research_task` |
| 找出第一筆不同的成交，把證據寫進專案。 | [回測核對](../skills/quant-backtest-audit/SKILL.md)<br>[研究報告](../skills/quant-research-report/SKILL.md) | `compare_project_results`<br>`append_project_note` |

建立專案、寫入指定專案、控制目前視窗各自授權。關閉視窗後仍可查閱既有研究紀錄。批次任務由用戶端分步執行，斷線後可依原任務 ID 繼續。策略委託僅供模擬。

## 本機工作台架構

瀏覽器會連到電腦上的本機服務，由服務管理行情、提醒與工作區。瀏覽器視窗關閉後，MCP 仍可使用已儲存的研究紀錄。

```mermaid
flowchart TB
    Browser["瀏覽器工作台"] <-->|HTTP| Service["本機工作台服務"]
    Desktop["macOS 桌面視窗"] <-->|IPC| Service
    Providers["行情供應商"] --> Service
    Service <--> Storage[("SQLite 與研究紀錄")]
    Service <--> Research["研究引擎"]
    Agent["Agent 透過本機 MCP"] <-->|STDIO| Research
    Research <--> Storage
```

## 文件

- [文件索引](../docs/README.md)
- [內建指標與範例策略](../docs/indicators/README.zh-TW.md)
- [連接長橋（簡體中文）](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP 工具參考（簡體中文）](../skills/quant-workbench/references/mcp.md)
- [架構與研究流程（英文）](../docs/architecture.md)
- [版本記錄（簡體中文）](../CHANGELOG.md)

隨附社群 Pine 腳本的作者、來源與授權資訊見各自的原始碼。 [GPL-3.0 全文](../public/licenses/GPL-3.0.txt)
