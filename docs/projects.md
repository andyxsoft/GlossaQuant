# 研究项目入门 · Research projects

[文档中心 · Documentation](README.md) · [接入 Agent · Setup](agent.md) · [English walkthrough](#english-walkthrough)

## 从一个问题开始

> 在一个项目里研究美联储议息声明对 SPY.US 的影响。先检查数据覆盖，再用同一版超级趋势分别做多、做空和双向回测。比较关闭过滤、只在窗口内开仓、只在窗口外开仓。保留失败项和未覆盖日期，给我能在工作台重开的报告。

项目把一组脚本、数据和研究结论放在一起。每个项目可以有多个标的和因子。把同一个策略用于另一课题时，可以复用基线修订，单独保存候选版本。项目清单引用工作区里的原件，移出引用会保留原件。备份请保存完整工作区。项目共用工作区的读取范围，归档后项目只读。

### 第一次运行

1. 使用已安装的浏览器工作台或桌面应用。纯前端预览缺少本机研究服务。在「研究项目」新建项目，写明问题、标的和否决条件。若只想看旧结论，选择已有项目并打开研究记录。
2. 在「回测脚本」固定 Pine 草稿修订，在「项目数据」添加已保存的行情快照，也可以从本机历史库冻结。检查标的、来源、复权、时区、常规时段和预热。示例需要连续的美股常规日线。事件日历不包含 SPY 行情。
3. 在「消息与证据」检查声明版本和可用时点。先选一个交易日的窗口，冻结事件样本。记录样本 ID、指纹、日期区间和缺失原因。逐日核对一个声明日、一个对照日和一个边界日。
4. 在事件检验中分开看收益与绝对收益，检查同星期对照、延迟结果、跳过项和样本量。预先保留一段日期作为样本外检验。计分区间包含起点，排除终点，预热段只供计算。
5. 用「超级趋势 · 18 组实验」对照三种方向、三种开仓条件、两档百分比佣金（0.1%、0.2%，滑点为零）。只研究一个方向时，可让 Agent 只编排相应 6 组。基线也保留相同事件版本。过滤只限制开仓，离开窗口不会强制平仓。示例按收盘可知条件判断，下一根开盘模拟成交。
6. 逐组打开报告，比较交易次数、暴露、费用、回撤和留出期表现。检查至少一笔成交的信号日和成交日。无交易的组合须单列。把接受或否决假设的理由、运行 ID、局限和下一步写入研究记录。事件关联不能单独证明因果关系。带开仓过滤的结果不自动取得独立引擎复验或启用观察。

### 数据能回答什么问题

| 来源或处理方式 | 可以使用的时间 | 需要核实的边界 |
| --- | --- | --- |
| 内置 FOMC 声明 | `fomc-2021-2025` 收录 40 次，`fomc-2021-2026` 收录 48 次，截至 2026-12-09 | 仅按发布时间模拟（`published`）。[美联储声明日历](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm)用于核对出处。声明、会议纪要和市场预期是不同数据 |
| 长桥新闻与公司公告 | 同一供应商的两个频道。用户在工作台选择收录，项目保存来源、时间、内容指纹等元数据 | 单条收录可用于追溯。实时查看或零条返回均无法证明整段历史完整 |
| 导入的完整事件批次 | 接收回放（`received`）取发布时间、接收时间、处理就绪时间三者最晚值 | 必须声明覆盖并提供对应时点。保留更正版本，缺失日不能当作无事件或窗口外 |
| 中国内地与全球 | `get_source_coverage` 按 `mainland` 或 `global` 查询来源和范围 | 区域标记不保证当前网络可用。分开记录本地包、历史覆盖、连接状态和账户权限 |

扩展到其他因子时，先检查逐根数值和缺失，再在共同决策日比较。支持动量、已实现波动率、成交量比、事件窗口、消息数和情绪。情绪使用接收回放中已提供的分值。组合要求同一行情快照，明确权重和量纲。因子评估的前瞻收益从次根开盘算到第 H 根收盘。相关性、分组收益和带成本的策略表现分别记录。

### 让 Agent 接手或继续

在设置中安装随包 Skill 并注册本机 MCP。先调用 `get_workbench_capabilities`，核对工作区、契约和工具分组。创建项目、写入某个项目与控制工作台窗口分别授权。导入事件、收录消息和归档由用户在工作台完成。恢复项目后需重新授权写入。

| 步骤 | Skill | 主要 MCP 调用 |
| --- | --- | --- |
| 检查连接并定位项目 | `quant-workbench`、`quant-project` | `list_research_projects` → `get_project_overview`。有窗口权限时可用 `get_project_context`、`open_project` |
| 固定输入 | `quant-data`、`pine-script-authoring` | `get_source_coverage`、`get_snapshot`、`inspect_pine_strategy`、`link_project_evidence` |
| 检验假设 | `quant-factor-research` | `prepare_event_sample` → `run_event_study` → `get_project_event`。数值因子可用 `compute_factor`、`evaluate_factor` 和 `prepare_factor_gate` |
| 预检并执行 | `quant-research-planning`、`quant-backtest-run` | `validate_research_task` → `create_research_task` → `start_research_task`。预检不运行 Pine |
| 复核和记录 | `quant-backtest-audit`、`quant-research-report` | `get_research_task`、`compare_project_results`，回到原报告确认实际输入和限制 |

工作台一次创建一份实验计划。MCP 每个任务最多 8 份计划，每份最多 24 个组合，总计最多 96 个。每次启动或继续推进 1–8 项，任务需要显式推进。断线后可以这样提问。

> 打开上次的议息项目，列出任务 ID、已完成、失败和剩余项。只继续暂停或中断的原任务，保留已完成报告，暂时不重试失败项。

先用 `list_research_tasks` 和 `get_research_task` 查原状态。运行中等待，暂停或中断时用 `resume_research_task`。明确要求重试失败项时才用 `retry_failed`。取消用 `cancel_research_task`，已完成报告保留。请求超时重放同一参数与 `request_id`。新操作使用新请求号并读取最新修订。发生版本冲突时重新读取后再决定。

## English walkthrough

A project groups a research question, symbols, pinned Pine revisions, data snapshots, evidence, experiments and notes. Removing a reference preserves the original. Back up the entire workspace. Projects share the workspace read scope.

> Study FOMC statements and SPY.US in one project. Check coverage, then compare long-only, short-only and bidirectional Supertrend on one frozen sample. Report the baseline, entries inside the event window and entries outside it. Keep unknown dates separate and link each report.

1. Open **Research projects** in the installed browser workbench or desktop app. Pin a strategy revision and continuous regular-session US daily data, including warm-up bars. Check prices, adjustments, time zone and coverage. The event calendar supplies no price data.
2. Freeze a one-session window. The bundled 2021–2025 and 2021–2026 calendars contain 40 and 48 statement releases respectively. They simulate publication time only. For a complete imported batch, received-time replay uses the latest of publication, receipt and processing readiness. Preserve corrections and unknown days. Longbridge news and filings are two channels from one provider. Regional labels describe source coverage. Check network access and entitlements separately.
3. Inspect event returns, absolute moves, weekday controls, delays and skipped dates. Reserve a holdout period before tuning. Scoring includes the start and excludes the end. The Supertrend preset tests three directions, three entry rules and two commission rates (0.1% and 0.2%, zero slippage). It evaluates signals at the close for the next open. Leaving a window does not force an exit.
4. Open individual reports. Compare trade counts, costs and drawdowns, including runs with no trades. Record the sample, rule, run IDs, limitations and holdout result. Keep association, predictive power and simulated trading performance separate.
5. For Agent access, follow [setup](agent.md) and verify `get_workbench_capabilities`. Project creation, project writes and window control have separate grants. Use `validate_research_task` before saving a plan. Advance 1–8 cases per call. After a disconnect, read the original task with `get_research_task` and resume paused or interrupted work with `resume_research_task`. Retry an uncertain request with identical arguments and the same request ID. Cancellation preserves completed reports.
