---
name: quant-factor-research
description: 在 GlossaQuant 研究消息、议息、动量或波动与价格的关系，判断是否值得作为开仓条件。适用于「这个消息真有用吗」「财报后是不是更容易大涨大跌」。
metadata:
  version: "2026.12.15.2"
---

# 从研究假设到可执行信号

先把日常说法转成能比较的问题。「波动更大」看涨跌幅的绝对值，「更容易涨」看方向。「值得拿来开仓吗」还需和不加条件的同一策略比较费用后表现。只想讨论思路时先给比较方案，缺少标的或事件范围才问。不要直接跑整批实验。

「议息那几天容易亏」先查项目如何定义亏损。若仍有歧义，问「想看那几天持有的仓位当天亏了多少，还是那几天新开的仓最后有多少笔亏了？」前者查逐日权益和持仓，后者按开仓日分组核对已平仓盈亏，另列未平仓笔数。只筛开仓日期无法回答已有仓位当天的表现。

先读 quant_workbench 的 `get_project_overview` 和 `get_source_coverage`。明确标的、因子修订、已冻结行情及可知时间。写入使用项目预期修订及唯一请求号。研究价格方向与波动分别观察收益和绝对收益。

- 对“议息是否影响股价，用超级趋势做多做空”先按可用版本 `prepare_event_sample`，固定美股常规日线、factor、region、width 和 visibility。通过 `run_event_study` 做同星期对照及延迟检验。查看 `get_project_event` 的 rows、delay、skipped。样本外区间单独保留。已有样本可直接交给 quant-research-planning。
- `compute_factor` 的 spec 可选 momentum、realized_volatility、volume_ratio 与 lookback，或 event_window、message_count、sentiment 与 event_sample。消息数只在完整覆盖窗口计数。情绪使用接收回放中已有的逐事件 score，缺分不臆测。查 `list_factor_series`，以 `get_factor_series` 逐根核对预热、缺失和指纹。
- `combine_factors` 对同一快照使用明确权重直接相加，先确认单位。用 `evaluate_factor` 检验时序 IC 与秩相关，`compare_factors` 取共同决策日。score_to 不含当天。收益从次根开盘至第 horizon 根收盘。报告样本数、空值、尾部分组、持有期重叠及留出结果。
- 需要策略实验时用 `prepare_factor_gate` 固定阈值。event_snapshot_id、event_hash 连同 project_id 传入实验。未知值不能当作窗口外。
