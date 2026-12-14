import { workbenchHost } from './workbench-host';

// Workbench operations only. MCP exposes a different surface. The host enforces
// its own allowlist in research.rs, checked against these names by architecture:test.
export type ResearchMethod =
  | 'get_project_overview'
  | 'get_source_coverage'
  | 'compare_project_results'
  | 'validate_research_task'
  | 'create_research_task'
  | 'list_research_tasks'
  | 'get_research_task'
  | 'start_research_task'
  | 'resume_research_task'
  | 'cancel_research_task'
  | 'compute_factor'
  | 'combine_factors'
  | 'get_factor_series'
  | 'list_factor_series'
  | 'evaluate_factor'
  | 'compare_factors'
  | 'prepare_factor_gate'
  | 'get_run_inputs' | 'get_snapshot'
  | 'list_snapshots' | 'import_event_batch' | 'prepare_event_sample' | 'run_event_study' | 'get_project_event'
  | 'list_research_projects' | 'get_research_project' | 'create_research_project' | 'revise_research_project'
  | 'link_project_evidence' | 'append_project_note' | 'set_project_permission' | 'set_project_archived' | 'collect_project_article'
  | 'freeze_current' | 'run_backtest' | 'rerun_backtest'
  | 'list_runs' | 'get_stored_run' | 'get_research_engines'
  | 'run_verification' | 'get_verification' | 'run_python_backtest'
  | 'inspect_market_coverage' | 'inspect_current_coverage' | 'read_cached_research_sample'
  | 'create_report_page' | 'fork_draft' | 'update_draft'
  | 'get_draft' | 'list_drafts' | 'list_draft_revisions'
  | 'run_draft_backtest' | 'create_draft' | 'run_workspace_draft_backtest'
  | 'create_experiment' | 'list_experiments' | 'get_experiment'
  | 'advance_experiment' | 'set_experiment_stopped' | 'retry_experiment_failures'
  | 'import_csv_dataset' | 'sync_external_csv_dataset' | 'list_csv_datasets'
  | 'read_csv_dataset' | 'list_history_datasets' | 'read_history_dataset'
  | 'freeze_history_dataset' | 'freeze_csv_dataset' | 'get_run_comparison'
  | 'create_comparison_page';

export function invokeResearch<T>(method: ResearchMethod, args: Record<string, unknown>) {
  if (!workbenchHost) return Promise.reject(new Error('请在桌面 App 使用本地回测存档。'));
  return workbenchHost.core.invoke<T>('research_call', { method, args });
}
