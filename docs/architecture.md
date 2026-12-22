# GlossaQuant architecture

## Runtime and data flow

```mermaid
flowchart TB
    browser["Browser workbench<br/>Up to four tabs"]
    desktop["macOS desktop app<br/>Tauri WebView"]
    agent["Codex, Claude Code, Qoder and other MCP clients"]
    host["Local Rust service<br/>Market data, settings and alerts"]
    research["Node.js research service<br/>Projects, factors and experiments"]
    feeds["Longbridge live and history<br/>Tencent and Yahoo daily bars"]
    history[("SQLite market history<br/>Separate sources and settings")]
    engines["Research engines<br/>PineTS · OpenPineScript · ML4T"]
    archive[("Local research archive<br/>Snapshots, runs and reports")]

    browser <-->|"Loopback HTTP and events"| host
    desktop <-->|"Tauri IPC and events"| host
    agent <-->|"STDIO MCP"| research
    host <-->|"Research requests"| research
    host <-->|"History queries and live subscriptions"| feeds
    host -->|"Stores confirmed bars"| history
    history -->|"Read-only sample selection"| research
    research -->|"Runs with frozen inputs"| engines
    research <-->|"Save or reopen by ID"| archive
```

- The browser workbench is the main interface on all three platforms. The macOS app uses the same TypeScript UI. Lightweight Charts renders charts, CodeMirror edits Pine, and a PineTS Web Worker computes indicators and chart backtests. The standalone Vite frontend supports built-in or imported CSV data. [Frontend host](../src/workbench-host.ts) · [Pine worker](../src/pine.worker.ts)
- Each tab acquires its own screen and session. A second homepage can obtain a one-time ticket from a live tab on the same origin. Reloading a valid session restores the screen. Agent control stays with the authorized page. [Screen allocation](../src/browser-screen.ts)
- The local service shares equivalent Longbridge subscriptions, history requests, and quote snapshots across browser tabs. Each screen restores its own symbols, intervals, indicators, and layout. The service keeps shared preferences, scripts, and alert rules in local SQLite databases. [Browser service](../src-tauri/src/browser_service.rs) · [Market data adapters](../src-tauri/src/market.rs)
- Live charts show locally cached confirmed bars while the service refreshes market data and the worker calculates indicators. New chart selections can read their cache while an earlier synchronization is still pending. Recent unchanged chart snapshots can reuse Pine results. A new chart opens on the latest 120 bars by default. The Charts & layout settings control how many are visible. [Live chart loading](../src/live-workspace.ts)
- The installed workbench can use saved market history or imported CSV for research. Longbridge supplies both historical and live data where the account has access. Tencent Quotes and Yahoo Finance supply completed daily bars. [Data source capabilities](../src/market-data-gateway.ts)
- STDIO MCP can open research archives and run experiments with the GUI closed. Chart and script-library operations require user authorization in the target workbench view. [Agent setup](agent.md) · [MCP entry](../research/entry.mjs)

## From a chart to a reproducible result

```mermaid
flowchart TB
    data["Choose market history, CSV or demo data"]
    sample["Freeze the sample<br/>Review source, interval and coverage"]
    baseline["Save a PineTS baseline<br/>Inputs, costs, warm-up and scoring dates"]
    candidates["Run candidate revisions<br/>or a recoverable parameter and cost experiment"]
    verify["OpenPineScript<br/>Rerun a supported Pine baseline"]
    python["ML4T Backtest<br/>Run equivalent SMA or EMA rules"]
    review["Review saved results<br/>Compare runs or export offline HTML"]

    data --> sample --> baseline
    baseline -->|"Same sample"| candidates
    baseline -->|"Same Pine source and effective inputs"| verify
    sample -->|"Same bars and matching assumptions"| python
    candidates --> review
    verify -->|"Coverage and first mismatch"| review
    python --> review
```

Chart-based backtests use the selected chart’s interval and visible confirmed bars by default. You can select dates and intervals manually. Maximizing the chart’s backtest opens its report with the corresponding Pine source or Python template. The capital and position sizing button opens the execution settings. [Sample selection](../src/research-sample.ts)

Saved runs retain the data snapshot, strategy revision, effective inputs, costs, and scoring range. Use the same data and currency when comparing saved runs. OpenPineScript checks its supported subset of Pine strategies. ML4T runs separate Python templates with their own supported settings. [MCP research guide](../skills/quant-workbench/references/mcp.md) · [Research service](../research/service.mjs)

The [backtest player](../src/backtest-report-replay.ts) reads the selected chart preview or a completed run. [Replay frames](../src/backtest-replay-data.ts) align candles, volume, fills, risk events and closing equity by bar time. Switching to full screen or hiding the equity pane preserves the current bar. Playback makes no market data requests and creates no additional runs.

