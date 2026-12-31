<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant のアプリアイコン">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>移動平均線の期間を少し長くしたら、あの損失は避けられただろうか。</strong></p>

<p align="center">GlossaQuant でチャートを開き、<strong>Codex、Claude Code、Qoder、WorkBuddy</strong> に気になる条件を伝えてみてください。手元のパソコンでバックテストを行い、気になった取引を一つずつ振り返れます。</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <strong aria-current="page">日本語</strong> · <a href="README.ko.md">한국어</a>
</p>

## コマンド一つでインストール

任意のフォルダーでターミナルを開き、OS に合うコマンドを一つ実行します。GitHub の `main` からソースを取得し、必要なツールと依存パッケージを用意して、このコンピューターでビルドします。インストール後に一時ファイルは削除されます。Git、Node.js、Rust の事前インストールは不要です。完了するまでネットワークに接続しておいてください。

**macOS 13.5+ · Ubuntu 24.04 Desktop**

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh'
```

**Windows 11 x64 · PowerShell**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.ps1').Content))
```

<details>
<summary>Ubuntu に curl がない場合はこちら</summary>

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

インストールが終わったらターミナルを閉じ、下のアイコンを開きます。ローカルサービスが起動し、既定のブラウザーにチャートが表示されます。

| OS | アイコンの場所 |
| --- | --- |
| macOS | Finder で **⇧⌘G** を押し、`~/Applications` と入力して **GlossaQuant Browser.app** をダブルクリックします。 |
| Windows | スタート → **GlossaQuant** |
| Ubuntu | アプリケーション → **GlossaQuant** |

チャート上部の **デモを切り替え** をクリックすると、証券口座なしでデモのローソク足を確認できます。実際の相場を見るには **相場データソース** から取得先を選びます。

