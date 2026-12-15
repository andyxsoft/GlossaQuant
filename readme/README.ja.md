<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant のアプリアイコン">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>会話から売買ルールを作り、ローカルで検証して模擬約定を一件ずつ確認</strong></p>

<p align="center"><strong>Codex、Claude Code、Qoder、WorkBuddy</strong> から MCP 経由で GlossaQuant に接続できます。9 つのスキルと 96 個のローカルツールで Pine の作成、バックテストの比較、保存した調査の再開ができます。</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <strong aria-current="page">日本語</strong> · <a href="README.ko.md">한국어</a>
</p>

## コマンド一つでインストール

お使いの OS を展開し、コマンド全体をターミナルで実行します。公開リポジトリの `main` をダウンロードしてビルドします。デモは模擬データを使うため、証券口座は不要です。 [インストール先と必要な環境](#ブラウザーで-glossaquant-を起動)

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

macOS では **GlossaQuant Browser** を、Windows と Ubuntu ではアプリ一覧から **GlossaQuant** を開きます。

最後のタブを閉じると、ローカルサービスは再接続を 60 秒間待ちます。処理中のリクエストが完了し、デスクトップ画面も閉じていれば、有効な価格、ウォッチリスト、スクリプトのアラートがある場合に限り監視を続けます。一時停止中や期限切れのアラートは対象外です。再開時はランチャーから開いてください。

### AI クライアントを接続する

**設定 → Agent 連携** で Codex、Claude Code または Qoder を選び、表示されたセットアップコマンドと、その出力にある `mcp add` コマンドを順に実行します。WorkBuddy では [MCP コネクターを手動で追加](../docs/agent.md#workbuddy)します。

新しい会話で「`get_workbench_capabilities` を呼び出し、バージョンとツール数だけ教えて」と依頼します。この版では **0.4.1 · 96 ツール** と確認できます。

[エージェントと連携する](#エージェントと連携する) · [スキルと MCP](#スキルと-mcp-の使い方) · [研究プロジェクト](../docs/projects.md) · [ドキュメント](../docs/README.md)

## スキルと MCP でできること

**スキル**が手順と確認項目を示し、エージェントが **MCP** でワークベンチを操作して結果を読み取ります。次の例をそのまま試せます。

### 指標を残してチャートの配置を元に戻す

デモデータに切り替えます。**設定 → Agent 連携** でこのウィンドウの操作を許可し、設定を閉じてから順に送信します。

1. 銘柄と時間足はそのままで、価格にボリンジャーバンドを重ねて、MACD を別のペインに追加して。
2. ヒストグラムを見るために MACD を拡大して。
3. 両方の指標を残して元の配置に戻して。

![MCP でボリンジャーバンドと MACD を追加し、MACD の拡大表示を解除するまで](images/agent.ja.gif)

[ワークベンチのスキル](../skills/quant-workbench/SKILL.md)で対象を確認し、MCP の `set_chart_script` で指標を追加、`set_workbench_view` で MACD を拡大します。`restore_workbench_view` で配置を元に戻しても両方の指標が残ります。

### バックテスト後に最初の取引を確かめる

> 内蔵の模擬データの 1 時間足で、手引きの [EMA 5/13 の例](../skills/quant-workbench/references/mcp.md#无缓存试跑)を試して。初期資金は 10,000 米ドル。ゴールデンクロスで 1 単位買い、デッドクロスで決済。手数料とスリッページはゼロ。実行 ID と決済済みの件数を教えて。

[バックテストのスキル](../skills/quant-backtest-run/SKILL.md)が `freeze_snapshot` で対象データを固定し、`run_backtest` で Pine を実行します。確認した結果は **ローソク足 336 本、決済済み 7 件** です。

> 同じ実行 ID の保存済みレポートだけを使って、最初の売買価格と損益の計算を見せて。

[検証用スキル](../skills/quant-backtest-audit/SKILL.md)が `get_run_inputs` で設定、`get_report` で約定を確認します。最初の模擬取引は 1 単位を **109.43** で買い、**122.20** で売り、利益は **12.77 米ドル** でした。デモの照合用の数値です。

**プライバシー** · MCP の応答にはローカルパス、戦略コード、取引記録が含まれる場合があります。実際の作業領域に接続する前にクライアントのデータ設定を確認してください。認証情報や認可用リンクはチャットに貼り付けないでください。

## 追加する前に見比べる

クイック検索に `BB` と入力し、サムネイルを開きます。ボリンジャーバンド、バンド幅、%B の違いを確認してからチャートに追加します。フロントエンドだけでも試せます。 **指標 64 件 · 戦略 27 件** · [画像付き一覧（簡体字中国語）](../docs/indicators/README.zh-CN.md#图文速查表)

![BB で検索してボリンジャーバンドの説明を確認し、チャートに追加](images/picker.ja.gif)

## 応用例 · FOMC の発表と戦略の成績

> 米国の政策金利発表の前後は株価が大きく動く気がします。エントリーの条件に使えますか？ SPY.US の日足でスーパートレンドの 18 通りの設定を使い、買いのみ、売りのみ、両方向に分けて検証してください。手数料を引いた成績を制限なしの場合と比較し、根拠とレポートを同じプロジェクトに保存してください。

まず FOMC 声明の発表後に値動きが大きくなるかを調べます。次に、その期間をエントリー条件に使うとコスト控除後の成績が改善するかを検証します。

| エージェントがローカルで実行する処理 | ワークベンチで確認できる内容 |
| --- | --- |
| **データを確認**　SPY の日足と Pine の版を固定し、声明の発表時刻を取引日に対応付けます。 | 価格の出所、声明原文へのリンク、対象期間内外の日付、データの欠損。 |
| **ファクターを検証**　同じ曜日の取引日と比較し、シグナルを遅らせた場合も検証します。 | 騰落率とその絶対値、サンプル数、対象外となった理由。 |
| **18 通りを一括検証**　3 方向 × 3 つのエントリー条件（制限なし、期間内のみ、期間外のみ）× 2 種類の手数料率（0.1%、0.2%）。 | 各条件の純リターン、最大ドローダウン、取引回数、約定明細。取引ゼロの結果も残ります。 |

**続けて約定の違いを調べる**

> 手数料率 0.1% の売りのみの結果で、制限なしと期間内のみの取引を比較してください。見送った取引があれば、最初の一件についてシグナルと声明の発表時刻を照合してください。再実行せずに保存済みの記録を使ってください。

インストール済みのワークベンチでプロジェクトへの書き込みを許可し、米国市場の通常取引時間の日足を欠損なく用意してください。内蔵の FOMC カレンダーは発表時刻を使ってシミュレーションします。終値で判定し、次の足の始値で模擬約定します。 [詳しい検証手順](../docs/projects.md) · [エージェントと連携する](#エージェントと連携する)

## 機能比較

| 用途 | GlossaQuant | TradingView | Backtrader<br><sub>オープンソース</sub> | Freqtrade<br><sub>オープンソース</sub> |
| --- | --- | --- | --- | --- |
| **相場とチャート** | Longbridge、Tencent/Yahoo の日足、CSV<br>連動チャートと最大4ウィンドウ | 相場データ、ウォッチリスト、レイアウト | データ入力と Python チャート | 暗号資産の足データと FreqUI |
| **インジケーターとスクリプト** | 対応する Pine v5/v6<br>エディター、サンプル、公開ソースの取り込み、Pine スクリーナー | Pine エディターとコミュニティスクリプト | Python の指標と戦略 | 暗号資産向け Python 戦略 |
| **バックテストと調整** | 相場データを固定。戦略の下書きを比較し、パラメーターとコストの実験を再開 | 戦略レポート、対象プランのディープバックテスト | イベント駆動の検証と最適化 | バックテストと Hyperopt |
| **検証と保存** | 資産曲線、ドローダウン、模擬約定<br>独立検証とオフライン HTML | 戦略指標、取引一覧、出力 | 分析機能とカスタムレポート | 結果の保存と取引データの出力 |
| **通知と取引** | 価格、ウォッチリスト、Pine のアラート<br>リプレイで模擬注文 | アラート、ペーパートレード、対応業者での実取引 | ブローカー接続 | ドライランと自動実取引 |
| **連携と API** | Codex、Claude Code、Qoder、WorkBuddy · 9 つのスキルと 96 個の MCP ツールでファクター検証、一括テスト、約定の確認 | 公式 MCP（プラン別制限） | Python API | REST API と FreqUI |

<details>
<summary>比較に使った公式資料</summary>

- TradingView · [プランと機能](https://www.tradingview.com/pricing/) · [戦略レポート](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [レポートの出力](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [対応ブローカー](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[インストールして起動](#ブラウザーで-glossaquant-を起動)** · [ソースから起動](#ソースからフロントエンドを起動)

[組み込み指標](#組み込みインジケーター) · [4 画面表示](#4-画面で相場を見る) · [相場データ](#無料の相場データソースを選ぶ) · [Pine の取り込み](#tradingview-の-pine-スクリプトを取り込む) · [バックテスト](#三つのエンジンでバックテストを照合する) · [エージェント連携](#エージェントと連携する)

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

## ブラウザーで GlossaQuant を起動

GlossaQuant はローカルサービスを起動し、既定のブラウザーでワークベンチを開きます。インストーラーはソースコードを取得し、不足しているビルドツール、依存パッケージ、検証エンジンを準備して、起動用のショートカットを作成します。

インターネット接続が必要です。macOS では Apple のコマンドラインツールのインストールを求められる場合があります。Windows で C++ ビルドツールや Windows SDK をインストールするには、管理者の承認が必要な場合があります。

> 旧版で更新を確認できない場合は、元のインストール先を指定してページ冒頭の該当コマンドを一度実行してください。コマンドは `main` の最新ソースを取得します。アプリ内の更新通知は[正式版タグ](https://github.com/andyxsoft/GlossaQuant/tags)に基づきます。

### 既定のインストール先

| OS | 新規インストール先 | 起動方法 |
| --- | --- | --- |
| macOS | `~/Applications/` | Finder から **GlossaQuant Browser.app** を開きます。**GlossaQuant.app** は同じワークベンチをデスクトップウィンドウで開きます。 |
| Ubuntu | `~/.local/opt/GlossaQuant/` | アプリケーションメニューから **GlossaQuant** を開きます。 |
| Windows | `%LOCALAPPDATA%\GlossaQuant\` | スタートメニューから **GlossaQuant** を開きます。 |

### インストール先の変更

<details>
<summary>個別のインストール先、ショートカット、ソースからのインストール</summary>

`WORKBENCH_INSTALL_DIR` に絶対パスを設定してから、上記のインストールコマンドを実行します。

```sh
export WORKBENCH_INSTALL_DIR="$HOME/Tools/GlossaQuant"
```

```powershell
$env:WORKBENCH_INSTALL_DIR = 'D:\Apps\GlossaQuant'
```

macOS では `~/Applications` に両方の App のリンクを作成します。Ubuntu の既定のショートカットは `~/.local/share/applications/quant-workbench.desktop` にあり、`XDG_DATA_HOME` が設定されている場合はその `applications/` に作成されます。Windows のショートカットは `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk` です。

ソースコードが手元にある場合は、リポジトリのルートで次のコマンドを使えます。

| OS | コマンド |
| --- | --- |
| macOS | `sh scripts/setup.sh` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

インストール後は、**シミュレーションデータ**を選び、**インジケーターと戦略 → 組み込みストラテジー**で **EMA クロスのバックテスト**を追加します。**チャートの戦略**から **バックテスト**を実行できます。

## ソースからフロントエンドを起動

単体のフロントエンドでは、内蔵データや CSV でチャートと Pine のバックテストを利用できます。リアルタイム相場、検証結果の保存、MCP には上記の手順でインストールしたワークベンチを使います。

リポジトリをクローンし、そのディレクトリで Node.js 22.20 以上を使って実行します。

```sh
npm ci --include=optional
npm run dev
```

1. ターミナルに表示されたローカルアドレスを開きます。
2. **インジケーターと戦略 → 組み込みストラテジー** で **EMA クロスのバックテスト** を選びます。
3. **チャートの戦略** で戦略の横の **バックテスト** をクリックすると、資産曲線、ドローダウン、模擬約定が表示されます。

`npm run build` でフロントエンドをビルドできます。

## 組み込みインジケーター

**インジケーターと戦略 → 組み込み指標**から追加できます。各画面は同じシミュレーション相場を使用しています。 [インジケーターとサンプル戦略の解説](../docs/indicators/README.ja.md)

| インジケーター | チャート画面 | 表示内容 |
| --- | --- | --- |
| EMA クロス | <img src="indicator-images/ema-cross.ja.png" width="380" alt="ローソク足と短期・長期 EMA"> | 20期間 EMA と50期間 EMA が交差した足。 [計算とシグナル](../docs/indicators/README.ja.md#ema-クロス) |
| RSI | <img src="indicator-images/rsi.ja.png" width="380" alt="30と70の基準線を表示した RSI パネル"> | 直近の上昇幅と下落幅の相対的な強さを0〜100で表示。 [計算と設定](../docs/indicators/README.ja.md#rsi) |
| MACD ヒストグラム | <img src="indicator-images/macd.ja.png" width="380" alt="MACD 線、シグナル線、ヒストグラム"> | MACD 線とシグナル線の差の変化。 [2本の線とヒストグラム](../docs/indicators/README.ja.md#macd) |
| ボリンジャーバンド | <img src="indicator-images/bollinger-bands.ja.png" width="380" alt="ローソク足と塗りつぶされたボリンジャーバンド"> | 20期間の移動平均を中心にした価格のばらつき。 [バンドの計算](../docs/indicators/README.ja.md#ボリンジャーバンド) |
| Supertrend | <img src="indicator-images/supertrend.ja.png" width="380" alt="切り替わりの目印が付いた緑と赤の Supertrend ライン"> | ATR による追従線と方向の切り替わり。 [パラメーターと方向転換](../docs/indicators/README.ja.md#supertrend) |

## 4 画面で相場を見る

1. インストールしたブラウザーのワークベンチを起動します。macOS では **GlossaQuant Browser.app** を開きます。
2. ツールバーのマルチスクリーンメニューから画面 2、3、4 を開き、それぞれのディスプレイに移動します。
3. 窓ごとに銘柄、時間足、インジケーター、レイアウトを設定します。同じ番号を開くと前回の状態に戻ります。リアルタイムの監視には対象銘柄の相場配信権限がある Longbridge 口座を接続します。

ウォッチリスト、スクリプト、過去データ、保存済みの検証結果を各ウィンドウで共有します。同一銘柄、時間足、取引セッションへの購読はローカルサービスがまとめます。

## 無料の相場データソースを選ぶ

**相場データを使うすべての機能は、Longbridge のデータを優先して開発・検証します。** Longbridge OpenAPI は米国、香港、中国本土などをカバーし、複数の時間足の履歴や相場データの配信に対応します。対象口座では基本データを無料で利用できます。実際の対象範囲と更新頻度は、市場と口座の権限によって異なります。 [Longbridge の対象範囲](https://open.longbridge.com/docs#quote-coverage) · [相場データの料金](https://open.longbridge.com/pricing)

**Longbridge は下表の相場データ機能をすべて提供します。** 銘柄の監視、戦略シグナルの追跡、アラートには Longbridge を優先してください。Tencent Quotes と Yahoo Finance は、取引終了済みの日足をチャート表示やバックテストに利用できます。

| ワークベンチで利用できるデータ | Longbridge（推奨） | Tencent Quotes | Yahoo Finance |
| --- | --- | --- | --- |
| 対応する株式市場 | 米国、香港、上海・深圳 | 香港、上海・深圳 | 米国、香港、上海・深圳 |
| 過去の日足 | 対応 | 対応、取引終了済みの日 | 対応、取引終了済みの日 |
| 分足など複数の時間足の履歴 | 対応 | 日足のみ | 日足のみ |
| 取引時間中の相場とリアルタイム更新 | 対応、口座の権限による | 非対応 | 非対応 |
| 相場データのプッシュ配信とチャート更新 | 対応、口座の権限による | 非対応 | 非対応 |
| 時間外取引データ | 対象市場・銘柄で対応 | 非対応 | 非対応 |
| 価格・ウォッチリスト・Pine のリアルタイムアラート | 対応 | 非対応 | 非対応 |
| 銘柄情報、ニュース、企業イベント | 対応 | 非対応 | 非対応 |
| 板情報と約定履歴 | 対応 | 非対応 | 非対応 |
| 取引カレンダーと取引所の状態 | 対応 | 非対応 | 非対応 |
| 銘柄スクリーナーと Pine スクリーナー | 対応 | 非対応 | 非対応 |
| サンプルの固定と過去データのバックテスト | 対応 | 対応 | 対応 |
| 株価データの調整 | 標準は未調整、一部の時間足は前方調整に対応 | 未調整 | 株式分割を調整 |
| 利用手続き | 口座開設、OpenAPI の有効化、認証。対象口座では基本データが無料。 | 登録不要 | 登録不要 |

### 登録せずに過去の日足を開く

インストールしたワークベンチでメインチャート上部の **相場データソース**を開き、Tencent Quotes または Yahoo Finance を選びます。`700.HK` や `AAPL.US` などの対応銘柄を入力してください。**バックテスト → オンライン過去相場**ではソースと期間を選べます。レポートにはデータソースと株価の調整方式が記録されます。

### Longbridge の相場データを使う

1. Longbridge アプリで口座を開設します。 [Longbridge 米国口座の開設ガイド](https://longbridge.com/us/en/support/articles/17852034260879)
2. 口座で OpenAPI の利用を有効にします。 [OpenAPI の設定](https://open.longbridge.com/docs)
3. ワークベンチの **設定 → データソース → オンラインデータソース**で Longbridge への接続を選びます。**口座を持っています**を選ぶとブラウザーの認証へ進みます。**口座を持っていません**を選ぶとシンガポールの口座開設特典が表示されます。 [Longbridge シンガポールの口座開設特典](https://sg.longbridge.com/VnDyu48KLm6qRJSS6j)

対象口座では基本の相場データを無料で利用できます。一部の高度なデータは有料です。 [Longbridge の相場データ料金](https://open.longbridge.com/pricing)

![英語表示の Longbridge OpenAPI 設定と口座開設ガイド](images/longbridge-setup.png)

### CSV とシミュレーションデータ

内蔵のシミュレーションデータでチャートを開き、Pine 戦略を試せます。手持ちのデータを使う場合は **バックテスト** で `time,open,high,low,close,volume` 列のある CSV を取り込み、銘柄と時間足を確認します。実行結果を比較するときは、同じサンプルと価格調整方式を使います。

## TradingView の Pine スクリプトを取り込む

ワークベンチをインストールすると、TradingView の公開ページから Pine ソースを読み込み、ローカルのスクリプトライブラリに保存できます。

1. TradingView で、ソースを閲覧できるインジケーターや戦略の公開ページの URL をコピーします。
2. ワークベンチの **インジケーターと戦略 → TradingView リンクを追加**で URL を貼り付け、取り込みを確定します。
3. 取り込んだインジケーターをチャートに表示するか、戦略の横にある **バックテスト**をクリックします。

![公開ページの URL を入力した英語の TradingView スクリプト取り込み画面](images/tradingview-import.png)

[スクリーンショットと同じ公開スクリプトを試す](https://www.tradingview.com/script/rfqg1mLY/)

自作コードも使えます。**Pine エディター**にソース全体を貼り付けるか、ローカルの `.pine` ファイルを開きます。保護付きや招待制の公開ページはリンクとして保存し、利用権限のあるソースを入手してから取り込めます。ローカルで実行するには Pine エンジンとの互換性が必要です。 [TradingView の公開タイプ](https://www.tradingview.com/support/solutions/43000482573-what-are-the-different-types-of-published-scripts/)

## チャート設定や検証結果を次に活かす

- **よく使うチャートとスクリプトを保存。** ウォッチリストの整理、チャートの連動、ローソク足のリプレイができ、インジケーターや戦略をお気に入りに追加できます。 [TradingView のプラン比較](https://www.tradingview.com/pricing/) · [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts)
- **手持ちのデータを活用。** CSV を読み込んで自分のデータでバックテストしたり、内蔵デモデータで新しいスクリプトを試したりできます。
- **同じサンプルで変更の効果を確認。** 相場データを固定し、戦略のパラメーターや取引コストを一つずつ変えて、基準と変更後の結果を比較します。

- **チャートの連動。** 1 画面に最大 4 チャートを配置できます。銘柄・時間足・インジケーターを個別に設定でき、十字カーソルや表示範囲を連動できます。
- **バーリプレイと模擬注文。** 過去のバーを 1 本ずつ進め、資金・手数料・数量を設定します。成行注文は次のバーの始値で模擬約定します。
- **スクリーナーとアラート。** Longbridge の銘柄を絞り込んだり、ウォッチリストの Pine 指標出力を走査したりできます。サービスの実行中は保存済みの価格・ウォッチリスト・Pine のアラートが動作します。

## 研究プロジェクト

複数のスクリプトの版、銘柄、価格のスナップショットを同じプロジェクトに固定できます。新しい会話でも、プロジェクト ID とタスク ID を使って元のデータをたどれます。

- **検証を再開**　FOMC プロジェクトを開いて、完了した組み合わせと失敗した組み合わせを一覧にしてください。元のレポートを残し、中断したタスクだけを再開してください。
- **ファクターを追加**　同じデータで 20 日モメンタムを計算し、共通の日付でイベント期間と比較してください。最後の 1 年はアウトオブサンプル検証用に残してください。
- **結論を確認**　取引回数の減少でドローダウンの変化をどこまで説明できますか？ 確認できた事実、未確認の点、実行 ID をプロジェクトに記録してください。
- **比較結果を出力**　同じデータを使った基準ケースと条件付きの結果を比較するオフライン HTML を作り、ローカルファイルへのリンクを教えてください。

[プロジェクトの作成と再開](../docs/projects.md)

## 三つのエンジンでバックテストを照合する

| エンジン | 用途 |
| --- | --- |
| **PineTS** | 現在のチャートや固定サンプルで対応する Pine 戦略を動かし、資産曲線、ドローダウン、模擬約定を確認します。 |
| **OpenPineScript** | 同じ Pine ソース、固定した相場データ、実際の入力値を使って対応する戦略を独立検証します。検証範囲と項目ごとに最初に差が出た箇所をレポートに記録します。 |
| **ML4T Backtest（Python）** | 同じ固定サンプルで内蔵の SMA／EMA クロスのテンプレートを実行し、等価な Pine 戦略の結果と比較します。 |

シグナルのルール、初期資金、注文数量、手数料、約定時点をそろえたうえで、模擬約定、手数料、資産曲線など共通の結果を比較します。

![PineTS と OpenPineScript の SMA 戦略を照合した英語の独立検証レポート](images/independent-verification.png)

*英語のレポートは SMA デモの PineTS と OpenPineScript の照合結果です。同じサンプルを ML4T で独立に実行した最終資産額も一致しました。*

### レポートを保存・閲覧・比較する

ローカルワークベンチでサンプルを固定し、バックテストを保存します。**保存済みバックテスト**で実行 ID から結果を開き直したり、インタラクティブな HTML を書き出してオフラインで閲覧したりできます。

同じサンプルで基準となる実行と変更後の実行を比較し、資産曲線、ドローダウン、取引件数の変化を確認できます。

**パラメーターとコストの実験**では、同じ固定データに対して入力値や手数料を変えた結果を比較できます。進行状況を保存し、後から再開できます。レポートにはウォームアップ区間、評価区間、入力値、コストが記録されます。

<table width="100%">
  <tr>
    <th width="50%">オフラインレポート</th>
    <th width="50%">2 件の結果を比較</th>
  </tr>
  <tr>
    <td><a href="images/backtest-report.png"><img src="images/backtest-report.png" alt="成績指標、価格チャート、資産曲線を表示したオフラインレポート" width="420"></a></td>
    <td><a href="images/run-comparison.png"><img src="images/run-comparison.png" alt="同じ相場データで二つの戦略の資産曲線を比較した結果" width="420"></a></td>
  </tr>
</table>

## エージェントと連携する

Skills が研究手順を案内します。エージェントはローカル MCP を通じて、作成した Pine スクリプトの下書き保存、データの固定、戦略のバックテスト、結果の確認ができます。調査用コマンドはワークベンチのウィンドウを閉じた状態でも実行できます。

| クライアント | 連携方法 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | **設定 → Agent 連携** で **Codex** を選び、セットアップ後に表示される `codex mcp add` を実行します。 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | **Claude Code** を選び、セットアップ後に表示される `claude mcp add` を実行します。 |
| [Qoder](https://docs.qoder.com/cli/mcp-servers) | **Qoder** を選び、セットアップ後に表示される `qoder mcp add` を実行します。IDE では STDIO も設定できます。 |
| [WorkBuddy](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector) | **コネクタ → カスタムコネクタ → MCP の追加** から [設定例](../docs/agent.md#workbuddy) に従って `quant_workbench` を登録します。 |
| DeepSeek Harness | プロジェクトの `skills/` を使い、Harness の MCP クライアントにワークベンチのローカル STDIO コマンドを設定します。 [MCP の設定](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) · [Skills の設定](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) |

手動で連携する場合は、**インストール済みのワークベンチの実行ファイル**をコマンドに、`--research-mcp` を第 1 引数に指定します。別のワークスペースを使う場合は `--data-dir` とその絶対パスを追加します。エージェントにチャート操作を許可するには、現在の画面で操作権限を有効にします。モデルの利用料金は、各エージェントの提供元の料金体系に従います。

**新しい会話で、最初に読み取り専用で確認**

> `quant_workbench` の `get_workbench_capabilities` を呼び出し、接続先のワークスペースと使える研究ツールを教えてください。既存のプロジェクトと FOMC データの対象期間も確認してください。ダウンロード、書き込み、バックテストはまだ行わないでください。

エージェントに次のように依頼できます。

> Pine で EMA クロス戦略を書いてください。5/13 と 8/21 を別々の下書きに保存し、同じ固定データでバックテストして、収益率、ドローダウン、取引件数、手数料を比較してください。

### スキルと MCP の使い方

目的を伝えると、スキルが エージェントに調査手順と確認項目を示し、エージェントが MCP 経由でワークベンチを操作します。契約バージョン 6 の内訳は、**機能照会 1 件、研究ツール 66 個、ワークベンチ用ツール 29 個**です。

| 依頼の例 | 使用するスキル | MCP 呼び出しの例 |
| --- | --- | --- |
| 右のチャートを SPY の日足に切り替えて。 | [ワークベンチ](../skills/quant-workbench/SKILL.md) | `get_workbench_views`<br>`set_chart_market` |
| ウォッチリストをスキャンして、条件に合う銘柄を表示して。 | [ワークベンチ](../skills/quant-workbench/SKILL.md) | `start_screener`<br>`get_screener_scan` |
| 前回のプロジェクトを探して、データの範囲を確認して。 | [プロジェクト](../skills/quant-project/SKILL.md)<br>[データ確認](../skills/quant-data/SKILL.md) | `get_project_overview`<br>`get_source_coverage` |
| 元の版を残して Pine を書き換え、同じデータで検証して。 | [Pine 作成](../skills/pine-script-authoring/SKILL.md)<br>[バックテスト](../skills/quant-backtest-run/SKILL.md) | `fork_draft`<br>`run_draft_backtest` |
| イベント期間を検証し、モメンタムとボラティリティを比較して。 | [ファクター研究](../skills/quant-factor-research/SKILL.md) | `run_event_study`<br>`compare_factors` |
| 計画を確認し、中断した一括テストを再開して。 | [タスク計画](../skills/quant-research-planning/SKILL.md) | `validate_research_task`<br>`resume_research_task` |
| 最初に異なる約定を探し、根拠をプロジェクトに記録して。 | [検証](../skills/quant-backtest-audit/SKILL.md)<br>[研究レポート](../skills/quant-research-report/SKILL.md) | `compare_project_results`<br>`append_project_note` |

プロジェクトの作成、指定プロジェクトへの書き込み、現在のウィンドウの操作は個別に許可します。ウィンドウを閉じても保存済みの記録を参照できます。一括処理はクライアントが段階的に進め、切断後はタスク ID で再開できます。戦略の注文はシミュレーションのみです。

## ローカルワークベンチの構成

ブラウザーは手元のコンピューター上のサービスに接続します。サービスが相場データ、アラート、ワークスペースを管理し、ブラウザーを閉じた状態でも MCP から保存済みの研究データを使えます。

```mermaid
flowchart TB
    Browser["ブラウザーのワークベンチ"] <-->|HTTP| Service["ローカルサービス"]
    Desktop["macOS アプリ"] <-->|IPC| Service
    Providers["相場データ提供元"] --> Service
    Service <--> Storage[("SQLite と検証結果")]
    Service <--> Research["検証エンジン"]
    Agent["ローカル MCP とエージェント"] <-->|STDIO| Research
    Research <--> Storage
```

## ドキュメント

- [ドキュメント一覧](../docs/README.md)
- [組み込みインジケーターとサンプル戦略](../docs/indicators/README.ja.md)
- [Longbridge の接続（中国語）](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP ツールリファレンス（中国語）](../skills/quant-workbench/references/mcp.md)
- [アーキテクチャと研究フロー（英語）](../docs/architecture.md)
- [バージョン履歴（中国語）](../CHANGELOG.md)

同梱するコミュニティ製 Pine スクリプトの作者、出典、ライセンスは各ソースコードに記載しています。 [GPL-3.0 全文](../public/licenses/GPL-3.0.txt)
