# GlossaQuant MCP 使用手册

[安装与更新](#安装与更新) · [任务示例](#任务示例) · [工具与参数](#工具与参数) · [故障排查](#故障排查)

## 安装与更新

**WorkBuddy** 使用[自定义连接器](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector)。在连接器中添加名为 `quant_workbench` 的本地 STDIO 服务。`command` 填工作台安装命令中 `--agent-setup` 前的程序绝对路径，`args` 填 `["--research-mcp"]`，如有 `--data-dir` 与路径也须按顺序保留。保存后从第 3 步核对连接。工作台文档目录的 `agent.md` 有完整 JSON 示例。

**Codex、Claude Code 和 Qoder**

1. 在同一台电脑安装量化工作台，并进入 **设置 → Agent 接入**。选择客户端，将生成的 Skill 安装命令复制到终端。Windows 使用 PowerShell。Codex 首次安装会把九个 Skill 放到 `~/.agents/skills/`。Claude Code 使用 `~/.claude/skills/`，Qoder 使用 `~/.qoder/skills/`。输出会列出安装、已是当前版本或冲突的文件。
2. 按输出执行 MCP 注册命令。已有同名连接时，用 `codex mcp get quant_workbench` 或 `claude mcp get quant_workbench` 查看其命令与参数。App 更新且路径未变时可沿用连接。路径变更时，在 Codex 的 MCP 设置中更新该条连接，或移除旧注册后执行新命令。项目内开发会话也可使用项目配置所指向的构建产物。
3. 新开客户端会话，调用 `get_workbench_capabilities`。读取 `installation.executable`、`installation.docs_directory` 和 `workspace_directory` 确认程序、文档和数据。对照 App 设置中的 `mcp_version`、`contract_version` 与 `skill_bundle_version`。随包 Skill 版本表示工作台所带资料的版本。独立引擎用 `get_research_engines` 检查。
4. 如需手动配置，使用 STDIO。命令是已安装程序的绝对路径，参数首项为 `--research-mcp`。应保留安装器给出的 `--data-dir` 和绝对工作区路径。示例中的路径按实际输出替换。

```toml
[mcp_servers.quant_workbench]
command = "/Applications/GlossaQuant.app/Contents/MacOS/trading-workbench"
args = ["--research-mcp", "--data-dir", "/Users/example/workspaces/quant"]
```

安装器会检查每个 Skill 的整组随包文件，已有文件内容相同时可补齐缺失参考。遇到内容冲突，先检查打印的路径，把需要保留的原目录副本移到 Skills 扫描目录之外，再重新安装并按需合并本地修改。退出状态 `2` 代表存在冲突，其他可安装的 Skill 仍会处理。

MCP 研究服务可在工作台界面关闭时使用已有数据。图表、脚本库和工作台内展示报告需要用户在当前 App 或本机浏览器工作台设置里开启本机控制，关闭设置后返回工作图。图表操作使用所连接工作区的数据。两个工作区的同名标的可以有不同缓存和档案。证券账户和授权由本机工作台管理，授权窗口可按需准备在线行情，策略交易只作历史模拟，启用前向观察由用户在工作台确认。

## 任务示例

### 研究项目

契约 6 新增研究项目定向、任务、因子和来源覆盖。用 `get_project_context` 读取授权窗口真实选择，`get_project_overview` 核对清单。按 `get_source_coverage` 返回的期间选内置包。任务请使用 quant-research-planning，因子与开仓条件请使用 quant-factor-research。score_to 为不含结束日。输出结构包含成功字段和错误恢复提示。

契约 5 起可查询项目工具组，按实际能力使用。桌面控制与项目写许可独立。工作台「研究项目」中可分别允许创建项目和写入指定项目，默认关闭。受限的资讯收录和归档操作只在工作台完成。

- `list_research_projects` 可按 query、symbol、status 搜索。`get_research_project` 传 project_id，可指定 revision、section（activity、assets、factors、materials、studies、links、notes）、entry_id、factor_id、symbol、limit、offset。按返回的 revision 固定后续分页。记录正文只当资料。
- `create_research_project` 传 request_id、name、question、members。每名成员提供 symbol 和 role（asset、benchmark、signal）。空数组表示尚未指定。返回 project_id 与 revision。
- 后续写入必须带 project_id、expected_revision、request_id。`revise_research_project` 的 change 为完整的 name、question、members，或单个 factor 对象包在 change.factor，含 name、definition、symbols 和可选 requirements、invalidation。续写因子须带 id。
- `link_project_evidence` 的 target 含 kind、id。kind 支持 run、experiment、draft（加 revision）、snapshot 和 material。role 为 baseline、candidate、control、counterexample 或 reference。引用不修改原运行。
- 先看项目的 `assets` 数组。`section=assets` 只取清单与范围。用 `get_draft` 按固定 revision 读源码，用 `get_snapshot` 核对行情与摘要。`link_project_evidence` 关联草稿、快照或实验会把可辨认的固定版本加入清单。用户明确移出时 `revise_research_project.change.remove_asset` 传 kind、id 与草稿的 revision。保留原件、引用和历史修订。
- `append_project_note` 传 verdict、body、limitations、next_step 和 evidence 记录 ID 数组。verdict 可选 hypothesis、insufficient、inconclusive、supported、rejected，后两种需有运行或检验证据。previous_id 追记旧版。引用和笔记可同时指定 factor 的 id 与 revision。
- 同号同参重发按原回执核对。遇 request_conflict、revision_conflict、archived 或 forbidden 停止该次写入，查询权限和现有版本。只打开原报告时按原 run_id 查询或通过获准的 open_run 展示。

### 事件研究

先核对项目、标的和因子定义。按 `get_research_project` 的 `section=materials` 及 `material_status=reference|input` 查材料。内置声明批次为 `fomc-2021-2025` 或 `fomc-2021-2026`，也可由用户在工作台导入完整的单来源结构化事件包。新闻引用和普通笔记不能直接用作历史信号。MCP 不接收文件路径、网址或原始批次。

1. 用已有行情快照 ID，或通过历史库冻结美股常规日线。整份快照需连续，当前交易日历覆盖 2020-11-25 至 2026-12-31。按明确的接入环境选择 `mainland` 或 `global`。已导入批次沿用其区域。两个选项均读取本机材料。
2. `prepare_event_sample` 和 `run_event_study` 每次写入都带 project_id、expected_revision 和独立 request_id。第一次再传 snapshot_id、batch_id、factor（id 和 revision）、region、width（1–10 个收盘）、visibility。内置包用 `published` 模拟。仅在每版同时有 received_at 和 ready_at 时可用 `received` 回放，按三者最晚时刻。以返回的 revision 更新下一次写入的 expected_revision。
3. `run_event_study` 再传 event_snapshot_id 与日期 score_from、score_to（不含结束日）。按同一窗口分别检验开发和留出。读取 result、delayed、skipped。用 `get_project_event` 传 project_id、entry_id、series、offset、limit。样本 ID 查 records 或 bars，检验记录 ID 查 rows、delay 或 skipped。统计描述配对差值与局限，禁止把绝对变动当作方向收益。
4. 取冻结样本返回的 project_id、event_snapshot_id 和 event_hash 三项作为 `create_experiment.event_sample`。每组 parameter_sets 均提供 name、inputs 和 entry_gate（off、inside 或 outside），其余参数见实验章节。单次 `run_backtest` 或 `run_draft_backtest` 把三项加 mode 作为 event_input。只支持收盘判定、下一开盘成交的单次市价 entry。拒绝反手时允许平掉旧仓。观察与独立引擎复验暂不可用。
5. 在项目关联 experiment，逐项 `advance_experiment`。检查 `get_run_inputs` 的 event_input、event_signals 和 `get_report` 的逐笔交易。按原 ID 复跑用 `rerun_backtest`，禁止用普通草稿替代丢失的事件输入。证据数组填本项目检验与引用的 entry_id。仅问原因时只读现有记录和运行，勿自动新增任何档案。

### 窗口与视图（契约 4）

- 「另开一窗」用 `open_workbench_window`，「左右对比」在本页改 `layout`，「右下图铺满」按 `position` 找 `slot` 再 `focus`，「放大 RSI」找该图独立 `pane_id`，「最近 50 根」用 `range`，都不改变周期。多处同名时只问位置或参数。主图叠加没有独立窗格。系统全屏需要用户操作。
- 先读 `get_workbench_views`。写入带当前 `page_id`、`expected_view_revision` 和唯一 `request_id`。开窗传 `screen:"next"` 或指定 1–4，随后用原请求号查询。弹窗被拦请用户点击页面按钮，等待目标页接手。目标屏未就绪或未授权时停在这一步。核对屏号与前台状态，后续切图、加脚本和打开报告带新页的 `target`。切勿在老窗口兜底。
- 只放大原报告用 `set_workbench_view` 的 `report`，逐笔看 `trades`。用户说「缩回去」用最新 `restore_id` 还原一层，「恢复刚才所有临时视图」用 `scope:"session"`。说「回工作图」先收起全页，再对当前归档用 `return_to_chart`。不重跑。界面锁定或手动改动后重读，避免覆盖编辑。

`get_workbench_views({})` 返回当前授权页、可用操作、前台状态、实际图槽、窗格、面板及报告。三图和窄屏以实际位置为准。以下写入都带上述三个字段。超时先查询，原样重试复用请求号。切图、切脚本、展示和退出报告的可选 `target` 只含页 ID 和预期版本。

| 工具或 set_workbench_view 的 action.kind | 参数和限制 |
| --- | --- |
| open_workbench_window | 同屏复用，最多四屏。按 request_id 查询 window_request。ready、foreground、授权分别核实。只有用户预先同意时，本次会话由任务新开的窗口才可直接接手。已开窗口、复制页与刷新后的页面需要另行核实。 |
| layout / link | mode 为 single、columns、rows、grid。只联动代码传 symbol=true、period=false、range=false、crosshair=false。和手动修改一样保存。 |
| focus / pane | 两者带 slot。pane 还传 pane_id 与 state（focused、collapsed、expanded）。 |
| panel | panel 为 watchlist、indicators、pine 或 backtest。visible 控制显隐，显示时可指定 fraction（0.1–0.9）。仅 backtest 可设 position 为 left、right、bottom。以实际尺寸、互斥和 limited 为准。 |
| range / report | 前者传 slot 和 bars（1–30000）。后者可传 tab 为 performance、trades 或 details。 |
| restore_workbench_view | restore_id 与 scope（last 或 session）。临时还原不撤销脚本、行情、已保存的布局或联动设置。 |

### 口语回测和接续操作

客户端理解整句话，工作台只接受结构化参数。例如「三倍做多中国，用超级趋势做空，看看日 K」调用 `run_market_backtest`。

```json
{"symbol":"三倍做多中国","strategy":"超级趋势","direction":"short","period":"1D"}
```

- 名称中的「做多」属于证券。工具通过目录、自选和在线搜索核实代码，不凭相似度选首项。「美股阿里」可传 `symbol:"阿里"` 和 `market:"US"`。若仍有歧义，展示名称、市场与代码。策略用可运行的 strategy 类型。通称「超级趋势」选择工作台 Supertrend 回测，指定作者、原版或个人版本时先查库并使用精确 ID。
- 周期和长度分别为 `period` 和 `range`。最近三个月的 15 分钟线传 `period:"15m",range:"3M"`。可选长度为 1M、3M、6M、1Y、3Y，也可改传 `from` 和 `through`（均为 YYYY-MM-DD，含终日）。缺省读在线回测设置，全部可用数据按在线表单取近一年。默认时段为常规，指定美股盘中全时段用 `trade_sessions:"all"`。显式 `provider` 可选 longbridge、tencent、yahoo。禁止悄悄更换行情源、复权或改用模拟行情。
- 「把 ATR 改成 14」可以传 `parameters:{"ATR 周期":14}`。新规则由客户端写完整 Pine，使用 `name` 与 `source` 替代 `strategy`。继续修改用 `draft_id` 和 `revision`。该工具的参数按字段覆盖原草稿，可传唯一输入标题或 ID。指定方向绑定标准方向输入。无方向开关的库策略会返回 `needs_strategy`，由客户端根据原脚本另写候选。提交的自编源码或草稿须自行实现方向，平台核验实际成交，方向不符会保留诊断运行并停止展示。
- 「刚才那份换周线」传 `base_run_id` 和 `period:"1W"`，由平台派生草稿，沿用标的、原始源码、参数、费用和原请求日期。用 `get_run_inputs` 复核。换周期重新准备行情，同样本只调参数可用已有快照。仅问上次结果直接读取报告。只要数字可传 `open_report:false`。
- 先看 `status`，再读请求值、实际覆盖、交易统计、费用和警告。不要把请求区间当成实际日期。封存结果后展示失败用 `open_run`。错误的 `stage` 及已产生的 ID 可用于恢复。旧服务缺少工具时，使用下方独立接口或说明如何恢复授权。

### 接着上一轮说「我要美股」

1. 识别用户在纠正哪个对象。如果前一轮正等待选择阿里巴巴的市场，直接用 `query:"阿里巴巴", market:"US"` 消歧并继续。若上一轮已经切到港股，读取工作图或原运行的实际代码。只有无法确定是哪个图槽或公司时才追问。
2. 工作图场景先调用 `resolve_market_symbol({"query":"9988.HK","market":"US"})`。唯一对应 BABA.US 时，保持原槽和周期。例如 `set_chart_market({"slot":0,"expected_symbol":"9988.HK","symbol":"BABA.US","period":"1D"})`。用 `get_chart_workspace` 检查目标图表的 symbol、period、data_ready 和联动图槽。提交成功与 K 线已显示分别汇报。用户手动换图导致 chart_changed 时先复核，不能删去校验重试。
3. 归档回测场景使用 `run_market_backtest({"base_run_id":"<实际运行 ID>","market":"US"})`，无需用户重述条件。检查新的 symbol、snapshot_id、run_id 和策略参数。缺少可验证的整日日期时必须明确区间。跨市场只保留兼容时段。仅需看原报告时不重跑。
4. 无已知发行人对应关系时可用公司名再查，避免猜测不同交易单位、币种或同名公司。用户清楚指出市场后不再询问已经确定的条件。更正只作用于所指任务，不写入永久市场偏好。

### 无缓存试跑

在用户接受演示行情时，按顺序调用以下工具。

1. `freeze_snapshot({"source":"demo","period":"1h"})`，记录返回的 `snapshot_id`。
2. 把下面的 Pine 源码和该 `snapshot_id` 传给 `run_backtest`。

```pine
//@version=6
strategy("EMA 5/13 demo", initial_capital=10000)
fast = ta.ema(close, 5)
slow = ta.ema(close, 13)
enter = ta.crossover(fast, slow)
exit = ta.crossunder(fast, slow)
if enter
    strategy.entry("L", strategy.long, qty=1)
if exit
    strategy.close("L")
plot(fast, "Fast")
plot(slow, "Slow")
```

3. 把返回的 `run_id` 传给 `get_report` 查看摘要和逐笔成交。用 `create_report_page` 生成离线 HTML，或在已授权的界面通过 `open_run` 打开。汇报时标明合成数据。

### 已有行情与相同样本复跑

- 普通长桥行情先用 `inspect_market_coverage` 检查，例如 `{"symbol":"AAPL.US","period":"5m","from":"2025-03-03","to":"2025-03-08","trade_sessions":"intraday"}`。需要已确认缓存时将同样参数交给 `freeze_snapshot`。核对实际覆盖、缺口和警告。长桥盘中样本查看 `intraday_coverage`，日历已验证和整日缺失为零仍可能有盘中疑似缺口。研究范围不足时按实际覆盖报告，或由用户在工作台补数后重查。
- 本机 CSV 用 `list_history_datasets({"source":"csv","query":"700.HK"})`，长桥前复权用 `{"source":"longbridge","price_basis":"forward","query":"700.HK"}`，已保存的腾讯或 Yahoo Finance 日线分别用 `"tencent"` 或 `"yahoo"`。比对标的、周期、时段、价格口径、文件声明来源和批次，复制所选条目的完整 `ref` 给 `freeze_history_dataset`，可同时传 `from`、`to`。同一个标的的多来源数据分别冻结。
- 用 `list_snapshots` 找摘要，再以 `get_snapshot` 传 `include_candles:true` 分页核查。单次复跑 `rerun_backtest` 接受 run_id，返回当前引擎生成的新运行。恢复未完成实验先读取 `get_experiment` 再逐项推进。批量重做请按原固定输入新建计划，保留原档案。

### Pine 编写、优化与成本测试

1. 用 `inspect_pine_strategy` 提交 `source`，读取 Pine 输入 ID、类型、默认值和声明的交易配置。随后在冻结样本运行，核对实际语义。
2. 从零创建用 `create_draft`。从旧回测分支用 `fork_draft({"base_run_id":"<运行 ID>"})`。派生草稿默认继承实际交易配置和计分范围。需要永久保存实验版本时用 `update_draft`，使用刚读到的 `expected_revision`。省略 `parameters` 会保留原覆写，提交参数对象时会替换整组，提交 `{}` 会清空覆写。
3. 对相同草稿修订重复调用 `run_draft_backtest`，保持同一个 `snapshot_id`，按次传入实际输入 ID，例如 `"parameters":{"in_0":8}`，以及费用等交易覆写，例如 `"trade_properties":{"commission_type":"percent","commission_value":0.1}`。先读取实际入参 ID 再提交。省略参数时使用已保存的草稿覆写，显式提交时使用新一组。交易属性可按字段覆盖继承值。用 `get_run_inputs` 核对 `execution_override_changes` 和实际生效值。带基线的草稿可省略 `snapshot_id` 以使用基线快照。
4. 用 `get_run_inputs` 核对生效值。用 `compare_runs` 对照同样本的基线和候选，先查看 `scope`。按时间划分训练和样本外，前段选参后冻结候选，在后段按同一套规则评估。不同快照的结果分别汇报。

需要在预热后计分时，Pine 策略、草稿和 Python 模板都可提交如下结构。快照必须含有计分前 48 根确认 K 线。预热阶段计算指标，模拟订单从计分阶段起才可提交，基准和净值也从计分阶段开始。训练范围用于记录已完成的选参步骤。

```json
{
  "evaluation": {
    "training_from": "2025-01-01",
    "training_to": "2025-03-03",
    "score_from": "2025-03-03",
    "score_to": "2025-04-01",
    "warmup_bars": 48
  }
}
```

`score_from` 含、`score_to` 不含。省略计分终点时计到快照末根。提交训练起止日期时，两者都要填写且训练终点不得晚于计分起点。档案中的 `evaluation.scoring`、`evaluation.warmup` 返回实际 Unix 秒时间标签及根数。相同快照但计分范围不同的运行分别展示结果。

### 保存、恢复和比较实验

已有草稿修订时，用其真实参数 ID 配置实验。下例用继承设置和一档成本比较两组参数。没有基线快照时须加 `snapshot_id`。

```json
{
  "request_id": "ma-cost-2026-12-11",
  "name": "均线参数及费用敏感性",
  "draft_id": "<草稿 ID>",
  "revision": 2,
  "parameter_sets": [
    {"name": "基线", "inputs": {}},
    {"name": "快线 8", "inputs": {"in_0": 8}}
  ],
  "cost_cases": [
    {"name": "基线"},
    {"name": "高成本", "trade_properties": {"commission_type": "percent", "commission_value": 0.2, "slippage": 2}}
  ]
}
```

1. 提交 `create_experiment`。相同 `request_id` 与计划返回同一实验。每个组合固定草稿修订、快照和计分窗口，最多 24 项。参数组按键覆盖草稿值，成本场景可覆盖佣金类型、佣金值、滑点和 `tick_size`。
2. 记下 `experiment_id`，按计划调用 `advance_experiment`。每次最多一项。重新连接时用 `get_experiment` 看状态。运行中可刷新，过期中断项下一次推进时优先恢复。成功项通过其 `run_id` 取原报告。
3. 用 `set_experiment_stopped` 停止或恢复领取新任务。已启动的回测仍可结束。失败项用 `retry_experiment_failures` 重新排队。如果计划需要修改，创建使用新 `request_id` 的实验。
4. 在 App **回测 → 参数与成本实验** 打开已有实验。在已归档的 Pine 报告选择 **从此报告建立实验**，可继承原样本和设置。通过 **用原快照继续研究** 单独派生候选，或用 **对照回测** 选两次归档。

### 回测审计与独立引擎

用 `list_runs` 找运行，再以同一 `run_id` 调用 `get_report`、`get_run_inputs` 和 `get_run_equity`。通过 `snapshot_id` 查 `get_snapshot`，把 OHLCV、K 线标签、成交时点及净值对齐。若原策略输出了数值指标或布尔信号，先用 `get_run_plots` 查 `plot_key`，再用同一工具分页核对该序列。旧 Pine 档案返回 `pine_source: null` 时从原持有人取得源码，或继续核对已归档的可见输入。

先用 `get_verification` 查既有复验，返回 `{"verification":null}` 表示无已归档复验。需要新结果时用 `run_verification` 在同一输入上运行 OpenPineScript。按 `status`、`reason_code`、`coverage`、`comparisons` 和首处分歧判断。已支持匹配的交易配置覆写和无需预热的计分窗口。有预热时，返回 `warmup_order_gate_unavailable`。ML4T Backtest 适合独立执行工作台的 SMA／EMA 模板，同快照下仍需核对种子、预热、仓位、成交、费用和币种。

用 `get_run_performance` 读取与 App 和离线报告同口径的策略收益、买入持有、相对基准收益、按收盘净值计算的最大回撤与模拟手续费。填写 `period` 可分页读取日、周、月、季或年绩效，`period_sizes` 列出当前样本可用的周期。

### 从自选和筛选进入研究

在当前 App 界面开启本机控制后，先用 `list_watchlist_scopes` 查自选或颜色范围，再用 `read_watchlist` 读指定 `scope_id`。未指定时读取当前范围。使用 `read_screener_result({"kind":"stock"})` 或 `{"kind":"pine"}` 查最近一次已完成的结果。读取 `completed_at`、范围、`view_status` 和分页数据。界面可能正在运行新筛选，`result` 始终表示最后一次完成的扫描。股票选股如果由供应方分页，返回的数据以该次载入页为限。

交接前先用 `get_observation_eligibility` 查归档的观察资格，再用 `list_observations` 查已授权界面中的规则与监控状态。资格返回有效参数、固定修订及市场范围。受阻时按 `reason` 处理，例如 `temporary_parameters` 表示应先保存实际参数并复跑。启用规则在 App 完成。

### 选图和脚本库

- 用户要求换图时先调用 `get_chart_workspace({})`。主图为 `0`，其他图使用实际返回的编号。只改变一张副图时先确认对应标的、周期和时段联动设置。调用 `set_chart_market({"slot":1,"symbol":"AAPL.US","period":"5m","trade_sessions":"intraday"})` 后核对返回的受影响图槽。状态 `submitted` 表示选择已经提交，行情随后的加载状态在工作台查看。
- 用 `list_pine_scripts` 查找库脚本，`get_pine_script` 读取源码、来源和兼容提示。自己的独立指标候选用 `save_pine_indicator` 保存。Pine 策略候选用研究草稿流程保存。
- 从用户提供的公开 TradingView 发布链接导入时调用 `import_tradingview_script`，读取 `source_access`、署名、许可、`compatibility_issue` 和返回的 ID。受保护且拿不到源码时会保存可追溯的链接。按用户要求使用 `set_chart_script` 展示，`show` 用库的 `script_id`，`hide` 用目标图上的 `instance_id` 作为 `script_id`。准备替换时，可在 `show` 请求里指定同图已有的 `hide_instance_id`，新实例应用成功后才请求隐藏旧实例。用返回的 `persisted` 核对是否保存到工作区。
- 检视已归档报告时用 `open_run` 打开 `run_id`。遇到回放、历史视图、对话框等切图限制时，由用户返回允许操作的工作图。

## 工具与参数

| 工具 | 必填参数与结果 |
| --- | --- |
| `get_workbench_capabilities` | 无。返回当前程序和文档位置、数据工作区、研究工具、工作台控制状态、行情来源和分组。 |
| `inspect_market_coverage` | `symbol`、`period`。可选日期、时段。返回真实缓存区间、日历核验范围、缺口和截断状态。 |
| `freeze_snapshot` | `period`。默认 `source:"cache"` 时也需要 `symbol`。显式 `source:"demo"` 支持 `5m`、`1h`。可选日期，缓存样本可选时段。 |
| `list_history_datasets` | `source`。可选搜索词 `query` 与分页，长桥可选 `price_basis:"unadjusted"` 或 `"forward"`。返回 `datasets[].ref` 和来源口径。 |
| `freeze_history_dataset` | 完整 `ref`，可选日期。返回新快照的 ID、覆盖和指纹。 |
| `list_snapshots` | 可选分页。返回最近创建的快照摘要。 |
| `get_snapshot` | `snapshot_id`。设 `include_candles:true` 后，`candles.items` 返回按时间排序的冻结 K 线页。 |
| `inspect_pine_strategy` | `source`。返回静态识别出的 `inputs`、`tradeProperties` 和可读取的撮合声明。 |
| `create_draft`、`fork_draft` | 从 `name` 和 `source` 新建，或从 `base_run_id` 派生。新建可带参数和 `execution`。派生可命名，并沿用冻结快照和实际执行设置。 |
| `update_draft` | `draft_id`、`expected_revision`，以及需更新的 `name`、`source`、`parameters`。追加新修订。 |
| `get_draft`、`list_drafts`、`list_draft_revisions` | 读取指定草稿及可选修订，或分页列出草稿和指定草稿的修订。 |
| `run_backtest` | `snapshot_id`、`source`。可带 `name`、`parameters`、`trade_properties`、`tick_size` 和 `evaluation`。 |
| `run_draft_backtest` | `draft_id`、`revision`，无基线时还需要 `snapshot_id`。可带 `parameters`、`trade_properties`、`tick_size` 和 `evaluation`。 |
| `run_python_backtest` | `snapshot_id`、`template`、`fast`、`slow`、`quantity`、`initial_capital`、`commission_percent`。可选 `name` 和 `evaluation`。 |
| `rerun_backtest` | `run_id`。归档配置复跑，返回新 ID。 |
| `create_experiment`、`list_experiments`、`get_experiment` | 保存计划、分页查实验，或按 `experiment_id` 读计划和项目状态。 |
| `advance_experiment`、`retry_experiment_failures`、`set_experiment_stopped` | 按 `experiment_id` 推进一项、重新排队失败项或设置 `stopped`。 |
| `list_runs`、`get_report` | 历史可按 `symbol`、`query`、`created_from`、`created_to`、`experiment_id` 联合筛选。按 `run_id` 查看摘要、计分范围、绩效和分页成交。 |
| `get_run_performance` | `run_id`，可选 `period` 与分页。返回计分窗口、结构化绩效和分期结果。 |
| `get_run_inputs` | `run_id`。返回 `pine_source`、提交的 `parameters`、归档的 `pine_inputs`、本次交易属性覆写和生效的 `settings`。Python 模板使用 `parameters`。 |
| `get_run_equity` | `run_id`。返回 `equity.items` 分页，以及快照 ID、时间口径和币种。 |
| `get_run_plots` | `run_id` 和可选 `plot_key`。默认分页列出归档数值或布尔输出。指定原键时分页返回 `points.items` 中的 Unix 秒和值，缺值为 `null`。 |
| `compare_runs`、`create_comparison_page` | `baseline_run_id`、`candidate_run_id`。同样本且同币种时可对照差值，候选减基线。生成 HTML 时可选 `locale`。 |
| `create_report_page` | `run_id` 和可选 `locale`。返回本机 HTML 路径。 |
| `get_research_engines`、`run_verification`、`get_verification` | 引擎查询无参数。复验提交原 `run_id`，查询返回最近一次已归档结果。 |
| `get_observation_eligibility` | `run_id`。返回观察的资格、市场范围和生效输入，或受阻原因。 |
| `list_watchlist_scopes`、`read_watchlist` | 分页查询授权 App 的自选范围及标的。读取标的时可选 `scope_id`。 |
| `read_screener_result`、`list_observations` | 分页查询授权 App 的筛选结果或观察状态，筛选需要 `kind:"stock"` 或 `"pine"`。 |
| `resolve_market_symbol` | `query` 证券代码、名称或别名，可指定 `market` 为 US、HK、CN 或 SG。未唯一命中返回候选。 |
| `prepare_market_sample` | `symbol` 完整代码，可带周期、区间、时段与在线来源。通过授权窗口按需准备并冻结行情。 |
| `run_market_backtest` | `symbol` 名称或代码，库策略、新 Pine、指定草稿或 `base_run_id` 四选一。继承旧运行时可省略 symbol。默认打开冻结图和报告。 |
| `return_to_chart` | `run_id` 必须与当前归档一致。返回原工作图。 |
| `get_chart_workspace`、`set_chart_market` | 读取当前模式及图槽，或提交 `slot`、`symbol`、`period` 与可选 `trade_sessions`、`expected_symbol`。 |
| `list_pine_scripts`、`get_pine_script` | 按可选 `query`、`kind` 分页查询，或按 `script_id` 读取库条目。 |
| `save_pine_indicator`、`import_tradingview_script` | 新候选提交 `name` 与 `source`，公开发布导入提交 `url`。 |
| `set_chart_script`、`open_run` | 用 `slot`、`action`、`script_id` 切换实例，或用 `run_id` 打开回测报告。 |

- 日期输入用 `YYYY-MM-DD` 或 UTC ISO 时间，`from` 含、`to` 不含。K 线和净值返回的 `time` 使用 Unix 秒，日线及以上以交易日标签比较，交易日历按交易所本地日期核对。查看 `time_basis` 区分标签、开盘和收盘时间。CSV 价格口径按原导入信息保留。前复权结果可能包含回测时点之后才发生的公司行动，结合工具警告解读。
- 快照包含 2 至 30,000 根可用输入 K 线。长桥 `trade_sessions` 默认 `intraday`，美股盘中周期支持 `all`。自定义长桥分钟周期从缓存可用的原始周期合成。
- 分页 `limit` 为 1–100，`offset` 从 0 开始。读取下一页时增加已返回条数，空页或达到 `total` 时结束。脚本列表也返回 `next_offset`。历史列表随新档案增加而变化，多次实验用明确的归档 ID。
- 草稿 `execution` 可包含 `trade_properties`、`tick_size`、`evaluation`。更新草稿时省略该对象会保留旧修订设置，显式提交时整组替换，`{}` 清空配置。本次草稿运行省略字段时沿用修订，`trade_properties:{ }` 清空本次交易属性覆写，`tick_size:null` 恢复样本或引擎口径，`evaluation:null` 计入完整快照。运行的 `execution_override_changes` 中空值表示当次没有使用该草稿覆写。
- `intraday_coverage` 分开列出盘中疑似缺口和请求边界覆盖不足。样本截断或无已知交易时段会返回不可核实，日历部分未知或美股扩展时段边界未证实时返回部分可核实。无成交时也可能没有 K 线。
- Pine `trade_properties` 支持资金 `initial_capital`、默认数量类型 `default_qty_type`（`fixed`、`cash`、`percent_of_equity`）、默认数量 `default_qty_value`、佣金类型 `commission_type`（`percent`、`cash_per_order`、`cash_per_contract`）、佣金值 `commission_value` 和按 tick 计的非负整数 `slippage`。百分数佣金填 `0.1` 表示 0.1%。脚本显式下单数量仍按脚本执行。正数 `tick_size` 可为当次运行显式指定最小跳动价位，CSV 有该元数据时可沿用。撮合时点等其他设置由策略声明决定。
- Python 模板为 `sma-cross` 或 `ema-cross`，要求整数 `2 ≤ fast < slow ≤ 500`、整数数量 1 至 100,000、正数初始资金最多 100 亿及 0–10% 佣金。模板采用收盘判断、下一根开盘成交、固定数量和零滑点。
- HTML 支持 `locale:"zh-CN"`（默认）或 `"en"`。路径在工作台这一侧的本机文件系统上，向用户发送本机链接时使用工具返回的原路径。

## 故障排查

| 表现 | 恢复方式 |
| --- | --- |
| 客户端里没有工具或 Skill | 在新会话检查注册与安装打印的路径。已连接而工具表中缺少本手册的入口时，核对工作台版本和当前连接引用的可执行程序。 |
| 真实行情列表为空或覆盖不足 | 核对 MCP 与工作台是否用同一数据目录，检查来源、口径和过滤条件。在工作台保存行情后重新查询。合成链路只在用户接受时使用。 |
| `desktop_unavailable`、`workspace_locked`、`workspace_busy` | 在当前视图开启控制并关闭设置，再回到工作图。确认目标图槽、联动和当前研究状态。无界面研究继续可用。 |
| 桌面调用超时、返回未持久化或工作区不符 | 先读工作图区或按 ID 查档案确认结果，再决定是否重试。冻结、创建草稿和运行会新增档案，重复提交前可查最新列表。 |
| 草稿修订冲突 | 用 `get_draft` 读取最新版本，按用户意图合并后提交新的 `expected_revision`。已经固定的修订可以继续从原快照运行。 |
| `research_error` 或参数校验失败 | 根据附带消息检查 ID、日期、实际 Pine 输入、数据根数或样本兼容性。限制资源时缩小区间或简化 Pine。 |
| 引擎不可用或独立复验不支持 | 用 `get_research_engines` 查看原因。可继续读原报告、做同引擎复跑或用已提供证据核对明确的指标。 |

## 断线、停止和继续

有 `market_tasks` 工具组时，单次 `run_market_backtest` 带唯一 `request_id`。用户希望先做其他事时加 `background:true`。后台执行依托该 MCP 进程，进程退出后任务可能中断，租约到期后可查。不要承诺关机后仍在计算。

- 「刚才跑到哪了」只调用 `get_market_backtest_task`。不知道请求号先 `list_market_backtest_tasks`，多项匹配只问一次。已保存的 ID、阶段、错误、实际日期和 result 比对话记忆可靠。
- 「停一下」用 `stop_market_backtest_task`，stopping 表示当前步骤还在收尾。保留已完成产物。只有「接着跑」才用 `resume_market_backtest_task`。授权页变化时请用户在新页授权并核实 target 后再继续。needs_review 需要检查证据，不能直接覆盖。
- 重试相同任务沿用原请求号和输入，条件变化用新号。完成后读取 result，核对方向、成交、数据覆盖和成本。展示失败只用 `open_run` 打开已有 run_id。旧版不支持任务查询时先查运行、草稿与快照。批量实验使用独立的 experiment_id。

## 自选、筛选和提醒

`get_workbench_capabilities` 的 `desktop.actions` 分别列出 watchlist、screener、alerts。用户在工作台 **设置 → Agent 接入** 分别勾选。切换页面后重新确认。只有查询授权时照常读已有结果。预览、启动扫描和准备提醒使用新的 request_id，target 用刚读到的 page_id 和 expected_view_revision。

| 用户的话 | 调用和核对 |
| --- | --- |
| 「把它加到科技组」 | `list_watchlist_scopes` 查列表和 sections，重名时问列表。给 `preview_watchlist_change` 传 scope_id、可选 section_id、operation 和完整代码数组 symbols。核对 added、removed、existing、skipped 和受影响提醒。用原 request_id 和 preview_id 调 `apply_watchlist_change`，已存在不移动。移除、批量等待用户在页面确认，再用同一对 ID 查回执。拒绝或过期重新读成员，不能清空。 |
| 「刚才筛了什么」→「照刚才的再筛」 | 先 `read_screener_result`，只读最后完成时间与条件。重跑前重新读 `get_workbench_views`，调用 `start_screener` 时传新 request_id、target 和 scan。scan 传 kind 和 previous_id。按 scan_id 调 `get_screener_scan`，用 limit、offset 分页。用户停止才调 `cancel_screener`。区分未完成、失败和无匹配。 |
| 「在科技自选筛美股」 | 股票扫描传 kind=stock、scope_id、market 与 filters。市场选 US、HK、CN。只有明确全市场才用 scope_id=market。每条筛选用 key 加 min/max 或 signal。prevclose 为价格，prevchg 为百分数，marketcap 为亿，balance 为万。 |
| 「拿 RSI 看这一组」 | Pine 扫描传 kind=pine、scope_id、script_id、period 和可选 refresh。最新最多 500 根已确认常规时段 K 线。给出数值与实际时间，按用户阈值选择，逐只区分 ok、warmup、noData 和 error。缓存警告要说明。 |
| 「突破就提醒我」 | 先确定对象、阈值、方向和频率，只问缺项。`prepare_alert` 传 frequency（once 或 repeating）和 alert。condition 可取 crossesAbove、crossesBelow、above、below。price 的 threshold 是原价并带 symbol，watchlist 是百分数并带 scope_id 和可选 section_id，script 用主图 instance_id 和 alert_plots 中的 plot，按已收盘值判断。通知沿用本机设置。 |
| 「刚才那个提醒设好了吗」 | `get_alert_request` 传原 request_id。pending_confirmation 仅表示页面待确认。取消、过期、撤权不新建规则，existing 复用原规则。核实 rule_id 和 enabled，不能替用户点确认、开启盘中监控、前向观察或交易。 |

保留本次已完成的结果窗口即可继续自选修改或提醒候选。其他弹窗和手工编辑仍会阻止写入。确认界面保留两分钟。预览、扫描回执在当前页面存放，重开后通过成员、最后可查结果和已有规则复核，不重放写入。