Independent backtests offer relative date ranges alongside custom dates. Pine runs can set initial capital, default order size, commissions, slippage, long and short margin, and optional close-based risk rules. Position stops and targets use the average entry price. The account drawdown limit uses peak closing equity and prevents new entries for the rest of the run. Risk close orders are queued for the next bar. The report records simulated margin warnings and calls and can replay saved candles, fills, and equity from the beginning. [Pine strategy runner](../src/pine-strategy.ts) · [Report replay](../src/backtest-report-replay.ts)

The [Pine order audit](../src/pine-audit.ts) observes order calls and broker results without changing how PineTS matches orders. The workbench and offline reports use the same stored diagnostics. For a [portable replay](agent.md#pine-backtest-review), the source CLI checks the saved inputs and runner, then compares a fresh run in isolation with the recorded output before saving a new run in the target workspace. The archive contains the script and market data. Review both before sharing it.

The Python templates use a long-only cash account. They accept fixed share counts, cash targets, and equity percentages. Cash and equity targets convert to shares at the signal close, with fills and cash checks at the next open. The templates also support closing-price stops, profit targets, and account drawdown halts. Reports replay the archived risk events at the trigger bar. [ML4T runner](../research/ml4t-runner.py)

The watchlists, chart layouts and Pine screener support day-to-day monitoring. Bar replay supports simulated orders. A saved Longbridge draft can enter forward observation once the user confirms it in the workbench. [Chart entry point](../src/main.ts) · [Script alerts and observation](../src-tauri/src/script_alerts.rs)

## Project records and recovery

Both the workbench and the local MCP server use the [project service](../research/project-operations.mjs). A project stores references to script revisions and frozen data, so editing a draft later preserves the baseline. The [project store](../research/project-store.mjs) tracks revisions, grants and write receipts. Separate windows can display different projects from the same workspace.

1. The [event calendar](../research/events/calendar.mjs) aligns dated releases with eligible daily bars. A sample records its time policy and content hash. Check that the source actually covers the comparison period.
2. The [factor service](../research/factor-operations.mjs) computes series and evaluates forward returns. A threshold can become a frozen entry rule. A rule constrains entries only.
3. A [research task](../research/project-research.mjs) records the plan and completed runs. Each advance is bounded. A client can reconnect, read progress, then continue the original task. Reusing a request ID with identical arguments lets the client recover a write result.
4. [Review a project](projects.md#english-walkthrough) by following an experiment back to the report, event sample, strategy revision and exact market snapshot. A saved news reference by itself does not establish use in an experiment.

## 软件版本与升级

[版本记录](../CHANGELOG.md)区分 `main` 的未发布改动和正式标签。公开同步默认不改版本、不打标签。版本号表示交付给安装用户的一批改动，提交和构建用 Git 提交号区分。

| 改动 | 处理方式 |
| --- | --- |
| 文档、GIF、翻译、仓库更名、日常预设和界面调整 | 同步到 `main`，需要用户了解的内容记入「未发布」，合并到下次正式发布 |
| 兼容性修复、安装或显示问题 | 集中发布补丁。版本命令默认仅允许下一补丁 |
| 新的完整工作流程或对外能力 | 作为里程碑规划，明确发布后升次版本，补丁归零。单看预设数或提交数无法判断 |
| 进入稳定版或不兼容变更 | 单独评估兼容性、迁移和回退。主版本需要明确选择 |

正式发布时用 `npm run version:set -- X.Y.Z` 同步 npm、Cargo 和 Tauri。次版本追加 `--minor`，主版本追加 `--major`。执行 `npm run version:check -- vX.Y.Z` 核对版本和变更记录，再比对公开仓库最高正式标签。已有标签固定在原提交。MCP 服务、工具契约与 Skill 包分别按各自的变化核对。

已安装工作台启动时检查 GitHub 标签。连续运行时，本机服务每 24 小时查询一次。同一工作区的各个浏览器窗口和原生窗口共用检查结果。发现新版后，顶部显示对应的升级入口，当前版本也可在「设置 → 常规 → 版本与更新」里查看。

点击「立即升级」后，程序下载该标签对应的固定提交，并在后台复用当前操作系统的源码安装器。准备完毕后，工作台会退出，安装器完成替换后重开原使用方式。升级使用原安装位置和本机工作区目录。升级失败时，可在同一设置位置查看本机日志并重试。

[Skill 与命令行升级](agent.md#升级工作台)按需检查正式标签，独立于界面每天一次的自动检查。升级时先检查当前工作区是否空闲，按固定提交下载源码，核对版本后再安装。macOS 独立网页版继续使用网页服务。终端升级完成后由用户从原入口打开工作台。
