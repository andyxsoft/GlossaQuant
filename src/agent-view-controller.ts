import { chartPositions, createViewHistory, viewError, type ViewAction, type ViewEffect, type ViewRequest } from './agent-views';
import { browserScreen } from './browser-screen';
import type { createMultiChartWorkspace } from './multi-chart-workspace';
import type { createWorkspaceLayout } from './workspace-layout';
import type { createIndependentBacktest } from './backtest-workspace';
import type { AgentChartSlot } from './agent-workspace';

type Report = ReturnType<typeof createIndependentBacktest>;
type Chart = { slot: AgentChartSlot; symbol: string; period: string; trade_sessions: string; data_ready: boolean;
  scripts: { instance_id: string; name: string; visible: boolean }[] };
type ViewPorts = {
  grid: ReturnType<typeof createMultiChartWorkspace>;
  panels: ReturnType<typeof createWorkspaceLayout>;
  report: { current(): Report | undefined; ready(): Promise<Report> };
  origin: HTMLElement;
  charts(): Chart[];
  context(allowed?: HTMLDialogElement): { mode: string; archive?: { symbol?: string; period?: string; name: string } | null; run_id: string | null; snapshot_id: string | null; report_id: string | null;
    report_slot: AgentChartSlot; locked: boolean; running: boolean; strategy_revision?: string };
};

