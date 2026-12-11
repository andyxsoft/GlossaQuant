# GlossaQuant architecture

## Runtime and data flow

```mermaid
flowchart TB
    browser["Browser workbench<br/>Up to four windows"]
    desktop["macOS desktop app<br/>Tauri WebView"]
    agent["Codex, Qoder and other MCP clients"]
    host["Local Rust service<br/>Market data, settings and alerts"]
    research["Node.js research service<br/>Samples, drafts and experiments"]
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
- The local service shares equivalent Longbridge subscriptions, history requests, and quote snapshots across browser windows. Each screen restores its own symbols, intervals, indicators, and layout. The service keeps shared preferences, scripts, and alert rules in local SQLite databases. [Browser service](../src-tauri/src/browser_service.rs) · [Market data adapters](../src-tauri/src/market.rs)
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

Independent backtests offer relative date ranges alongside custom dates. Pine runs can set initial capital, default order size, commissions, slippage, long and short margin, and optional close-based risk rules. Position stops and targets use the average entry price. The account drawdown limit uses peak closing equity and prevents new entries for the rest of the run. Risk close orders are queued for the next bar. The report records simulated margin warnings and calls and can replay saved candles, fills, and equity from the beginning. [Pine strategy runner](../src/pine-strategy.ts) · [Report replay](../src/backtest-report-replay.ts)

The Python templates use a long-only cash account. They accept fixed share counts, cash targets, and equity percentages. Cash and equity targets convert to shares at the signal close, with fills and cash checks at the next open. The templates also support closing-price stops, profit targets, and account drawdown halts. Reports replay the archived risk events at the trigger bar. [ML4T runner](../research/ml4t-runner.py)

The watchlists, chart layouts and Pine screener support day-to-day monitoring. Bar replay supports simulated orders. A saved Longbridge draft can enter forward observation once the user confirms it in the workbench. [Chart entry point](../src/main.ts) · [Script alerts and observation](../src-tauri/src/script_alerts.rs)
