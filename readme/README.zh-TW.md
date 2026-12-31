<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant 應用程式圖示">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>把均線調慢一點，上次那筆交易還會賠錢嗎？</strong></p>

<p align="center">用 <strong>Codex、Claude Code、Qoder 或 WorkBuddy</strong> 看盤、試跑策略。想知道某一筆為什麼賠錢，接著問就好。圖表和回測紀錄都留在自己的電腦上。</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong aria-current="page">繁體中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

## 一鍵安裝

在任意目錄開啟終端機，複製並執行適用於作業系統的一條指令。安裝程式會從 GitHub 下載 `main` 分支的原始碼，準備建置工具和相依套件，在本機編譯安裝，完成後刪除暫存原始碼。無須預先安裝 Git、Node.js 或 Rust。首次編譯需要連網，請等候安裝完成。

**macOS 13.5+ · Ubuntu 24.04 Desktop**

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh'
```

**Windows 11 x64 · PowerShell**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.ps1').Content))
```

<details>
<summary>Ubuntu 尚未安裝 curl 時使用這條指令</summary>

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

安裝完成後即可關閉終端機。開啟對應的圖示，工作台會啟動本機服務，在預設瀏覽器顯示走勢圖。

| 系統 | 啟動方式 |
| --- | --- |
| macOS | 在 Finder 按 **⇧⌘G**，輸入 `~/Applications`，按兩下 **GlossaQuant Browser.app**。 |
| Windows | 開始功能表 → **GlossaQuant** |
| Ubuntu | 應用程式選單 → **GlossaQuant** |

點選圖表上方的 **切換演示** 即可查看模擬 K 線，不需要券商帳號。要查看市場行情，請點選 **行情來源** 選擇資料來源。