export function createAgentViewController({ grid, panels, report, origin, charts, context }: ViewPorts) {
  const pageId = crypto.randomUUID();
  const getFull = () => report.current()?.isOpen() ? report.current()!.viewState() : null;
  const positions = () => {
    const state = grid.viewState();
    return chartPositions(state.mode, state.slots.length, matchMedia('(max-width: 1110px)').matches);
  };
  function describeCharts() {
    const state = grid.viewState();
    const places = positions();
    return charts().map((chart, i) => {
      const widget = grid.chartForSlot(chart.slot);
      const range = widget?.chart.timeScale().getVisibleRange();
      return { ...chart, visible_range: range ? { from: range.from, to: range.to } : null, position: places[i], displayed: !getFull() && !state.suspended
          && (state.focused == null || chart.slot === state.focused),
        panes: widget?.agentPanes.list().map(pane => ({ ...pane, instance_id: pane.pane_id,
          name: chart.scripts.find(script => script.instance_id === pane.pane_id)?.name ?? null })) ?? [] };
    });
  }
  function chartIdentity() {
    return JSON.stringify([context().mode, context().run_id, grid.viewState().mode,
      describeCharts().map(c => [c.slot, c.position, c.symbol, c.period, c.trade_sessions])]);
  }
  function state(allowed?: HTMLDialogElement) {
    const { locked: transitioning, ...layout } = grid.viewState();
    const { strategy_revision, ...details } = context(allowed);
    const full = getFull();
    const panel = panels.panelState();
    const locked = details.locked || details.running || transitioning || panel.resizing || Boolean(full?.editing || full?.busy);
    return { ...details, locked, layout, active_slot: grid.activeSlot(), charts: describeCharts(),
      panels: { ...panel, visible: !full, watchlist: !layout.suspended && panel.watchlist,
        indicators: !layout.suspended && panel.indicators }, full_report: full,
      supported_actions: ['layout','link','panel','focus','pane','report','range','restore',...(browserScreen?['window']:[])],
      available: { window: Boolean(browserScreen), system_fullscreen: false, report: Boolean(full?.run_id || details.report_id),
        chart: !full && !layout.suspended && !locked, focus: !full && !layout.suspended && !locked && layout.slots.length > 1,
        panels: !locked && !full && !layout.suspended } };
  }
  const history = createViewHistory(pageId, () => {
    const current = state();
    const { busy, ...full } = current.full_report ?? { busy: false };
    return [current.mode, current.run_id, current.report_slot, current.report_id, context().strategy_revision, full,
      current.layout, current.active_slot, current.charts.map(({ data_ready, visible_range, ...chart }) => chart), current.panels];
  });
  function read() {
    return { ...history.describe(), screen: browserScreen ?? null, foreground: document.hasFocus(), focused_panel: panels.focusedPanel(), ...state() };
  }
  function checkUnlocked(allowed?: HTMLDialogElement) {
    if (state(allowed).locked) viewError('视图正忙，请结束对话框、绘图、编辑或回放后再试。', 'workspace_locked');
  }
  function change(action: ViewAction): ViewEffect {
    const layout = grid.viewState();
    const full = getFull();
    if (action.kind === 'report') {
      const workspace = report.current()!;
      const before = context();
      if (!full && !before.report_id) viewError('没有可最大化的回测，未启动新运行。');
      const previous = workspace.viewState();
      if (previous.editing || (!full && (previous.changed || previous.busy))) {
        viewError('独立回测中有编辑或正在运行，请先处理该工作区。', 'workspace_locked');
      }
      if (full && !previous.run_id) viewError('当前全页没有可切换的报告。');
      if (full && (!action.tab || previous.tab === action.tab)) return { unchanged: true };
      if (!full) workspace.maximize(origin);
      const next = workspace.viewState();
      if (!next.run_id || (!full && next.run_id !== before.report_id)) {
        if (!full) workspace.close();
        viewError('当前报告上下文已改变，未显示目标报告。', 'view_changed');
      }
      if (action.tab) workspace.choosePane(action.tab);
      const after = workspace.viewState();
      return {
        valid: () => {
          const active = workspace.viewState();
          return active.open && active.run_id === after.run_id && active.tab === after.tab && !active.editing;
        },
        undo: () => { if (full) workspace.choosePane(previous.tab); else workspace.close(); },
      };
    }
    if (layout.suspended || full) viewError('请先还原全页或返回工作图。', 'workspace_locked');
    if (action.kind === 'panel') {
      const { panel, visible, position, fraction } = action;
      const prior = JSON.stringify(panels.panelState());
      const undo = panels.temporaryPanel(panel, visible, position, fraction);
      const after = panels.panelState();
      const next = JSON.stringify(after);
      const size = panel === 'pine' || (panel === 'backtest' && after.position === 'bottom') ? 'dock'
        : panel === 'watchlist' ? 'watchlist' : panel === 'indicators' ? 'indicator' : 'report';
      const limited = visible && panel === 'backtest' && after.placement === 'stacked' ? '当前宽度不足，报告已纵向停靠。'
        : fraction && Math.abs(after.sizes[size] - fraction * (size === 'dock' ? innerHeight : innerWidth)) > 12
          ? '实际尺寸受窗口和面板上下限约束。' : undefined;
      if (prior === next) { undo(); return { unchanged: true, limited }; }
      return { undo, limited, valid: () => !getFull() && !grid.viewState().suspended && JSON.stringify(panels.panelState()) === next };
    }
    if (action.kind === 'layout' || action.kind === 'link') {
      if (layout.focused !== null) viewError('请先还原单图聚焦。', 'workspace_locked');
      if (action.kind === 'layout') {
        if (layout.mode === action.mode && (action.mode !== 'grid' || layout.slots.length === 4)) return { unchanged: true };
        grid.agentLayout(action.mode);
      } else {
        for (const key of ['symbol','period','crosshair','range'] as const) {
          const value = action[key];
          if (typeof value === 'boolean' && !grid.agentLink(key, value)) viewError('该视图暂不可更改联动。', 'workspace_locked');
        }
      }
      history.reset();
      return {};
    }
    const { slot } = action;
    if (!layout.slots.includes(slot)) viewError('图槽不在当前布局。');
    const identity = chartIdentity();
    const same = () => !getFull() && chartIdentity() === identity;
    if (action.kind === 'focus') {
      if (layout.focused === slot || layout.slots.length === 1) return { unchanged: true };
      if (!grid.focusSlot(slot)) viewError('无法聚焦指定图槽。');
      return { valid: () => same() && grid.viewState().focused === slot, undo: () => { grid.focusSlot(layout.focused); } };
    }
    if (layout.focused !== null && layout.focused !== slot) viewError('目标图当前不可见。');
    const chart = grid.chartForSlot(slot);
    if (!chart) viewError('请等候目标图行情加载。');
    if (action.kind === 'range') {
      const scale = chart.chart.timeScale();
      const prior = scale.getVisibleLogicalRange();
      const prices = chart.priceSeries.data();
      const bars = prices.length;
      if (!bars || !prior) viewError('没有可用的价格数据。');
      if (layout.sync.range && layout.focused === null && layout.slots.length > 1) {
        viewError('时间范围正在联动，请先聚焦指定图或明确解除联动。', 'workspace_locked');
      }
      const count = Math.min(bars, action.bars);
      const end = scale.timeToIndex(prices.at(-1)!.time);
      const start = scale.timeToIndex(prices[bars - count].time);
      if (end === null || start === null) viewError('价格时点不在当前图上。');
      scale.setVisibleLogicalRange({ from: start, to: end + 0.01 });
      return { undo: () => scale.setVisibleLogicalRange(prior), limited: count < action.bars ? '样本不足，仅显示当前全部价格。' : undefined,
        valid: () => {
          const actual = scale.getVisibleLogicalRange();
          return same() && chart === grid.chartForSlot(slot) && actual != null
            && Math.abs(actual.from - start) < 1 && Math.abs(actual.to - end) < 1;
        } };
    }
    const panes = chart.agentPanes;
    const readPane = () => panes.list().find(p => p.pane_id === action.pane_id);
    const pane = readPane();
    if (!pane || pane.disabled) viewError('请选择实际存在且可用的独立指标窗格。');
    const focus = action.state === 'focused';
    if (!focus && pane.focused) viewError('请先还原聚焦窗格。');
    if (focus ? pane.focused : pane.collapsed === (action.state === 'collapsed')) return { unchanged: true };
    const toggle = () => focus ? panes.focus(action.pane_id) : panes.collapse(action.pane_id);
    toggle();
    const changed = JSON.stringify(readPane());
    return { undo: toggle, valid: () => same() && chart === grid.chartForSlot(slot) && JSON.stringify(readPane()) === changed };
  }
  async function execute(request: Extract<ViewRequest, { method: 'set_workbench_view' | 'restore_workbench_view' }>, check: () => Promise<void>) {
    if (request.method === 'set_workbench_view' && request.args.action.kind === 'report') await report.ready();
    await check();
    checkUnlocked();
    const result = history.apply(request.args, () => request.method === 'set_workbench_view'
      ? change(request.args.action) : history.restore(request.args.restore_id, request.args.scope));
    // Let the canvas commit scale and focus changes before reporting the effective state.
    if (document.visibilityState === 'visible') await Promise.race([
      new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      new Promise<void>(resolve => setTimeout(resolve, 160)),
    ]);
    return { ...result, request_id: request.args.request_id, ...read() };
  }
  return { read, execute, guard: history.guard, checkUnlocked, reset: history.revoke, pageId };
}
