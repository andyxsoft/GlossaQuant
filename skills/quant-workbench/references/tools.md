# MCP 工具与参数速查

以当前连接的工具声明为准。只查所需方法或字段。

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
