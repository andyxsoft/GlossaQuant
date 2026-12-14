---
name: quant-factor-research
description: 量化工作台检验非交易因子或价格信号，适用于美联储议息、FOMC、公司消息、动量、波动、情绪评分、多因子组合和开仓过滤。
metadata:
  version: "2026.12.14.3"
---

# 从研究假设到可执行信号

先读 quant_workbench 的 `get_project_overview` 和 `get_source_coverage`。明确标的、因子修订、已冻结行情及可知时间。写入使用项目预期修订及唯一请求号。研究价格方向与波动分别观察收益和绝对收益。

- 对“议息是否影响股价，用超级趋势做多做空”先按可用版本 `prepare_event_sample`，固定美股常规日线、factor、region、width 和 visibility。通过 `run_event_study` 做同星期对照及延迟检验。查看 `get_project_event` 的 rows、delay、skipped。样本外区间单独保留。已有样本可直接交给 quant-research-planning。
- `compute_factor` 的 spec 可选 momentum、realized_volatility、volume_ratio 与 lookback，或 event_window、message_count、sentiment 与 event_sample。消息数只在完整覆盖窗口计数。情绪使用接收回放中已有的逐事件 score，缺分不臆测。查 `list_factor_series`，以 `get_factor_series` 逐根核对预热、缺失和指纹。
- `combine_factors` 对同一快照使用明确权重直接相加，先确认单位。用 `evaluate_factor` 检验时序 IC 与秩相关，`compare_factors` 取共同决策日。score_to 不含当天。收益从次根开盘至第 horizon 根收盘。报告样本数、空值、尾部分组、持有期重叠及留出结果。
- 需要策略实验时用 `prepare_factor_gate` 固定阈值。event_snapshot_id、event_hash 连同 project_id 传入实验。未知值不能当作窗口外。
