---
name: quant-research-report
description: 用 GlossaQuant 已有项目记录回答「哪组更稳」「上次结论是什么」「把这次结果记下来」。适用于比较、总结或按要求保存研究结论。
metadata:
  version: "2026.12.15.2"
---

# 将结论定位到证据

先按用户关心的标准回答。说「更稳」时优先查原有标准，例如最大回撤或不同区间的表现。两项结论冲突就分别说明，不擅自替用户选优。找不到可比记录时说清缺口，不为写总结自动重跑。

先用 quant_workbench 的 `get_project_overview` 明确项目和版本。只读问题查 `get_research_task`、`get_project_event`、`get_run_inputs`、`get_report`。输出引用到项目记录、因子修订、快照、实验和运行 ID。需要界面时用 `open_project` 或 `open_run`。

`compare_project_results` 只接受已关联或项目任务完成的两份运行。先查 comparison.comparable，再解释策略变化。分列开发期与留出期、窗口内外与关闭过滤、成本场景和多空方向。核对实际交易笔数、空仓、回撤、滑点、未平仓和事件信号。单个正收益或零交易不能证明增量。独立复验若返回 unsupported，注明缺少该证据。

用户要求保存且项目允许时才用 `append_project_note`。evidence 使用本项目记录 entry_id，明确支持或否定需关联实际运行记录或已保存的事件检验。写明限制、反例和下一步。已有结论用 previous_id 追记。不要修改历史运行或自动启用观察。
