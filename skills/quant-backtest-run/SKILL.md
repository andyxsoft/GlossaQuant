---
name: quant-backtest-run
description: 在量化工作台设计、运行和解读 Pine 或 Python 历史回测。适用于试跑已有策略、选择样本与成本、优化参数、评估样本外结果，以及查看收益、回撤和逐笔成交。逐笔对账和回测正确性检查使用 quant-backtest-audit。
---

# 设计并运行回测

从用户要检验的假设出发。用户只问方案时，交付可执行的实验配置。用户请求试跑时，优先发现并使用会话里实际暴露的 `quant_workbench` 工具。

- 实际行情先用 `inspect_market_coverage` 检查本机缓存，然后用同一标的、周期、交易时段和 UTC 区间调用 `freeze_snapshot`。`from` 含、`to` 不含，日线及更高周期使用工作台交易日标签。区分已核实开市日整日没有 K 线和交易日历未知，以冻结时保存的根数和实际区间为准。样本需要补齐时通过工作台同步。当前工具版本只有 `freeze_snapshot` 时，可从冻结结果核对它返回的覆盖和说明。用户明确接受演示行情时，`source: "demo"` 支持 `1h` 或 `5m`。
- 新策略用 `create_draft` 保存 Pine v5/v6 `strategy()` 源码和按 Pine 输入 ID 提交的参数，然后用 `run_draft_backtest` 提交返回的 `draft_id`、固定修订和明确的 `snapshot_id`。单次试跑也可用 `run_backtest` 直接提交源码和快照。先确认输入 ID 与实际设置的对应关系。比较候选时共用同一个快照。
- 要修改已运行的 Pine 策略时，可用 `fork_draft` 指定 `base_run_id` 创建候选。读取 `get_draft` 返回的版本后，用 `update_draft` 携带 `expected_revision` 保存修改。参数若提交则替换整组覆盖值。若修订冲突，先读取最新版本，再决定是否合并。用 `run_draft_backtest` 固定 `draft_id` 和 `revision`，默认沿用基线快照。交付时记录草稿修订、`snapshot_id` 和 `run_id`。
- 对照两份归档用 `compare_runs`，按 `baseline_run_id` 和 `candidate_run_id` 明确方向。报告差值前核对 `scope` 的样本、币种、引擎、资金、撮合、费用和参数。用户希望看图时，用 `create_comparison_page` 生成同一对运行的本机 HTML 链接。
- Python 模板使用 `run_python_backtest`。先用 `get_research_engines` 检查本机 ML4T Backtest 0.2.2，提交相同的 `snapshot_id`、`template`（`sma-cross` 或 `ema-cross`）、`fast`、`slow`、`quantity`、`initial_capital`、`commission_percent`。快慢线周期满足 `2 ≤ fast < slow ≤ 500`，下单数量为整数，手续费填百分数，`0.1` 表示 `0.1%`。模板只做多，收盘产生信号，下一根开盘按固定数量模拟成交，零滑点。EMA 以第一个完整的 SMA 为种子。
- 用 `rerun_backtest` 复跑已有 Pine 或 Python 运行，获得新的 `run_id`。使用 `list_runs` 或 `get_report` 查询报告。用户要求在界面展示且已开启工作台控制时，用 `open_run` 打开指定 ID。用户也可在「历史回测」按 ID 找到。需要离线报告时，用 `create_report_page` 提交同一 `run_id` 和可选 `locale`（`zh-CN` 或 `en`），把返回的本机 HTML 路径作为 Markdown 链接给用户。文件包含该次的冻结行情与模拟结果。查已有独立复验用 `get_verification`，发起或解释独立复验使用 `$quant-backtest-audit`。缺少连接时按 `quant-workbench` 的步骤接入，或用已提供的固定样本说明实际覆盖。

1. 固定策略源码或规则版本、实际参数、信号和模拟成交标的、观察周期及执行周期。记录市场时区、常规或延长时段、复权、数据来源、K 线时间定义和快照 ID。只有 CSV 时保存文件 SHA-256、覆盖起止、总根数、缺口和预热根数。预热与计分窗口分开，未确认的 K 线不用于判定。
2. 确认策略怎样入场、出场和分配仓位。写明初始资金、币种、手续费类型及单位、滑点及 tick、数量取整、模拟开盘或收盘规则。核对最终生效的 `strategy()` 和交易属性。遇到指数信号与可交易证券不一致时，记录两者并分别取数。
3. 第一轮保留一个未调参的基线，用同标的、同区间、同资金及成本口径比较买入持有，或注明报告缺基准。用户同时要求复核旧结果和优化时，先锁定并核对旧基线。优化时按时间先切训练和样本外，再在训练段选参，固定参数跑后段。检查成交数量和几组邻近参数、合理成本变化。样本或分钟覆盖不足就缩小结论并注明实际范围，保留空仓和零成交的有效结果。
4. 交付实验配置、`snapshot_id`、`run_id`、实际引擎与覆盖。结果按已输出字段报告收益、最大回撤、成本、成交数及期末持仓。需要时分页查看成交或在工作台定位。区分已运行结果、拟定配置和待核对字段。委托和成交限于本地模拟。

需要查撮合差异、未来函数或核对报表时，使用 `$quant-backtest-audit`。需要改写规则时，使用 `$pine-script-authoring`。保留历史运行和已启用的观察版本。
