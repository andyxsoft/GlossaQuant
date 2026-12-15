import { z } from 'zod';

// Names and required fields are stable. Additional engine, market and UI fields
// are kept in the response for older clients and provider-specific variants.
const str = z.string(),
  num = z.number(),
  flag = z.boolean(),
  record = z.looseObject({}),
  strings = z.array(str),
  rows = z.array(record);
const opt = (shape) => Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional()]));
const page = { total: num, limit: num, offset: num };
const receipt = { project_id: str, entry_id: str, revision: num, replayed: flag, request_id: str };
const meta = { project_id: str, revision: num, name: str, assets: rows, factors: rows, agent_write: flag };
const run = { run_id: str, snapshot_id: str };
const task = { project_id: str, task_id: str, status: str, plan_hash: str, total: num, counts: record };
const experiment = { experiment_id: str, counts: record, items: rows };
const desktop = {
  status: str,
  request_id: str,
  run_id: str,
  snapshot_id: str,
  stage: str,
  report_opened: flag,
  next_action: str,
};
const signal = { ...receipt, signal_id: str, signal_hash: str, snapshot_id: str, count: num, missing: num };
const gate = { ...receipt, event_snapshot_id: str, event_hash: str };
const types = {
  get_workbench_capabilities: {
    contract_version: num,
    mcp_version: str,
    skill_bundle_version: str,
    workspace_directory: str,
    research_tools: strings,
    desktop_tools: strings,
    desktop: record,
    tool_groups: record,
    workflows: record,
  },
  get_project_context: { open: flag, ...opt({ project_id: str, revision: num, section: str, assets: rows }) },
  open_project: { open: flag, project_id: str, revision: num, section: str },
  get_project_overview: { ...meta, tasks: record, sections: record },
  get_research_project: { ...meta, ...page, items: rows },
  get_source_coverage: { calendar: record, sources: rows, providers: rows, observed: rows },
  compare_project_results: { project_id: str, comparison: record },
  list_research_projects: { ...page, items: rows, agent_create: flag },
  get_project_event: { ...page, items: rows, event_hash: str },
  prepare_event_sample: gate,
  prepare_factor_gate: gate,
  validate_research_task: { project_id: str, revision: num, plans: rows, total: num, plan_hash: str },
  create_research_task: { ...receipt, task_id: str, status: str, total: num, plan_hash: str },
  get_research_task: { ...task, revision: num, plans: rows, jobs: rows },
  start_research_task: { ...receipt, ...task, jobs: rows },
  resume_research_task: { ...receipt, ...task, jobs: rows },
  cancel_research_task: { ...receipt, ...task, jobs: rows },
  compute_factor: signal,
  combine_factors: signal,
  get_factor_series: {
    ...page,
    signal_id: str,
    signal_hash: str,
    spec: record,
    items: z.array(z.object({ time: num, value: num.nullable() })),
  },
  evaluate_factor: { ...receipt, signal_id: str, result: record },
  compare_factors: { items: rows, snapshot_id: str },
  inspect_pine_strategy: { inputs: rows },
  get_run_equity: { ...run, equity: record },
  get_run_inputs: { ...run, ...opt({ inputs: rows, event_input: record, event_signals: rows }) },
  get_run_plots: opt({ ...run, plots: record }),
  get_run_performance: opt({ ...run, performance: record }),
  compare_runs: opt({ baseline: record, candidate: record, delta: record, warnings: strings }),
  create_comparison_page: { path: str },
  create_report_page: { path: str, run_id: str },
  get_research_engines: opt({ engines: rows, available: flag }),
  get_observation_eligibility: { eligible: flag },
  run_verification: opt({ status: str, verification_id: str, run_id: str }),
  get_verification: opt({ verification_id: str, run_id: str, verification: record.nullable() }),
  get_snapshot: { snapshot_id: str, data_hash: str, ...opt({ coverage: record }) },
  inspect_market_coverage: opt({ symbol: str, period: str, coverage: record }),
  get_workbench_views: { page_id: str, view_revision: num, ...opt({ locked: flag, foreground: flag }) },
  get_chart_workspace: opt({ active_slot: num, charts: rows, mode: str }),
  resolve_market_symbol: opt({ status: str, symbol: str, candidates: rows }),
  prepare_market_sample: opt({ snapshot_id: str, coverage: record, symbol: str }),
  run_market_backtest: opt(desktop),
  get_report: opt({ ...run, summary: record, trades: record, orders: z.looseObject({ ...page, items: rows }).nullable() }),
  get_pine_script: opt({ script_id: str, source: str, name: str }),
};
for (const m of [
  'create_research_project',
  'revise_research_project',
  'append_project_note',
  'link_project_evidence',
  'run_event_study',
])
  types[m] = receipt;
