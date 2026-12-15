# 自选股、筛选和提醒

`get_workbench_capabilities` 的 `desktop.actions` 分别列出 watchlist、screener、alerts。用户在工作台 **设置 → Agent 接入** 分别勾选。切换页面后重新确认。只有查询授权时照常读已有结果。预览、启动扫描和准备提醒使用新的 request_id，target 用刚读到的 page_id 和 expected_view_revision。

| 用户的话 | 调用和核对 |
| --- | --- |
| 「把它加到科技组」 | `list_watchlist_scopes` 查列表和 sections，重名时问列表。给 `preview_watchlist_change` 传 scope_id、可选 section_id、operation 和完整代码数组 symbols。核对 added、removed、existing、skipped 和受影响提醒。用原 request_id 和 preview_id 调 `apply_watchlist_change`，已存在不移动。移除、批量等待用户在页面确认，再用同一对 ID 查回执。拒绝或过期重新读成员，不能清空。 |
| 「刚才筛了什么」→「照刚才的再筛」 | 先 `read_screener_result`，只读最后完成时间与条件。重跑前重新读 `get_workbench_views`，调用 `start_screener` 时传新 request_id、target 和 scan。scan 传 kind 和 previous_id。按 scan_id 调 `get_screener_scan`，用 limit、offset 分页。用户停止才调 `cancel_screener`。区分未完成、失败和无匹配。 |
| 「在科技自选筛美股」 | 股票扫描传 kind=stock、scope_id、market 与 filters。市场选 US、HK、CN。只有明确全市场才用 scope_id=market。每条筛选用 key 加 min/max 或 signal。prevclose 为价格，prevchg 为百分数，marketcap 为亿，balance 为万。 |
| 「拿 RSI 看这一组」 | Pine 扫描传 kind=pine、scope_id、script_id、period 和可选 refresh。最新最多 500 根已确认常规时段 K 线。给出数值与实际时间，按用户阈值选择，逐只区分 ok、warmup、noData 和 error。缓存警告要说明。 |
| 「突破就提醒我」 | 先确定对象、阈值、方向和频率，只问缺项。`prepare_alert` 传 frequency（once 或 repeating）和 alert。condition 可取 crossesAbove、crossesBelow、above、below。price 的 threshold 是原价并带 symbol，watchlist 是百分数并带 scope_id 和可选 section_id，script 用主图 instance_id 和 alert_plots 中的 plot，按已收盘值判断。通知沿用本机设置。 |
| 「刚才那个提醒设好了吗」 | `get_alert_request` 传原 request_id。pending_confirmation 仅表示页面待确认。取消、过期、撤权不新建规则，existing 复用原规则。核实 rule_id 和 enabled，不能替用户点确认、开启盘中监控、前向观察或交易。 |

保留本次已完成的结果窗口即可继续自选修改或提醒候选。其他弹窗和手工编辑仍会阻止写入。确认界面保留两分钟。预览、扫描回执在当前页面存放，重开后通过成员、最后可查结果和已有规则复核，不重放写入。

### 从自选和筛选进入研究

在当前 App 界面开启本机控制后，先用 `list_watchlist_scopes` 查自选或颜色范围，再用 `read_watchlist` 读指定 `scope_id`。未指定时读取当前范围。使用 `read_screener_result({"kind":"stock"})` 或 `{"kind":"pine"}` 查最近一次已完成的结果。读取 `completed_at`、范围、`view_status` 和分页数据。界面可能正在运行新筛选，`result` 始终表示最后一次完成的扫描。股票选股如果由供应方分页，返回的数据以该次载入页为限。

交接前先用 `get_observation_eligibility` 查归档的观察资格，再用 `list_observations` 查已授权界面中的规则与监控状态。资格返回有效参数、固定修订及市场范围。受阻时按 `reason` 处理，例如 `temporary_parameters` 表示应先保存实际参数并复跑。启用规则在 App 完成。
