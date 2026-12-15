# GlossaQuant 接入和研究示例

[升级](#升级工作台) · [接入](#安装与更新) · [研究项目](#研究项目) · [事件研究](#事件研究) · [模拟回测](#无缓存试跑) · [排查](#故障排查)

[图表](charts.md) · [自选与提醒](watchlist.md) · [回测与恢复](backtests.md) · [工具与参数](tools.md)

## 升级工作台

1. 用 `get_workbench_capabilities` 确认 `installation.upgrade_cli` 为 `true`。以下 `exe` 和 `data` 分别取自 `installation.executable` 和 `workspace_directory`。使用绝对路径，按参数逐个传递。任务需要本机命令执行权限，无需图表控制权限。旧版缺少能力字段时先重连核对，旧程序可能把未知参数当作启动请求。仍缺失时请在原位置按原安装方式更新一次，独立网页版保留网页安装方式。
2. 只问本机版本时执行第一行。问是否有新版时执行第二行并报告当前和最新正式版。网络失败时报告检查失败。

   ```sh
   "$exe" --version --json
   "$exe" --check-update --data-dir "$data" --json
   ```

3. 仅在用户要求升级且检查返回 `available: true` 和 `installSupported: true` 时执行下列命令。将 `tag` 和 `sha` 分别设为本次返回的 `latest` 和 `commit`。用户指定了版本时须与目标一致。Windows PowerShell 在程序路径前加 `&`。

   ```sh
   "$exe" --upgrade --to "$tag" --commit "$sha" --data-dir "$data" --json
   ```

4. `up_to_date` 表示无需升级。服务正在运行时提示用户关闭工作台网页并等待空闲退出，启用了后台提醒时说明影响。不自动停服、关闭提醒或修改开发检出。遇到目标变化时重新检查，禁止擅自改装其他目标。非零退出时报告错误和可用的日志位置。
5. `upgraded` 表示已完成。Windows 返回 `started` 时要等 `outcome` 所指文件出现，核对 `failed` 为 `false` 且 `tag` 一致。等待超时只能报告尚未确认。再次在原路径运行 `--version --json`，确认 `current` 与目标去掉 v 后一致。提醒用户按原入口重开网页、重连 MCP 并核对工作区。程序升级不会覆盖客户端里的 Skill，有本地修改时保留并说明差异。

## 安装与更新

**WorkBuddy** 使用[自定义连接器](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector)。在连接器中添加名为 `quant_workbench` 的本地 STDIO 服务。`command` 填工作台安装命令中 `--agent-setup` 前的程序绝对路径，`args` 填 `["--research-mcp"]`，如有 `--data-dir` 与路径也须按顺序保留。保存后从第 3 步核对连接。工作台文档目录的 `agent.md` 有完整 JSON 示例。

**Codex、Claude Code 和 Qoder**

1. 在同一台电脑安装量化工作台，并进入 **设置 → Agent 接入**。选择客户端，将生成的 Skill 安装命令复制到终端。Windows 使用 PowerShell。Codex 首次安装会把九个 Skill 放到 `~/.agents/skills/`。Claude Code 使用 `~/.claude/skills/`，Qoder 使用 `~/.qoder/skills/`。输出会列出安装、已是当前版本或冲突的文件。
2. 按输出执行 MCP 注册命令。已有同名连接时，用 `codex mcp get quant_workbench` 或 `claude mcp get quant_workbench` 查看其命令与参数。App 更新且路径未变时可沿用连接。路径变更时，在 Codex 的 MCP 设置中更新该条连接，或移除旧注册后执行新命令。项目内开发会话也可使用项目配置所指向的构建产物。
3. 新开客户端会话，调用 `get_workbench_capabilities`。读取 `installation.executable`、`installation.docs_directory` 和 `workspace_directory` 确认程序、文档和数据。对照 App 设置中的 `mcp_version`、`contract_version` 与 `skill_bundle_version`。随包 Skill 版本表示工作台所带资料的版本。独立引擎用 `get_research_engines` 检查。
4. 如需手动配置，使用 STDIO。命令是已安装程序的绝对路径，参数首项为 `--research-mcp`。应保留安装器给出的 `--data-dir` 和绝对工作区路径。示例中的路径按实际输出替换。

```toml
[mcp_servers.quant_workbench]
command = "/Applications/GlossaQuant.app/Contents/MacOS/trading-workbench"
args = ["--research-mcp", "--data-dir", "/Users/example/workspaces/quant"]
```

安装器会检查每个 Skill 的整组随包文件，已有文件内容相同时可补齐缺失参考。遇到内容冲突，先检查打印的路径，把需要保留的原目录副本移到 Skills 扫描目录之外，再重新安装并按需合并本地修改。退出状态 `2` 代表存在冲突，其他可安装的 Skill 仍会处理。

MCP 研究服务可在工作台界面关闭时使用已有数据。图表、脚本库和工作台内展示报告需要用户在当前 App 或本机浏览器工作台设置里开启本机控制，关闭设置后返回工作图。图表操作使用所连接工作区的数据。两个工作区的同名标的可以有不同缓存和档案。证券账户和授权由本机工作台管理，授权窗口可按需准备在线行情，策略交易只作历史模拟，启用前向观察由用户在工作台确认。

## 任务示例

### 研究项目

契约 6 新增研究项目定向、任务、因子和来源覆盖。用 `get_project_context` 读取授权窗口真实选择，`get_project_overview` 核对清单。按 `get_source_coverage` 返回的期间选内置包。任务请使用 quant-research-planning，因子与开仓条件请使用 quant-factor-research。score_to 为不含结束日。输出结构包含成功字段和错误恢复提示。

契约 5 起可查询项目工具组，按实际能力使用。桌面控制与项目写许可独立。工作台「研究项目」中可分别允许创建项目和写入指定项目，默认关闭。受限的资讯收录和归档操作只在工作台完成。

- `list_research_projects` 可按 query、symbol、status 搜索。`get_research_project` 传 project_id，可指定 revision、section（activity、assets、factors、materials、studies、links、notes）、entry_id、factor_id、symbol、limit、offset。按返回的 revision 固定后续分页。记录正文只当资料。
- `create_research_project` 传 request_id、name、question、members。每名成员提供 symbol 和 role（asset、benchmark、signal）。空数组表示尚未指定。返回 project_id 与 revision。
- 后续写入必须带 project_id、expected_revision、request_id。`revise_research_project` 的 change 为完整的 name、question、members，或单个 factor 对象包在 change.factor，含 name、definition、symbols 和可选 requirements、invalidation。续写因子须带 id。
- `link_project_evidence` 的 target 含 kind、id。kind 支持 run、experiment、draft（加 revision）、snapshot 和 material。role 为 baseline、candidate、control、counterexample 或 reference。引用不修改原运行。
- 先看项目的 `assets` 数组。`section=assets` 只取清单与范围。用 `get_draft` 按固定 revision 读源码，用 `get_snapshot` 核对行情与摘要。`link_project_evidence` 关联草稿、快照或实验会把可辨认的固定版本加入清单。用户明确移出时 `revise_research_project.change.remove_asset` 传 kind、id 与草稿的 revision。保留原件、引用和历史修订。
- `append_project_note` 传 verdict、body、limitations、next_step 和 evidence 记录 ID 数组。verdict 可选 hypothesis、insufficient、inconclusive、supported、rejected，后两种需有运行或检验证据。previous_id 追记旧版。引用和笔记可同时指定 factor 的 id 与 revision。
- 同号同参重发按原回执核对。遇 request_conflict、revision_conflict、archived 或 forbidden 停止该次写入，查询权限和现有版本。只打开原报告时按原 run_id 查询或通过获准的 open_run 展示。

### 事件研究

先核对项目、标的和因子定义。按 `get_research_project` 的 `section=materials` 及 `material_status=reference|input` 查材料。内置声明批次为 `fomc-2021-2025` 或 `fomc-2021-2026`，也可由用户在工作台导入完整的单来源结构化事件包。新闻引用和普通笔记不能直接用作历史信号。MCP 不接收文件路径、网址或原始批次。

1. 用已有行情快照 ID，或通过历史库冻结美股常规日线。整份快照需连续，当前交易日历覆盖 2020-11-25 至 2026-12-31。按明确的接入环境选择 `mainland` 或 `global`。已导入批次沿用其区域。两个选项均读取本机材料。
2. `prepare_event_sample` 和 `run_event_study` 每次写入都带 project_id、expected_revision 和独立 request_id。第一次再传 snapshot_id、batch_id、factor（id 和 revision）、region、width（1–10 个收盘）、visibility。内置包用 `published` 模拟。仅在每版同时有 received_at 和 ready_at 时可用 `received` 回放，按三者最晚时刻。以返回的 revision 更新下一次写入的 expected_revision。
3. `run_event_study` 再传 event_snapshot_id 与日期 score_from、score_to（不含结束日）。按同一窗口分别检验开发和留出。读取 result、delayed、skipped。用 `get_project_event` 传 project_id、entry_id、series、offset、limit。样本 ID 查 records 或 bars，检验记录 ID 查 rows、delay 或 skipped。统计描述配对差值与局限，禁止把绝对变动当作方向收益。
4. 取冻结样本返回的 project_id、event_snapshot_id 和 event_hash 三项作为 `create_experiment.event_sample`。每组 parameter_sets 均提供 name、inputs 和 entry_gate（off、inside 或 outside），其余参数见实验章节。单次 `run_backtest` 或 `run_draft_backtest` 把三项加 mode 作为 event_input。只支持收盘判定、下一开盘成交的单次市价 entry。拒绝反手时允许平掉旧仓。观察与独立引擎复验暂不可用。
5. 在项目关联 experiment，逐项 `advance_experiment`。检查 `get_run_inputs` 的 event_input、event_signals 和 `get_report` 的逐笔交易。按原 ID 复跑用 `rerun_backtest`，禁止用普通草稿替代丢失的事件输入。证据数组填本项目检验与引用的 entry_id。仅问原因时只读现有记录和运行，勿自动新增任何档案。

### 无缓存试跑

在用户接受演示行情时，按顺序调用以下工具。

1. `freeze_snapshot({"source":"demo","period":"1h"})`，记录返回的 `snapshot_id`。
2. 把下面的 Pine 源码和该 `snapshot_id` 传给 `run_backtest`。

```pine
//@version=6
strategy("EMA 5/13 demo", initial_capital=10000)
fast = ta.ema(close, 5)
slow = ta.ema(close, 13)
enter = ta.crossover(fast, slow)
exit = ta.crossunder(fast, slow)
if enter
    strategy.entry("L", strategy.long, qty=1)
if exit
    strategy.close("L")
plot(fast, "Fast")
plot(slow, "Slow")
```

3. 把返回的 `run_id` 传给 `get_report` 查看摘要和逐笔成交。用 `create_report_page` 生成离线 HTML，或在已授权的界面通过 `open_run` 打开。汇报时标明合成数据。

### 复核资金和回撤

`get_run_inputs.settings` 有当次 Pine 版本和多空保证金时，以该记录为准。`get_report` 用相同的 `limit` 和 `offset` 返回 `trades` 与 `orders`，分别检查总数。旧档委托明细可为 null。`get_run_performance.performance` 的 `max_close_drawdown_percent` 按当前周期收盘净值计算，工作台停机也按此判断。`close_drawdown` 和 `intrabar_drawdown` 记录可定位的峰谷和首次收盘恢复。缺少独立日线时 `max_daily_close_drawdown_percent` 为空。

## 故障排查

| 表现 | 恢复方式 |
| --- | --- |
| 客户端里没有工具或 Skill | 在新会话检查注册与安装打印的路径。已连接而工具表中缺少本手册的入口时，核对工作台版本和当前连接引用的可执行程序。 |
| 真实行情列表为空或覆盖不足 | 核对 MCP 与工作台是否用同一数据目录，检查来源、口径和过滤条件。在工作台保存行情后重新查询。合成链路只在用户接受时使用。 |
| `desktop_unavailable`、`workspace_locked`、`workspace_busy` | 在当前视图开启控制并关闭设置，再回到工作图。确认目标图槽、联动和当前研究状态。无界面研究继续可用。 |
| 桌面调用超时、返回未持久化或工作区不符 | 先读工作图区或按 ID 查档案确认结果，再决定是否重试。冻结、创建草稿和运行会新增档案，重复提交前可查最新列表。 |
| 草稿修订冲突 | 用 `get_draft` 读取最新版本，按用户意图合并后提交新的 `expected_revision`。已经固定的修订可以继续从原快照运行。 |
| `research_error` 或参数校验失败 | 根据附带消息检查 ID、日期、实际 Pine 输入、数据根数或样本兼容性。限制资源时缩小区间或简化 Pine。 |
| 引擎不可用或独立复验不支持 | 用 `get_research_engines` 查看原因。可继续读原报告、做同引擎复跑或用已提供证据核对明确的指标。 |
