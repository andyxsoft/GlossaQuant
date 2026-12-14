---
name: quant-backtest-run
description: 在量化工作台设计、运行和解读 Pine 或 Python 历史回测。适用于试跑已有策略、选择样本与成本、优化参数、评估样本外结果，以及查看收益、回撤和逐笔成交。逐笔对账和回测正确性检查使用 quant-backtest-audit。
metadata:
  version: "2026.12.14.3"
---

# 设计并运行回测

项目内实验先查 get_research_project，固定标的角色与因子修订。已有运行只需关联时用 link_project_evidence 引用实际 ID。关联失败只补关联，不重复创建实验。

事件实验需确认 event_research 可用，固定 prepare_event_sample 返回的 project_id、event_snapshot_id、event_hash 作为 create_experiment.event_sample。各参数组分别用 entry_gate 的 off、inside、outside。同一行情、预热与计分期比较费用。缺少覆盖时停止，不能把未知窗口设成关闭。复跑按原运行 ID。
事件运行禁止 fork_draft。复跑单份档案用 rerun_backtest，重做整组请在相同输入上新建计划。run_market_backtest 的事件入口只传 event_input、snapshot_id、draft_id、revision 和可选 evaluation、parameters、trade_properties、tick_size。方向必须从已检查的 Pine 输入选择。该入口按冻结行情计算，不会再取行情或自动开窗。

原调用被客户端审批拦截时，只查进度和已有运行，不改走其他写入工具。用户没有指定回测长度时，使用工作台的默认日期，不得改用全部缓存。仅在用户另行明确接受后才改研究方式。

从用户要检验的假设出发。用户只问方案时，交付可执行的实验配置。用户请求试跑时，优先发现并使用会话里实际暴露的 `quant_workbench` 工具。

用户请求普通回测且授权窗口可用时优先 `run_market_backtest`。证券俗名保留产品本身的方向，策略只做多、只做空、双向分别用 `long`、`short`、`both`。按用户给的 K 线周期填写 `period`，默认长度由平台计算，省略 `range`、`from`、`through`。用户给了起止日期时两端都含。用 `strategy` 指定库策略，或提交已写好的 `name` + `source`，用 `draft_id` + `revision` 运行指定草稿。若在原回测上纠正市场或更改周期，用 `base_run_id` 加变化字段，例如「我要美股」传原运行 ID 和 `market:"US"`。核对新证券和快照，不要复用原市场的价格。指标不能直接当作策略。未定义买卖规则时结合上下文澄清，不擅自发明。

先核对 `status`、`entries`（含期末未平仓）、`inputs`、`coverage`、`provider_notices` 和 `report_opened`。只在 completed 时按实际覆盖解释盈亏、回撤、基准、已平仓数、费用、期末持仓和警告。零成交不说明方向已被实测验证。已返回运行 ID 时重开报告，已返回草稿 ID 时复用该修订。不要盲目重交源码。

比较多版时先 `resolve_market_symbol` 和 `prepare_market_sample` 一次，再用同一快照运行各版本。只改参数或比较旧结果时优先复用原快照。涉及选参、训练或样本外计分才展开实验设计。

- 用 `create_experiment` 固定草稿修订、快照、计分范围、参数组与成本。重连先用 `get_experiment` 查已完成的组合，每次调用 `advance_experiment` 运行一项。保留 `request_id`、`experiment_id`、项目的 `run_id`、状态、样本数、实际输入及费用。
- 用 `get_run_performance` 读策略收益、基准、超额收益、回撤和手续费，可分页取日、周、月、季、年分期。用 `compare_runs` 核对共同样本与差异。交接观察前运行 `get_observation_eligibility`，记录资格、有效参数或受阻原因。

