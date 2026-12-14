---
name: quant-backtest-audit
description: 审计回测正确性与首处分歧。适用于逐笔对账、检查未来函数、验证信号与成交时间，以及对照 TradingView、PineTS、OpenPineScript、ML4T 的信号、成交、费用和净值。
metadata:
  version: "2026.12.14.3"
---

# 验证回测正确性

复查项目笔记先核对 get_research_project 的历史修订及每条证据，实际执行输入以 get_run_inputs 为准。事后加入的新闻和笔记只能说明研究者曾引用，不证明策略实际使用。

事件运行需逐项对齐 get_project_event 的 records、bars 与 get_run_inputs 的 event_input、event_signals。按收盘后的下一开盘核查 get_report，区分允许、被过滤、只平仓和实际成交。分别报告开发、留出、延后一日与成本变化。按发布时间模拟须注明缺少送达证据。事件门控暂不支持独立引擎和前向观察。

「那次」「刚才的回撤」先锁定原 run_id。若上次提交未收到回执，按 request_id 用 get_market_backtest_task 只读查找。不要为了解释已有结果启动新的行情准备或回测。没有可用样本和零平仓是两种情况，均不能凭空填入胜率。

用户说「这版」时，先区分全页报告、图表预览和候选。可用时核对 `get_workbench_views.full_report.run_id` 和当前页，`preview:` 仅为预览。编辑中不能读取未保存代码。候选用 `draft_id` 和明确的 `revision` 读 `get_draft`，对照报告的 `draft_id`、`draft_revision`、`source_hash` 和实际参数。基线 ID、同名脚本或最新修订均不能证明候选已运行。查不到对应归档时说清检索范围，目标有歧义先问清哪份。只读解释不派生、不复跑、不启用观察。

解释「怎么没有胜率」时，核对同一运行的 `get_report`、`get_run_inputs` 与 `get_run_performance` 的运行和快照 ID。看全局 `closed_trade_count` 与 `open_trade_count`，不要数当前页。两者均为零才说明报告未见成交。只有未平仓时说明已入场、胜率未定义。缺字段、读取失败、计分窗口不明要说明缺什么。缺信号或委托证据时不能推断未触发原因。

先明确比较的是信号、撮合、账本还是整个策略。优先拿已有运行 ID 和策略版本。同标的同周期的候选文件须能关联到原运行，才可用作原始输入。只有截图时先核对可见字段。若要完整复核，补充可访问的原运行 ID，或行情覆盖与指纹、源码和实际设置、逐笔及期末持仓与净值。

用 `get_run_performance` 核对报告指标、分期和计分边界。独立结果使用同一个基准计算，记录 `reason_code` 或 `verification_id`。需要预热期禁止下单的策略暂不在独立 Pine 引擎覆盖范围内。前向观察资格可用 `get_observation_eligibility` 单独确认。

当前会话暴露 `quant_workbench` 时，用 `list_runs` 找运行。按同一 `run_id` 用 `get_report` 读取指纹及分页成交，用 `get_run_inputs` 取得归档源码或 Python 模板参数和实际设置，用 `get_run_equity` 分页读取逐根净值。每次 limit 最多 100，按 equity.total 和已读条数增加 offset。说明回撤时把引擎摘要的 maxDrawdownPercent 与 get_run_performance 的收盘净值回撤分开列出。按逐根收盘净值解释峰谷和恢复，口径不同或原因不明时说明限制。用 `get_run_plots` 列出并分页读取已归档的数值或布尔 Pine 输出，核对实际显式信号。需要匹配 OHLCV 时，按关联 `snapshot_id` 用 `get_snapshot`，设置 `include_candles:true`。按数据的时间口径对齐样本与净值。旧 Pine 运行未保存原稿时记录可核对的证据范围。同引擎复跑用 `rerun_backtest`，记录原 ID、新 ID 与版本以验证可重复性。

| 要验证什么 | 实际做法 | 能给出的结论 |
| --- | --- | --- |
| 一份 Pine 策略的独立复验 | 先用 `get_verification({run_id})` 读最近存档。需要新复验时用 `get_research_engines` 检查 OpenPineScript 0.2.2，再调用 `run_verification({run_id})`。 | 原源码、参数和快照会重用。报告以 `coverage` 和 `comparisons` 为准，成交与期末仓位之外可核对逐根净值和同名显式输出。 |
| 同一规则的独立验证 | 两套规则语义一致时，可在相同 `snapshot_id` 用 `run_python_backtest` 独立跑 ML4T 0.2.2 的 `sma-cross` 或 `ema-cross`，并保留单独的运行 ID。 | 核对种子、预热、仓位和执行设置后，再比成交、费用及净值。只有两边实际暴露的信号才记为信号已核对。 |
| 只查撮合或账本 | 冻结已有时点的委托意图，保留方向、数量、类型、有效窗口和限制价，让另一引擎重新撮合。 | 覆盖成交与账务。原引擎成交价仅在输出阶段用于核对。 |

OpenPineScript 当前覆盖有成交量的冻结 K 线、单标的市价单、单个固定 ID 的限价或止损入场，以及市价入场后用对应 ID 和固定价格设置的整仓止盈止损。委托从下一根 K 线起生效，采用单笔持仓。非零滑点需要显式输入相同的 `tick_size`，冻结 OHLC 必须与该价格网格对齐。读取 `matched`、`difference`、`unsupported`、`unavailable` 或 `not_covered`、原因和每项首处分歧。有独立输出时记录 `verification_id`，`{"verification":null}` 表示尚无归档结果。

1. 先比输入指纹和共同区间，包括行情、日历、时段、复权、折算与精度、预热、策略和参数、资金、费用、滑点、成交模型及引擎版本。必要时核对低周期数据覆盖和同根 K 线价格路径假设。口径不同或区间不相交时先说明，停止对相应层下相等结论。
2. 依次比已确认的指标、信号及可用时点、委托生效、模拟成交或拒单、费用、仓位现金和净值。按共同标的、事件时点及顺序对齐，保留图表 K 线键供定位。成交时点与图表 K 线开盘标签分别核查。按标的数量粒度精确对量，价格、金额和数值按照预先明确的 tick、账务舍入和数值容差核对。
3. 挑关键时点截断或扰动其后的行情，重新比较截止前结果，检查未来数据和未确认高周期值。用一个固定小样本手算现金、仓位、费用和估值。对依赖持仓的规则，从第一次状态差异追溯。后续差异可能由同一笔成交传导。
4. 提供输入及可复跑证据、通过的层级、实际覆盖、首处分歧记录、两侧值和原因。区分「一致」「有差异」「未覆盖」「未运行」。共同区间的零触发属于有效结果。所有引擎一致时仍要说明与手算或因果检查的对照结果。

缺少 MCP 或第二引擎时，可查看获准访问的工作台报告或已有运行产物并做可追溯的手算。当前策略的复核仍须使用其原始输入。
