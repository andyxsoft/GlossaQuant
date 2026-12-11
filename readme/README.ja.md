<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant のアプリアイコン">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>TradingView Pine Script の戦略を手元で検証できる無料のワークベンチ</strong></p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <strong aria-current="page">日本語</strong> · <a href="README.ko.md">한국어</a>
</p>

## 機能比較

| 用途 | GlossaQuant | TradingView | Backtrader<br><sub>オープンソース</sub> | Freqtrade<br><sub>オープンソース</sub> |
| --- | --- | --- | --- | --- |
| **相場とチャート** | Longbridge、Tencent/Yahoo の日足、CSV<br>連動チャートと最大4ウィンドウ | 相場データ、ウォッチリスト、レイアウト | データ入力と Python チャート | 暗号資産の足データと FreqUI |
| **インジケーターとスクリプト** | 対応する Pine v5/v6<br>エディター、サンプル、公開ソースの取り込み、Pine スクリーナー | Pine エディターとコミュニティスクリプト | Python の指標と戦略 | 暗号資産向け Python 戦略 |
| **バックテストと調整** | 相場データを固定。戦略の下書きを比較し、パラメーターとコストの実験を再開 | 戦略レポート、対象プランのディープバックテスト | イベント駆動の検証と最適化 | バックテストと Hyperopt |
| **検証と保存** | 資産曲線、ドローダウン、模擬約定<br>独立検証とオフライン HTML | 戦略指標、取引一覧、出力 | 分析機能とカスタムレポート | 結果の保存と取引データの出力 |
| **通知と取引** | 価格、ウォッチリスト、Pine のアラート<br>リプレイで模擬注文 | アラート、ペーパートレード、対応業者での実取引 | ブローカー接続 | ドライランと自動実取引 |
| **連携と API** | ローカル MCP で相場、下書き、バックテスト、レポートを利用 | 公式 MCP（プラン別制限） | Python API | REST API と FreqUI |

<details>
<summary>比較に使った公式資料</summary>

- TradingView · [プランと機能](https://www.tradingview.com/pricing/) · [戦略レポート](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [レポートの出力](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [対応ブローカー](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[登録なしで試す](#ブラウザーで試す)** · [インストール](#インストール) · [エージェント連携](#skills-と-mcp) · [ドキュメント](#ドキュメント)

## 操作デモ

<table width="100%">
  <tr>
    <th width="50%">インジケーターを追加</th>
    <th width="50%">戦略をバックテスト</th>
  </tr>
  <tr>
    <td><a href="images/indicator-workflow.gif"><img src="images/indicator-workflow.gif" alt="ボリンジャーバンドと MACD を追加して RSI の期間を調整" width="420"></a></td>
    <td><a href="images/strategy-backtest.gif"><img src="images/strategy-backtest.gif" alt="Supertrend の資産曲線、ドローダウン、模擬約定を確認" width="420"></a></td>
  </tr>
  <tr>
    <td valign="top">ボリンジャーバンドを重ね、別パネルに MACD を表示。</td>
    <td valign="top">模擬約定からチャート上のエントリーと決済を確認。</td>
  </tr>
</table>

内蔵のシミュレーションデータを使用しています。画像を開くと原寸で確認できます。

## ブラウザーで試す

リポジトリをクローンし、そのディレクトリで Node.js 22.20 以上を使って実行します。

```sh
npm ci
npm run dev
```

1. ターミナルに表示されたローカルアドレスを開きます。
2. **インジケーターと戦略 → 戦略のサンプル** で **EMA クロスのバックテスト** を選びます。
3. **チャートの戦略** で戦略の横の **バックテスト** をクリックすると、資産曲線、ドローダウン、模擬約定が表示されます。

`npm run build` でフロントエンドをビルドできます。

## インストール

任意のディレクトリから OS に合ったコマンドを実行すると、ソースコードを取得してビルドし、起動用のショートカットを作成します。ネット接続が必要です。macOS では Apple のコマンドラインツールも必要です。

**macOS 13.5+ / Ubuntu 24.04 Desktop**

```sh
bash -o pipefail -c 'curl -fsSL --proto =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh'
```

**Windows 11 x64（PowerShell）**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.ps1').Content))
```

### 既定のインストール先

| OS | 新規インストール先 | 起動方法 |
| --- | --- | --- |
| macOS | `~/Applications/` | Finder から **GlossaQuant.app** または **GlossaQuant Browser.app** を開きます。 |
| Ubuntu | `~/.local/opt/GlossaQuant/` | アプリケーションメニューから **GlossaQuant** を開きます。 |
| Windows | `%LOCALAPPDATA%\GlossaQuant\` | スタートメニューから **GlossaQuant** を開きます。 |

### インストール先の変更

<details>
<summary>個別のインストール先、ショートカット、ソースからのインストール</summary>

実行前に `WORKBENCH_INSTALL_DIR` に絶対パスを設定します。

```sh
WORKBENCH_INSTALL_DIR="$HOME/Tools/GlossaQuant" bash -o pipefail -c 'curl -fsSL --proto =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh'
```

```powershell
$env:WORKBENCH_INSTALL_DIR = 'D:\Apps\GlossaQuant'
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.ps1').Content))
```

macOS では `~/Applications` に両方の App のリンクを作成します。Ubuntu の既定のショートカットは `~/.local/share/applications/quant-workbench.desktop` にあり、`XDG_DATA_HOME` が設定されている場合はその `applications/` に作成されます。Windows のショートカットは `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk` です。

ソースコードが手元にある場合は、リポジトリのルートで次のコマンドを使えます。

| OS | コマンド |
| --- | --- |
| macOS | `sh scripts/setup.sh` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

## Skills と MCP

**設定 → エージェント連携** から Codex または Qoder のセットアップコマンドをコピーします。4つの Skill をインストールし、`quant_workbench` の STDIO 登録コマンドを表示します。

ローカル MCP で相場の固定、バックテスト、レポートの取得ができます。開いているチャートを操作する場合は、画面でエージェント制御を有効にします。

- [ワークベンチの接続](../skills/quant-workbench/SKILL.md) · [Pine スクリプトの作成と確認](../skills/pine-script-authoring/SKILL.md) · [バックテストの実行](../skills/quant-backtest-run/SKILL.md) · [バックテスト結果の検証](../skills/quant-backtest-audit/SKILL.md)

インストール済みの実行ファイルでは `--agent-setup codex` または `--agent-setup qoder` も使えます。MCP の起動引数は `--research-mcp` です。別のワークスペースを使う場合は登録コマンドの `--data-dir` を保持してください。

## ドキュメント

- [ドキュメント一覧](../docs/README.md)
- [組み込みインジケーターとサンプル戦略](../docs/indicators/README.ja.md)
- [Longbridge の接続（中国語）](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP ツールリファレンス（中国語）](../skills/quant-workbench/references/mcp.md)
- [アーキテクチャと研究フロー（英語）](../docs/architecture.md)
- [バージョン履歴（中国語）](../CHANGELOG.md)

同梱するコミュニティ製 Pine スクリプトの作者、出典、ライセンスは各ソースコードに記載しています。 [GPL-3.0 全文](../public/licenses/GPL-3.0.txt)