[安裝位置與選項](#在瀏覽器中執行-glossaquant)

關掉最後一個分頁後，還有 60 秒可以重新連線。只要桌面視窗已關閉，也沒有需要監看的提醒，服務就會在處理完手上的請求後結束。暫停或過期的提醒不算在內。

### 連接 AI 用戶端

到 **設定 → Agent 接入** 選取 Codex、Claude Code 或 Qoder，執行安裝指令，再執行輸出的 `mcp add` 指令。WorkBuddy 請新增[自訂 MCP 連接器](../docs/agent.md#workbuddy)。

開個新對話，問「連得上 GlossaQuant 嗎？我現在用的是哪個工作區？」如果你有好幾個工作區，先核對一下路徑。

### 更新工作台

想知道有沒有新版，可以問「GlossaQuant 有更新嗎？」確定要安裝再說「幫我升級」。在終端機執行工作台程式時，也可以加上 `--check-update` 或 `--upgrade`。升級前請先儲存工作、關閉工作台並等服務結束。[舊版升級說明（簡體中文）](../docs/agent.md#升级工作台)

[連接你的 Agent](#連接你的-agent) · [Skill 與 MCP](#skill-與-mcp-如何搭配) · [研究專案](../docs/projects.md) · [文件中心](../docs/README.md)

## Skill 與 MCP 能做什麼

先試著調整圖表，再用內建的模擬行情跑一次回測。兩個例子都能接著上一句問。

### 放大 MACD，看完再切回來

切換到示範行情。到 **設定 → Agent 接入** 允許控制目前視窗，關閉設定後逐條傳送以下訊息。

1. 幫我在這張圖加上布林通道，下方再放 MACD。
2. 下面那格放大一點，我想看清楚柱狀圖。
3. 切回原本的版面，兩個指標都留著。

![透過本機 MCP 加入布林通道與 MACD，放大 MACD 後還原版面](images/agent.zh-TW.gif)

回到原來的版面後，布林通道和 MACD 都還在。開了兩張圖的話，可以直接說「左邊那張」。

### 第一筆賺了多少？

> 用內建的模擬行情跑 1 小時線。5 期 EMA 往上穿過 13 期 EMA 就買一單位，往下穿過就賣出。先不計手續費和滑價。

[這個範例](../skills/quant-workbench/references/mcp.md#无缓存试跑)用 10,000 美元起步，336 根 K 棒裡有 7 筆交易已平倉。可以直接接著問。

> 第一筆買進和賣出的價格是多少？算給我看這筆賺了多少。

第一筆以 109.43 美元買進，122.20 美元賣出。買了一單位，價差就是 **12.77 美元**。點選報表裡的這筆交易，就能回到圖上查看當時的走勢。

**隱私提醒** · MCP 會將工具結果傳回用戶端，內容可能包含本機路徑、策略原始碼和成交紀錄。連接實際工作區前請先確認用戶端的資料設定。請勿將帳號憑證或授權連結貼到對話中。

## 加入前先看圖

在快速搜尋輸入 `BB`，點縮圖比較布林通道、帶寬和 %B 的用途。確認後加入圖表。單獨執行前端也能試用。 **91 個指標 · 27 個策略** · [簡體中文圖文速查表](../docs/indicators/README.zh-CN.md#图文速查表)

側欄可依類型、清單和用途篩選，再輸入名稱或作者。試試 `RSI divergence`、`社群 @everget` 或 `放量 突破 策略`。[TradingView 逐項對照（簡體中文）](../docs/indicators/tradingview-coverage.zh-CN.md)

![搜尋 BB 並預覽布林通道後加入圖表](images/picker.zh-TW.gif)

## 進階範例 · 聯準會利率決策與策略表現

> 聯準會公布利率決議那幾天，SPY 好像波動特別大。我的超級趨勢策略如果避開這幾天進場，績效會變好嗎？

先用 SPY 日線比較公告日和平常的波動幅度，再看避開這幾天進場，扣掉手續費後有沒有差。這個範例也把做多、做空和不同費率分開比較。

| Agent 在本機執行 | 在工作台可以查到的依據 |
| --- | --- |
| **核對資料**　固定 SPY 日線和 Pine 腳本版本，依聲明發布時間對齊交易日。 | 行情來源、聲明原文連結、事件視窗內外的日期與資料缺口。 |
| **檢驗因子**　選取星期相同的非事件日作對照，再將訊號延後一天測試。 | 分別查看報酬率與報酬率絕對值，核對樣本數及排除原因。 |
| **執行 18 組回測**　3 種方向 × 3 種進場規則（不限、僅視窗內、僅視窗外）× 2 種手續費率（0.1%、0.2%）。 | 各組的淨報酬、最大回撤、交易次數及逐筆成交。即使沒有成交也保留結果。 |

**找出第一筆沒做的交易**

> 看手續費 0.1% 的做空結果。第一筆被篩掉的交易原本何時會進場？那時候決議公布了嗎？查剛才的紀錄就好。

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

macOS 若提示安裝 Apple 命令列工具，請完成安裝後重新執行指令。Ubuntu 安裝系統套件時可能要求輸入 `sudo` 密碼。Windows 安裝 C++ 建置工具或 Windows SDK 時可能需要系統管理員核准。

Windows 與 Ubuntu 會一併安裝獨立研究引擎。macOS 網頁版沿用工作區已有的引擎。

<details>
<summary>macOS 選用安裝方式 · 同時安裝原生視窗與瀏覽器捷徑</summary>

若需要 **GlossaQuant.app** 與獨立研究引擎，或要更新原生版，請執行下方指令。兩個入口預設使用相同的工作區。

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh -s -- --desktop'
```

</details>

> 更新舊版時，請先關閉工作台，在原安裝位置重新安裝。macOS 原生版使用上方的選用安裝指令，網頁版使用頁首指令。安裝指令取得 `main` 的最新原始碼，應用程式依[正式標籤](https://github.com/andyxsoft/GlossaQuant/tags)提示更新。

### 預設安裝位置

| 平台 | 全新安裝位置 | 啟動方式 |
| --- | --- | --- |
| macOS | `~/Library/Application Support/GlossaQuant/web/` | 啟動圖示位於 `~/Applications/GlossaQuant Browser.app`。 |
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

如需指定工作區，請將 `WORKBENCH_DATA_DIR` 設為與安裝目錄分開的絕對路徑。捷徑會記住這個工作區。重新安裝時請沿用這兩項設定。

啟動圖示位於 `~/Applications/GlossaQuant Browser.app`。 Ubuntu 預設寫入 `~/.local/share/applications/quant-workbench.desktop`，有設定 `XDG_DATA_HOME` 時會使用其 `applications/` 目錄。Windows 開始功能表捷徑位於 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`。

已有原始碼、Node.js 22.20+ 和 npm 時，在儲存庫根目錄執行 `npm run workbench:install`。只檢查環境請執行 `npm run workbench:install -- --check`。沒有 npm 時可使用下列指令。

| 平台 | 指令 |
| --- | --- |
| macOS | `sh scripts/setup.sh --browser-only` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

安裝後可先點選 **切換演示**，在 **指標與策略 → 內建策略** 加入 **均線交叉回測**，再按下 **圖表策略** 中的 **回測**。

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
2. 在工具列開啟 **多螢幕** 選單，依序開啟第 2、3、4 個分頁，需要時可將分頁拖到其他螢幕。
3. 為每個分頁設定商品、週期、指標與版面。重新開啟同一編號的分頁會還原配置。即時看盤可連接具備對應行情權限的長橋帳戶。

同一瀏覽器開啟兩個首頁時，都能接收行情。各分頁可使用不同商品與指標，共用自選清單、腳本、歷史行情與研究紀錄。同一商品、週期和交易時段的即時訂閱可由本機服務共用。

## 選擇免費行情來源

只想看歷史日線或試跑策略，可以先用騰訊行情或 Yahoo Finance。工作台從這兩個來源取得的是已收盤的日線。

要看盤中走勢、追蹤訊號或接收提醒，請連接長橋。長橋提供美股、港股和 A 股等市場的歷史 K 線與即時報價。符合資格的帳號可免費使用基本行情，涵蓋範圍和延遲依市場及帳號權限而定。 [長橋行情覆蓋](https://open.longbridge.com/zh-HK/docs) · [行情定價](https://open.longbridge.com/zh-HK/pricing)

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

把策略、股票和當時用的行情一起存進專案，下次就能接著做。開了新對話也可以說「上次研究聯準會利率決議的那份」，不用記編號。

- 上次那批哪些跑完了？哪些失敗了？只繼續中斷的部分，保留原來的報表。
- 再看看過去 20 天的漲跌幅有沒有用。和利率決議那組挑相同的日期比較，最後一年等規則定好再測。
- 回撤變小會不會只是因為交易次數變少了？把能確定的和還不確定的地方記在專案裡，附上報表。
- 把避開決議日和平常交易的結果放在同一頁，存成離線也能開啟的檔案。

[專案入門與中斷續跑](../docs/projects.md)

## 三種回測方式與交叉驗證

| 引擎 | 用途 |
| --- | --- |
| **PineTS** | 使用目前圖表或凍結樣本執行相容的 Pine 策略，檢視權益曲線、回撤和模擬成交。 |
| **OpenPineScript** | 使用相同的 Pine 原始碼、凍結行情與有效參數，獨立驗證支援的策略。報告列出驗證範圍與各項第一次出現的差異。 |
| **ML4T Backtest（Python）** | 在同一份凍結樣本執行內建 SMA 或 EMA 雙均線交叉範本，與等價規則的 Pine 結果比較。 |

在策略回測點選 **資料回放**，可逐根查看目前的圖表預覽或已儲存的回測。勾選執行後回放，回測完成時就會自動播放。股票 K 線、成交量、買賣點與淨值同步更新。切換全螢幕或只看 K 線時會保留進度。

交叉驗證前先確認訊號規則、初始資金、下單數量、費用與成交時點一致，再比較各引擎共同涵蓋的模擬成交、費用與權益曲線。

若委託未成交，或收盤回撤大於盤中回撤，可依照 [Pine 回測複核指南](../docs/agent.md#pine-backtest-review)核對保證金、手續費與淨值前高。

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

> 上次研究利率決議的專案還在嗎？幫我看資料到哪一天，先別下載或重跑。

回到前面的均線範例，這次比較兩組參數

> 同一段行情，把 5 和 13 換成 8 和 21，哪一組回撤比較小？兩份結果都留著。

### Skill 與 MCP 如何搭配

直接說想看的結果就好。像是「右邊那張改成週線」，會沿用右圖的股票。如果剛才也聊過另一份回測，分不清你指的是哪一份時才會再問。

| 你可以這樣說 | 相關 Skill | 可以核對的結果 |
| --- | --- | --- |
| 右邊改成 SPY 日線，左邊別動。 | [工作台](../skills/quant-workbench/SKILL.md) | 右圖的代號、週期和兩張圖的連動設定。 |
| 我的自選股裡，今天有誰跌了 3% 以上？ | [工作台](../skills/quant-workbench/SKILL.md) | 符合條件的股票、跌幅和報價時間。 |
| 上次的研究可以繼續嗎？ | [專案管理](../skills/quant-project/SKILL.md)<br>[資料檢查](../skills/quant-data/SKILL.md) | 上次的進度和缺少的資料。 |
| 快線從 5 改成 8，原版也留著。 | [Pine 編寫](../skills/pine-script-authoring/SKILL.md)<br>[回測](../skills/quant-backtest-run/SKILL.md) | 兩版在同一段行情的交易和最大回撤。 |
| 利率決議公布那天比較常跌，還是漲跌幅都變大了？ | [因子研究](../skills/quant-factor-research/SKILL.md) | 分別看漲跌方向和波動幅度。 |
| 昨天那批跑完了嗎？沒跑完就接著做。 | [任務規劃](../skills/quant-research-planning/SKILL.md) | 已完成的組數和剩下的工作。 |
| 兩版從哪一筆開始有差？幫我記在專案裡。 | [回測核對](../skills/quant-backtest-audit/SKILL.md)<br>[研究報告](../skills/quant-research-report/SKILL.md) | 第一處差異、成交明細和專案筆記。 |

建立專案、寫入專案和操作目前的視窗需要分別授權。關閉分頁後仍可查以前的報表。批次回測中斷了，可以從上次的進度繼續。所有買賣都是模擬交易。

<details>
<summary>想了解背後的原理？</summary>

Skill 協助 AI 判斷你指的是哪張圖、哪份報表，以及完成後要核對什麼。AI 透過 MCP 連到你電腦上的工作台。

[9 個 Skill 和 96 個 MCP 工具](../skills/quant-workbench/references/mcp.md)

</details>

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