- 实际行情按来源和价格口径选样。长桥盘中样本用 `intraday_coverage` 核对疑似缺口和边界覆盖，另看日历是否已验证。未复权长桥缓存用 `inspect_market_coverage`，然后按同一区间 `freeze_snapshot`。本机已保存的前复权、腾讯、Yahoo Finance 或 CSV 用 `list_history_datasets`，用返回的完整 `ref` 调用 `freeze_history_dataset`。在线样本可由授权工作台补齐，已有 CSV 走保存批次。已有样本可用 `list_snapshots` 查找，再以 `get_snapshot` 核对并复用。日期为 UTC，`from` 含、`to` 不含，日线及以上按工作台交易日标签。用户接受演示行情时，`source:"demo"` 支持 `1h` 或 `5m`。
- 用 `inspect_pine_strategy` 从源码读取实际输入 ID、类型和默认值。单次运行用 `run_backtest`，需要保留策略版本时用 `create_draft` 和 `run_draft_backtest`。普通运行用 `fork_draft` 产生独立候选，默认沿用基线快照、交易配置和计分范围。新建草稿运行须提供 `snapshot_id`。比较候选时共用同一个快照。
- 持久修订用 `update_draft` 和刚读取的 `expected_revision`。参数提交时替换整组覆写，发生修订冲突先读最新版本。同一修订的短期参数试验可在 `run_draft_backtest` 传入 `parameters`，该组覆盖只写入本次运行。对资金、默认仓位、佣金和滑点的敏感性测试用 `trade_properties`。通过 `get_run_inputs` 核对真正生效的设置。记录实际 `draft_id`、修订、`snapshot_id` 和 `run_id`。
- 对照两份归档用 `compare_runs`，按 `baseline_run_id` 和 `candidate_run_id` 明确方向。报告差值前核对 `scope` 的样本、币种、引擎、资金、撮合、费用和参数。用户希望看图时，用 `create_comparison_page` 生成同一对运行的本机 HTML 链接。
- Python 模板使用 `run_python_backtest`。先用 `get_research_engines` 检查本机 ML4T Backtest 0.2.2，提交相同的 `snapshot_id`、`template`（`sma-cross` 或 `ema-cross`）、`fast`、`slow`、`quantity`、`initial_capital`、`commission_percent`。快慢线周期满足 `2 ≤ fast < slow ≤ 500`，下单数量为整数，手续费填百分数，`0.1` 表示 `0.1%`。模板只做多，收盘产生信号，下一根开盘按固定数量模拟成交，零滑点。EMA 以第一个完整的 SMA 为种子。
- 用 `rerun_backtest` 复跑已有 Pine 或 Python 运行，获得新的 `run_id`。使用 `list_runs` 或 `get_report` 查询报告。用户要求在界面展示且已开启工作台控制时，用 `open_run` 打开指定 ID。用户也可在「历史回测」按 ID 找到。需要离线报告时，用 `create_report_page` 提交同一 `run_id` 和可选 `locale`（`zh-CN` 或 `en`），把返回的本机 HTML 路径作为 Markdown 链接给用户。文件包含该次的冻结行情与模拟结果。查已有独立复验用 `get_verification`，发起或解释独立复验使用 `$quant-backtest-audit`。缺少连接时按 `quant-workbench` 的步骤接入，或用已提供的固定样本说明实际覆盖。

1. 固定策略源码或规则版本、实际参数、信号和模拟成交标的、观察周期及执行周期。记录市场时区、常规或延长时段、复权、数据来源、K 线时间定义和快照 ID。只有 CSV 时保存文件 SHA-256、覆盖起止、总根数、缺口和预热根数。预热与计分窗口分开，未确认的 K 线不用于判定。
2. 确认策略怎样入场、出场和分配仓位。写明初始资金、币种、手续费类型及单位、滑点及 tick、数量取整、模拟开盘或收盘规则。核对最终生效的 `strategy()` 和交易属性。遇到指数信号与可交易证券不一致时，记录两者并分别取数。
3. 第一轮保留一个未调参的基线，用同标的、同区间、同资金及成本口径比较买入持有，或注明报告缺基准。用户同时要求复核旧结果和优化时，先锁定并核对旧基线。优化时按时间先切训练和样本外，再在训练段选参，固定参数跑后段。用 `evaluation` 提交 `score_from`、可选 `score_to` 和 `warmup_bars`，用 `training_from`、`training_to` 记录选参范围。从结果确认实际计分边界和 `performance` 中生效的基准与超额收益。旧服务缺少独立计分窗口时，只汇报能够用一致口径核实的结果。检查成交数量和几组邻近参数、合理成本变化。样本或分钟覆盖不足就缩小结论并注明实际范围，保留空仓和零成交的有效结果。
4. 交付实验配置、`snapshot_id`、`run_id`、实际引擎与覆盖。结果按已输出字段报告收益、最大回撤、成本、成交数及期末持仓。需要时分页查看成交或在工作台定位。区分已运行结果、拟定配置和待核对字段。委托和成交限于本地模拟。

需要查撮合差异、未来函数或核对报表时，使用 `$quant-backtest-audit`。需要改写规则时，使用 `$pine-script-authoring`。保留历史运行和已启用的观察版本。

## 断线、停止和继续

有 `market_tasks` 工具组时，单次 `run_market_backtest` 带唯一 `request_id`。用户希望先做其他事时加 `background:true`。后台执行依托该 MCP 进程，进程退出后任务可能中断，租约到期后可查。不要承诺关机后仍在计算。

- 「刚才跑到哪了」只调用 `get_market_backtest_task`。不知道请求号先 `list_market_backtest_tasks`，多项匹配只问一次。已保存的 ID、阶段、错误、实际日期和 result 比对话记忆可靠。
- 「停一下」用 `stop_market_backtest_task`，stopping 表示当前步骤还在收尾。保留已完成产物。只有「接着跑」才用 `resume_market_backtest_task`。授权页变化时请用户在新页授权并核实 target 后再继续。needs_review 需要检查证据，不能直接覆盖。
- 重试相同任务沿用原请求号和输入，条件变化用新号。完成后读取 result，核对方向、成交、数据覆盖和成本。展示失败只用 `open_run` 打开已有 run_id。旧版不支持任务查询时先查运行、草稿与快照。批量实验使用独立的 experiment_id。