for (const m of ['run_backtest', 'run_draft_backtest', 'rerun_backtest', 'run_python_backtest']) types[m] = run;
for (const m of ['create_draft', 'get_draft', 'fork_draft', 'update_draft'])
  types[m] = { draft_id: str, revision: num, source_hash: str };
for (const m of [
  'create_experiment',
  'get_experiment',
  'advance_experiment',
  'retry_experiment_failures',
  'set_experiment_stopped',
])
  types[m] = experiment;
for (const m of ['freeze_history_dataset', 'freeze_snapshot']) types[m] = { snapshot_id: str, data_hash: str };
for (const [m, key] of Object.entries({
  snapshots: 'snapshots',
  history_datasets: 'datasets',
  runs: 'runs',
  experiments: 'experiments',
  market_backtest_tasks: 'tasks',
  research_tasks: 'items',
  factor_series: 'items',
}))
  types['list_' + m] = { ...page, [key]: rows };
for (const m of ['get', 'stop', 'resume']) types[m + '_market_backtest_task'] = opt(desktop);
for (const m of [
  'list_drafts',
  'list_draft_revisions',
  'list_observations',
  'list_pine_scripts',
  'list_watchlist_scopes',
  'read_watchlist',
  'read_screener_result',
])
  types[m] = opt({ ...page, items: rows, drafts: rows, revisions: rows });
for (const m of [
  'open_run',
  'return_to_chart',
  'set_chart_market',
  'set_chart_script',
  'import_tradingview_script',
  'save_pine_indicator',
])
  types[m] = opt({ ...run, script_id: str, symbol: str, slot: num, name: str });
for (const m of ['set_workbench_view', 'restore_workbench_view', 'open_workbench_window'])
  types[m] = opt({ request_id: str, page_id: str, view_revision: num, restore_id: str.nullable(), status: str });
for (const m of [
  'apply_watchlist_change',
  'preview_watchlist_change',
  'cancel_screener',
  'get_screener_scan',
  'start_screener',
  'get_alert_request',
  'prepare_alert',
])
  types[m] = opt({ status: str, request_id: str, preview_id: str, scan_id: str, items: rows });
export function outputFor(method) {
  if (!Object.hasOwn(types, method)) throw Error('Missing MCP output schema: ' + method);
  const shape = types[method];
  const required = Object.entries(shape)
    .filter(([, value]) => !value.isOptional())
    .map(([name]) => name);
  // SDK clients also validate structured errors. Describe both outcomes at the object root.
  const schema = z.looseObject(opt({ ...shape, code: str, message: str, retryable: flag, next_action: str }));
  return required.length ? schema.meta({ anyOf: [{ required }, { required: ['code', 'message'] }] }) : schema;
}
export function recovery(code) {
  const hints = {
    revision_conflict: '读取 get_project_overview，复核改动后用最新版本和新请求号。',
    request_conflict: '同一请求号只可重放原参数。新操作请用新请求号。',
    asset_not_in_project: '先确认项目清单。经授权用 link_project_evidence 关联固定版本。',
    event_input_mismatch: '核对项目、行情及事件哈希，禁止去掉过滤重试。',
    unknown_event_coverage: '从 get_project_event 核对可用区间，调整计分边界。',
    invalid_input: '用 inspect_pine_strategy 核对输入 ID、类型及可选值，禁止覆盖冲突参数。',
    missing_point_in_time_score: '使用包含逐事件 score、received_at 和 ready_at 的接收回放样本。',
    insufficient_factor_sample: '核对行情字段、计分日期、持有期、预热和共同样本。',
    factor_snapshot_mismatch: '按相同 snapshot_id 分别重新计算，保留原序列。',
    task_terminal: '读取 get_research_task 查看已完成项，取消后的任务不能恢复。',
    task_limit: '拆成最多 8 个实验、96 个组合且计划不超过 256 KB 的任务。',
    forbidden: '在工作台确认项目写入许可，停止写操作。',
    desktop_unavailable: '检查工作区及窗口控制许可。离线查询可直接读取项目。',
    task_busy: '等待在途项结束，再读 get_research_task。',
    task_state_conflict: '先读 get_research_task，已启动的任务用 resume_research_task。',
    workspace_locked: '保留现有编辑，等待用户处理后重读窗口。',
  };
  return {
    retryable: ['task_busy', 'desktop_timeout', 'temporarily_unavailable'].includes(code),
    next_action: Object.hasOwn(hints, code) ? hints[code] : '核对输入与当前状态，保留已有运行凭据。',
  };
}
