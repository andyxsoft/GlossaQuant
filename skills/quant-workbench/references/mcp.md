# Codex 与量化工作台 MCP 使用手册

[安装与更新](#安装与更新) · [任务示例](#任务示例) · [工具与参数](#工具与参数) · [故障排查](#故障排查)

## 安装与更新

1. 在同一台电脑安装量化工作台，并进入 **设置 → Agent 接入**。选择 Codex，将生成的 Skill 安装命令复制到终端。Windows 使用 PowerShell。首次安装会把四个 Skill 放到 `~/.agents/skills/`。Qoder 使用 `~/.qoder/skills/`。输出会列出安装、已是当前版本或冲突的文件。
2. 按输出执行 MCP 注册命令。已有同名连接时，用 `codex mcp get quant_workbench` 查看其命令与参数。App 更新且路径未变时可沿用连接。路径变更时，在 Codex 的 MCP 设置中更新该条连接，或移除旧注册后执行新命令。项目内开发会话也可使用项目配置所指向的构建产物。
3. 新开 Codex 会话，调用 `get_workbench_capabilities`。读取 `installation.executable`、`installation.docs_directory` 和 `workspace_directory` 确认程序、文档和数据。对照 App 设置中的 `mcp_version`、`contract_version` 与 `skill_bundle_version`。随包 Skill 版本表示工作台所带资料的版本。独立引擎用 `get_research_engines` 检查。
4. 如需手动配置，使用 STDIO。命令是已安装程序的绝对路径，参数首项为 `--research-mcp`。应保留安装器给出的 `--data-dir` 和绝对工作区路径。示例中的路径按实际输出替换。

```toml
[mcp_servers.quant_workbench]
command = "/Applications/GlossaQuant.app/Contents/MacOS/trading-workbench"
args = ["--research-mcp", "--data-dir", "/Users/example/workspaces/quant"]
```

安装器会检查每个 Skill 的整组随包文件，已有文件内容相同时可补齐缺失参考。遇到内容冲突，先检查打印的路径，把需要保留的原目录副本移到 Skills 扫描目录之外，再重新安装并按需合并本地修改。退出状态 `2` 代表存在冲突，其他可安装的 Skill 仍会处理。

MCP 研究服务可在工作台界面关闭时使用已有数据。图表、脚本库和工作台内展示报告需要用户在当前 App 或本机浏览器工作台设置里开启本机控制，关闭设置后返回工作图。图表操作使用所连接工作区的数据。两个工作区的同名标的可以有不同缓存和档案。证券账户、授权和行情同步由工作台界面处理，策略交易只作历史模拟，启用前向观察由用户在工作台确认。

## 任务示例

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
- 同一批量实验优先复用已存在的 `snapshot_id`。用 `get_snapshot` 查实际来源、覆盖与指纹。只知道大致是哪次冻结时用 `list_snapshots`，可用 `include_candles:true` 分页核对原始 K 线。若要复跑整个旧实验，用 `rerun_backtest`，返回一个新 `run_id`，使用归档设置和本机当前引擎版本。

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
| `get_chart_workspace`、`set_chart_market` | 读取当前模式及图槽，或提交 `slot`、`symbol`、`period` 与可选 `trade_sessions`。 |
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
| Codex 里没有工具或 Skill | 在新会话检查注册与安装打印的路径。已连接而工具表中缺少本手册的入口时，核对工作台版本和当前连接引用的可执行程序。 |
| 真实行情列表为空或覆盖不足 | 核对 MCP 与工作台是否用同一数据目录，检查来源、口径和过滤条件。在工作台保存行情后重新查询。合成链路只在用户接受时使用。 |
| `desktop_unavailable`、`workspace_locked`、`workspace_busy` | 在当前视图开启控制并关闭设置，再回到工作图。确认目标图槽、联动和当前研究状态。无界面研究继续可用。 |
| 桌面调用超时、返回未持久化或工作区不符 | 先读工作图区或按 ID 查档案确认结果，再决定是否重试。冻结、创建草稿和运行会新增档案，重复提交前可查最新列表。 |
| 草稿修订冲突 | 用 `get_draft` 读取最新版本，按用户意图合并后提交新的 `expected_revision`。已经固定的修订可以继续从原快照运行。 |
| `research_error` 或参数校验失败 | 根据附带消息检查 ID、日期、实际 Pine 输入、数据根数或样本兼容性。限制资源时缩小区间或简化 Pine。 |
| 引擎不可用或独立复验不支持 | 用 `get_research_engines` 查看原因。可继续读原报告、做同引擎复跑或用已提供证据核对明确的指标。 |
