---
name: quant-research-planning
description: 在 GlossaQuant 设计或恢复一批对照实验。适用于「多空分开测」「把成本也算进去」「接着上次那批跑」「换一段时间还行吗」。
metadata:
  version: "2026.12.15.2"
---

# 编排和恢复研究任务

「帮我看看怎么比」先给方案，说明固定什么、只改什么、如何判断。先复用已知的标的、区间、费用和策略。用户只想比较一个条件时保持其他输入相同。只问进度先找原任务，不创建新任务。

先从 quant_workbench 的 `get_workbench_capabilities`、`get_project_overview` 核对工作区、权限和已固定的脚本修订与快照。单次普通回测用 quant-backtest-run。指定项目计划时使用下列流程。

1. 每个 job 沿用 create_experiment 的实验字段，去掉 request_id，显式填 snapshot_id、draft_id、revision。评价区间 score_to 不含，预热须有足够早的行情。开发与留出分开建 job。组内同一快照和事件哈希。
2. 例如 FOMC 超级趋势，先 `inspect_pine_strategy` 核实方向输入 ID 和允许值，按用户要求对仅做多、仅做空或双向分别设置 parameter_sets 的 inputs，逐组配 entry_gate 为 off、inside、outside。event_sample 只含 project_id、event_snapshot_id、event_hash。三方向、三种开仓条件和两档成本共 18 项。方向和费用以用户范围为准，每种方向和成本对应三组。阈值条件同样适用。不要将窗口限制误当平仓。
3. 用 `validate_research_task` 只读核查，单实验最多 24 项，总计最多 8 个 job、96 项。预检不执行 Pine。授权后 `create_research_task` 核对 plan_hash，`start_research_task` 初次推进。每次带最新 expected_revision 和新 request_id，超时重试保持原参数和原号。
4. `list_research_tasks` 和 `get_research_task` 查原任务。按用户授权范围，在 paused 或 interrupted 时用 `resume_research_task` 每次最多推进 8 项，核对完成数。running 等待在途项。完成、权限撤销、失败或无进展即停止。仅明确需要时 retry_failed。要求取消用 `cancel_research_task`，已归档运行保留。不要另建重复任务。
