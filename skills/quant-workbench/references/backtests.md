# 运行、追问和恢复回测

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

## 断线、停止和继续

有 `market_tasks` 工具组时，单次 `run_market_backtest` 带唯一 `request_id`。用户希望先做其他事时加 `background:true`。后台执行依托该 MCP 进程，进程退出后任务可能中断，租约到期后可查。不要承诺关机后仍在计算。

- 「刚才跑到哪了」只调用 `get_market_backtest_task`。不知道请求号先 `list_market_backtest_tasks`，多项匹配只问一次。已保存的 ID、阶段、错误、实际日期和 result 比对话记忆可靠。
- 「停一下」用 `stop_market_backtest_task`，stopping 表示当前步骤还在收尾。保留已完成产物。只有「接着跑」才用 `resume_market_backtest_task`。授权页变化时请用户在新页授权并核实 target 后再继续。needs_review 需要检查证据，不能直接覆盖。
- 重试相同任务沿用原请求号和输入，条件变化用新号。完成后读取 result，核对方向、成交、数据覆盖和成本。展示失败只用 `open_run` 打开已有 run_id。旧版不支持任务查询时先查运行、草稿与快照。批量实验使用独立的 experiment_id。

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

- 用户关心最大回撤时，分页 limit ≤ 100，根据 equity.total 与已读条数增加 offset。用同一个 run_id 的 get_run_performance、get_run_equity、get_report 对齐峰值、谷底、恢复日期与持仓。没有净值或成交证据时说明局限。没有样本表示未运行，零平仓没有可解释的胜率。不要把未平仓默认为盈利或亏损。