[インストール先とオプション](#ブラウザーで-glossaquant-を起動)

最後のタブを閉じても、60 秒以内ならそのまま接続し直せます。デスクトップのウィンドウが閉じていて、監視中のアラートもなければ、処理中のリクエストが終わり次第サービスは終了します。一時停止中や期限切れのアラートは対象外です。

### AI クライアントを接続する

**設定 → Agent 連携** で Codex、Claude Code または Qoder を選び、表示されたセットアップコマンドと、その出力にある `mcp add` コマンドを順に実行します。WorkBuddy では [MCP コネクターを手動で追加](../docs/agent.md#workbuddy)します。

新しいチャットで「GlossaQuant につながってる？ 今開いているワークスペースはどれ？」と聞いてみてください。複数の作業環境を使い分けている場合は、保存先のパスも確認しておくと安心です。

### GlossaQuant を更新する

「GlossaQuant の新しいバージョンはある？」と聞くと、更新の有無を確認できます。インストールする場合は「最新版に更新して」と伝えます。ターミナルでは実行ファイルに `--check-update` または `--upgrade` を付けます。更新前に作業を保存し、ウィンドウを閉じてサービスの終了を待ってください。[旧版からの更新手順（英語）](../docs/agent.md#upgrading-an-existing-installation)

[エージェントと連携する](#エージェントと連携する) · [スキルと MCP](#スキルと-mcp-の使い方) · [研究プロジェクト](../docs/projects.md) · [ドキュメント](../docs/README.md)

## スキルと MCP でできること

まずはチャートを見やすくしてみましょう。次にデモデータで売買を試し、最初の取引について続けて質問してみます。

### MACD を拡大してから元に戻す

デモデータに切り替えます。**設定 → Agent 連携** でこのウィンドウの操作を許可し、設定を閉じてから順に送信します。

1. このチャートにボリンジャーバンドを追加して、下に MACD を出して。
2. 下の棒グラフをもう少し大きく見たい。
3. 指標は両方とも残して、さっきの配置に戻して。

![MCP でボリンジャーバンドと MACD を追加し、MACD の拡大表示を解除するまで](images/agent.ja.gif)

元の配置に戻しても、追加した指標は残ります。チャートが 2 枚あれば「左のチャートだけ」と指定できます。

### 最初の取引でいくら利益が出た？

> デモの 1 時間足で試して。5 期間 EMA が 13 期間 EMA を上抜けたら 1 単位買って、下抜けたら売る。手数料とスリッページはひとまずゼロで。

[この例](../skills/quant-workbench/references/mcp.md#无缓存试跑)では元手を 1 万ドルとし、336 本の足で 7 回の取引が完了しました。続けてこんなふうに聞けます。

> 最初はいくらで買って、いくらで売ったの？ 利益の計算も見せて。

最初の買値は 109.43 ドル、売値は 122.20 ドルです。数量は 1 単位なので、差額の **12.77 ドル** がそのまま利益になります。レポートで取引を選ぶと、当時の値動きをチャートで確認できます。

**プライバシー** · MCP の応答にはローカルパス、戦略コード、取引記録が含まれる場合があります。実際の作業領域に接続する前にクライアントのデータ設定を確認してください。認証情報や認可用リンクはチャットに貼り付けないでください。

## 追加する前に見比べる

クイック検索に `BB` と入力し、サムネイルを開きます。ボリンジャーバンド、バンド幅、%B の違いを確認してからチャートに追加します。フロントエンドだけでも試せます。 **指標 91 件 · 戦略 27 件** · [画像付き一覧（簡体字中国語）](../docs/indicators/README.zh-CN.md#图文速查表)

サイドバーで種類、リスト、用途を選び、名前や作者で絞り込めます。`RSI divergence`、`community @everget`、`volume breakout strategy` などで検索できます。[TradingView 対応表（簡体字中国語）](../docs/indicators/tradingview-coverage.zh-CN.md)

![BB で検索してボリンジャーバンドの説明を確認し、チャートに追加](images/picker.ja.gif)

## 応用例 · FOMC の発表と戦略の成績

> 米国の政策金利が発表される前後は、SPY の値動きが大きい気がする。その時期に新規の取引を控えたら、スーパートレンドの成績は良くなる？

まず SPY の日足で、発表前後とそれ以外の日の値動きを比べます。次に、発表前後のエントリーを見送る場合と普段どおり取引する場合で、手数料を引いた後の成績を比べます。ここでは売買の方向と手数料率も変えて試しました。

| エージェントがローカルで実行する処理 | ワークベンチで確認できる内容 |
| --- | --- |
| **データを確認**　SPY の日足と Pine の版を固定し、声明の発表時刻を取引日に対応付けます。 | 価格の出所、声明原文へのリンク、対象期間内外の日付、データの欠損。 |
| **ファクターを検証**　同じ曜日の取引日と比較し、シグナルを遅らせた場合も検証します。 | 騰落率とその絶対値、サンプル数、対象外となった理由。 |
| **18 通りを一括検証**　3 方向 × 3 つのエントリー条件（制限なし、期間内のみ、期間外のみ）× 2 種類の手数料率（0.1%、0.2%）。 | 各条件の純リターン、最大ドローダウン、取引回数、約定明細。取引ゼロの結果も残ります。 |

**見送った取引を一つ確かめる**

> 手数料 0.1% で売りから入るケースを見せて。最初に見送った取引のシグナルが出たとき、声明はもう公表されていた？ 保存した結果だけで確認して。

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

macOS で Apple のコマンドラインツールのインストールを求められたら、完了後に同じコマンドを再実行します。Ubuntu ではシステムパッケージの導入に `sudo` が、Windows では C++ ビルドツールや Windows SDK の導入に管理者の承認が必要になる場合があります。

Windows と Ubuntu では独立した検証エンジンもインストールします。macOS のブラウザー版はワークスペースに導入済みのエンジンを使います。

<details>
<summary>macOS のオプション · ネイティブアプリとブラウザー起動用アイコンをまとめてインストール</summary>

**GlossaQuant.app** と独立した検証エンジンをインストールする場合や、既存のネイティブ版を更新する場合はこちらを使います。既定では両方のアイコンから同じワークスペースを開けます。

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh -s -- --desktop'
```

</details>

> 旧版を更新するときはワークベンチを閉じ、元の場所に再インストールします。macOS ネイティブ版には上のオプション、ブラウザー版にはページ冒頭のコマンドを使います。インストール時には `main` の最新ソースを取得します。アプリ内の更新通知は[正式版タグ](https://github.com/andyxsoft/GlossaQuant/tags)に基づきます。

### 既定のインストール先

| OS | 新規インストール先 | 起動方法 |
| --- | --- | --- |
| macOS | `~/Library/Application Support/GlossaQuant/web/` | 起動アイコンは `~/Applications/GlossaQuant Browser.app` にあります。 |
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

ワークスペースを変更するには `WORKBENCH_DATA_DIR` にインストール先とは別の絶対パスを指定します。起動アイコンにその場所が保存されます。再インストール時も同じパスを指定してください。

起動アイコンは `~/Applications/GlossaQuant Browser.app` にあります。 Ubuntu の既定のショートカットは `~/.local/share/applications/quant-workbench.desktop` にあり、`XDG_DATA_HOME` が設定されている場合はその `applications/` に作成されます。Windows のショートカットは `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk` です。

ソースコード、Node.js 22.20 以降、npm がある場合はリポジトリのルートで `npm run workbench:install` を実行します。環境の確認だけなら `npm run workbench:install -- --check` を使います。npm がない場合は下表のコマンドを使えます。

| OS | コマンド |
| --- | --- |
| macOS | `sh scripts/setup.sh --browser-only` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

インストール後は、**デモを切り替え** をクリックし、**インジケーターと戦略 → 組み込みストラテジー**で **EMA クロスのバックテスト**を追加します。**チャートの戦略**から **バックテスト**を実行できます。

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
2. ツールバーのマルチスクリーンメニューから画面 2、3、4 を新しいタブで開きます。必要に応じてタブを別のディスプレイに移動できます。
3. タブごとに銘柄、時間足、インジケーター、レイアウトを設定します。同じ番号を開くと前回の状態に戻ります。リアルタイムの監視には対象銘柄の相場配信権限がある Longbridge 口座を接続します。

ウォッチリスト、スクリプト、過去データ、保存済みの検証結果を各タブで共有します。同じブラウザーでホームを 2 つ開くと、両方で相場を受信できます。同一銘柄、時間足、取引セッションへの購読はローカルサービスがまとめます。

## 無料の相場データソースを選ぶ

日足のチャートや過去の値動きで試すバックテストには、Tencent または Yahoo Finance を使えます。どちらも取引が終了した日の日足を取得します。

日中の値動きや売買シグナルを追ったり、アラートを受け取ったりするには、Longbridge に接続します。米国株、香港株、中国本土の A 株などの過去のチャートと株価配信に対応しています。対象の口座では基本データを無料で利用できます。対象銘柄や配信の遅れは市場と口座の権限によって異なります。 [Longbridge の対象範囲](https://open.longbridge.com/docs#quote-coverage) · [相場データの料金](https://open.longbridge.com/pricing)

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

プロジェクトには、検証に使ったスクリプトの版、銘柄、当時の株価データをまとめて残せます。新しいチャットでも「前回の FOMC の検証」と伝えれば、続きから始められます。

- 前回のテストで終わったものと失敗したものを教えて。途中で止まった分だけ再開して、元のレポートは残しておいて。
- 20 日間の騰落率も手がかりになるかな？ FOMC の検証と同じ日付で比べて。最後の 1 年はルールを決めた後の確認用に取っておいて。
- ドローダウンが小さくなったのは、単に取引が減ったから？ 分かったこととまだ判断できないことを、レポートと一緒に記録して。
- 発表前後の取引を見送った場合と普段どおりの場合を並べて、オフラインで開けるファイルにして。

[プロジェクトの作成と再開](../docs/projects.md)

## 三つのエンジンでバックテストを照合する

| エンジン | 用途 |
| --- | --- |
| **PineTS** | 現在のチャートや固定サンプルで対応する Pine 戦略を動かし、資産曲線、ドローダウン、模擬約定を確認します。 |
| **OpenPineScript** | 同じ Pine ソース、固定した相場データ、実際の入力値を使って対応する戦略を独立検証します。検証範囲と項目ごとに最初に差が出た箇所をレポートに記録します。 |
| **ML4T Backtest（Python）** | 同じ固定サンプルで内蔵の SMA／EMA クロスのテンプレートを実行し、等価な Pine 戦略の結果と比較します。 |

ストラテジーのバックテスト画面で、現在のチャートのプレビューや保存済みの結果を 1 本ずつ再生できます。実行後の自動再生を選ぶと、計算が終わり次第再生が始まります。ローソク足、出来高、売買マーカー、口座評価額が連動し、全画面表示やローソク足のみの表示に切り替えても再生位置は変わりません。

シグナルのルール、初期資金、注文数量、手数料、約定時点をそろえたうえで、模擬約定、手数料、資産曲線など共通の結果を比較します。

注文が約定しなかった理由や、終値ベースのドローダウンがバー内のドローダウンを上回る理由は、[Pine バックテストの検証ガイド](../docs/agent.md#pine-backtest-review)で確認できます。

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

> 前に調べた米国の政策金利のプロジェクト、残ってる？ データがいつまであるかだけ教えて。追加の取得や再計算はまだしなくていいよ。

先ほどの移動平均線の例で、期間の違いを比べてみましょう。

> EMA の期間を 5 と 13 から 8 と 21 に変えたら、ドローダウンは小さくなる？ 同じデータで試して、両方の結果を残して。

### スキルと MCP の使い方

「右のチャートを週足にして」と頼めば、銘柄はそのままで表示が変わります。直前に別のバックテストの話をしていて、どちらを指すか曖昧なときは、変更前に確認が入ります。

| 頼み方の例 | 関連するスキル | 確認できること |
| --- | --- | --- |
| 右だけ SPY の日足にして。 | [ワークベンチ](../skills/quant-workbench/SKILL.md) | 右の銘柄と時間足、左右のチャートの連動設定。 |
| ウォッチリストで今日 3% 以上下がっているのはどれ？ | [ワークベンチ](../skills/quant-workbench/SKILL.md) | 該当する銘柄と下落率、株価の取得時刻。 |
| 前回の調査、どこまで進んでた？ | [プロジェクト](../skills/quant-project/SKILL.md)<br>[データ確認](../skills/quant-data/SKILL.md) | 最後に終わった作業と不足しているデータ。 |
| 元の設定を残して、短期線を 5 から 8 に変えて。 | [Pine 作成](../skills/pine-script-authoring/SKILL.md)<br>[バックテスト](../skills/quant-backtest-run/SKILL.md) | 同じ期間で比べた取引とドローダウンの違い。 |
| 発表日は下がりやすいの？ それとも上下の振れが大きいだけ？ | [ファクター研究](../skills/quant-factor-research/SKILL.md) | 値動きの方向と大きさ、それぞれの集計。 |
| 昨日の分が途中なら、続きからお願い。 | [タスク計画](../skills/quant-research-planning/SKILL.md) | 完了した件数と残りの進捗。 |
| 最初に違いが出た取引をプロジェクトにメモして。 | [検証](../skills/quant-backtest-audit/SKILL.md)<br>[研究レポート](../skills/quant-research-report/SKILL.md) | 両方の約定記録と、違いをまとめたメモ。 |

プロジェクトの作成、書き込み、ウィンドウの操作は個別に許可できます。画面を閉じた後でも以前のレポートを読めます。一括テストは中断したところから再開できます。売買はすべてシミュレーションです。

<details>
<summary>仕組みを詳しく知りたい方へ</summary>

スキルは、どのチャートやレポートを指しているのか、操作後に何を確認するかを判断する手がかりになります。MCP が AI と手元の GlossaQuant をつなぎます。

[9 つのスキルと 96 個の MCP ツール](../skills/quant-workbench/references/mcp.md)

</details>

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
