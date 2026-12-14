import {readProjects,showProject} from './project-bridge';
import type { createAgentActions } from './agent-actions';
import { agentMarketDefaults, checkListing, prepareAgentSample } from './agent-market';
import type { createAgentQueries } from './agent-queries';
import type { createAgentScripts } from './agent-scripts';
import type { createAgentViewController } from './agent-view-controller';
import { openAgentWindow, screenStatus } from './agent-windows';
import { AgentOperationError, type AgentRequest, type AgentChartSlot } from './agent-workspace';
import { supportsMarketData } from './market-data-gateway';
import { marketSelection as makeMarketSelection } from './market-selection';
import type { createMultiChartWorkspace } from './multi-chart-workspace';
import { invokeResearch } from './research-client';
import type { StoredRun } from './research-workspace';

interface WorkspacePorts {
  agentViews: Pick<ReturnType<typeof createAgentViewController>, 'guard' | 'read' | 'execute' | 'checkUnlocked'>;
  agentActions: ReturnType<typeof createAgentActions>;
  query: ReturnType<typeof createAgentQueries>;
  scripts: ReturnType<typeof createAgentScripts>;
  multiChart: Pick<ReturnType<typeof createMultiChartWorkspace>, 'quickActions' | 'setChartMarket'>;
  workspace(): { mode: string; active_slot: AgentChartSlot; run_id: string | null };
  agentCharts(): { slot: AgentChartSlot; symbol: string }[];
  agentBacktestDefaults(): ReturnType<typeof agentMarketDefaults>;
  isFullReportOpen(): boolean;
  currentRunId(): string | undefined;
  checkAgentWorkspace(allowArchive?: boolean): void;
  leaveStoredRun(): void;
  openStoredRun(run: StoredRun): void;
  exclusively<T>(work: () => Promise<T>): Promise<T>;
}

// Read mutable state through the owning workspace. Commands must recheck the
// active page and grant after asynchronous work, before committing to the UI.
export function createAgentDispatcher({ agentViews, agentActions, query, scripts, multiChart, workspace, agentCharts,
  agentBacktestDefaults, isFullReportOpen, currentRunId, checkAgentWorkspace, leaveStoredRun, openStoredRun, exclusively
}: WorkspacePorts) {
  return async function handleAgentRequest(request: AgentRequest, check: () => Promise<void>) {
    if (request.method === 'set_chart_market' || request.method === 'set_chart_script'
      || request.method === 'open_run' || request.method === 'return_to_chart') {
      agentViews.guard(request.args.target);
      if (isFullReportOpen()) throw new AgentOperationError('workspace_locked', '请先还原全页回测。');
    }
    switch (request.method) {
      case 'preview_watchlist_change':
      case 'apply_watchlist_change':
      case 'start_screener':
      case 'get_screener_scan':
      case 'cancel_screener':
      case 'prepare_alert':
      case 'get_alert_request':
        return agentActions(request, check);
      case 'get_project_context':
        agentViews.guard(request.args.target);
        return readProjects();
      case 'open_project':
        return showProject(request.args,check,(dialog)=>{
          agentViews.guard(request.args.target);
          agentViews.checkUnlocked(dialog);
        });
      case 'get_workbench_views':
        return { ...await screenStatus(request.args.request_id), ...agentViews.read() };
      case 'set_workbench_view':
      case 'restore_workbench_view':
        return agentViews.execute(request, check);
      case 'open_workbench_window':
        agentViews.guard(request.args);
        agentViews.checkUnlocked();
        return openAgentWindow(request.args, check);
      case 'get_chart_workspace':
        return workspace();
      case 'resolve_market_symbol':
      case 'list_watchlist_scopes':
      case 'read_watchlist':
      case 'read_screener_result':
      case 'list_observations':
        return query(request, check);
      case 'list_pine_scripts':
      case 'get_pine_script':
      case 'save_pine_indicator':
      case 'set_chart_script':
      case 'import_tradingview_script':
        return scripts(request, check);
      case 'prepare_market_sample':
        checkAgentWorkspace(true);
        agentViews.guard(request.args.target);
        return prepareAgentSample(request.args, async () => { await check(); agentViews.guard(request.args.target); }, agentBacktestDefaults());
      case 'return_to_chart':
        checkAgentWorkspace(true);
        if (currentRunId() !== request.args.run_id) throw new AgentOperationError('archive_changed', '当前报告已变化，请重新读取工作区。');
        leaveStoredRun();
        return { mode: 'working', charts: agentCharts() };
      case 'set_chart_market': {
        checkAgentWorkspace();
        checkListing(request.args);
        const { slot, symbol, period, trade_sessions, expected_symbol } = request.args;
        if (expected_symbol && agentCharts().find(chart => chart.slot === slot)?.symbol !== expected_symbol) {
          throw new AgentOperationError('chart_changed', '图槽标的已变化，请重新读取 get_chart_workspace。');
        }
        if (!supportsMarketData('sync_market')) {
          throw new AgentOperationError('market_unavailable', '当前来源不支持实时切图，请使用长桥或在授权窗口运行所选来源的历史回测。');
        }
        const selection = makeMarketSelection(symbol, period, trade_sessions ?? 'intraday');
        if (trade_sessions === 'all' && selection.tradeSessions !== 'all') {
          throw new AgentOperationError('invalid_market_session', '仅美股盘中周期支持全时段行情。');
        }
        const secondary = slot === 0 ? undefined : multiChart.quickActions(slot);
        if (secondary && !secondary.canRun('symbol')) throw new AgentOperationError('chart_unavailable', '目标副图当前不可修改。');
        if (secondary && agentCharts()[0].symbol === 'DEMO') {
          throw new AgentOperationError('market_not_ready', '请先把主图从演示行情切换到市场标的。');
        }
        const changed = multiChart.setChartMarket(slot, selection);
        if (!changed) throw new AgentOperationError('chart_unavailable', '找不到可用目标图槽。');
        return { status: 'submitted', charts: changed.map(({ slot, selection }) => ({ slot, symbol: selection.symbol,
          period: selection.period, trade_sessions: selection.tradeSessions ?? 'intraday' })) };
      }
      case 'open_run':
        checkAgentWorkspace(true);
        return exclusively(async () => {
          const run = await invokeResearch<StoredRun>('get_stored_run', { run_id: request.args.run_id });
          await check();
          agentViews.guard(request.args.target);
          openStoredRun(run);
          return { run_id: run.id, snapshot_id: run.snapshot_id };
        });
      default: {
        request satisfies never;
        throw new AgentOperationError('unsupported_method', '不支持的工作台请求。');
      }
    }
  };
}
