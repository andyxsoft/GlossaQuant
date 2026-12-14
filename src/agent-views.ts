import { AgentOperationError, type AgentChartSlot } from './agent-workspace';
import type { ChartLayoutMode } from './multi-chart-layout';
import type { BacktestPosition } from './workspace-layout';

export type ViewTarget = { page_id: string; expected_view_revision: number };
export type Panel = 'watchlist' | 'indicators' | 'pine' | 'backtest';
export type ViewAction =
  | { kind: 'focus'; slot: AgentChartSlot }
  | { kind: 'pane'; slot: AgentChartSlot; pane_id: string; state: 'focused' | 'collapsed' | 'expanded' }
  | { kind: 'layout'; mode: ChartLayoutMode }
  | { kind: 'link'; symbol?: boolean; period?: boolean; range?: boolean; crosshair?: boolean }
  | { kind: 'panel'; panel: Panel; visible: boolean; position?: BacktestPosition; fraction?: number }
  | { kind: 'report'; tab?: 'performance' | 'trades' | 'details' }
  | { kind: 'range'; slot: AgentChartSlot; bars: number };

export type ViewCommand = ViewTarget & { request_id: string };
export type ViewRequest =
  | { method: 'get_workbench_views'; args: { request_id?: string } }
  | { method: 'open_workbench_window'; args: ViewCommand & { screen: number | 'next' } }
  | { method: 'set_workbench_view'; args: ViewCommand & { action: ViewAction } }
  | { method: 'restore_workbench_view'; args: ViewCommand & { restore_id: string; scope?: 'last' | 'session' } };

export function chartPositions(mode: ChartLayoutMode, count: number, stacked: boolean) {
  if (count === 1) return ['only'];
  if (stacked || mode === 'rows') return count === 2 ? ['top', 'bottom']
    : count === 3 ? ['top', 'middle', 'bottom'] : ['top', 'upper_middle', 'lower_middle', 'bottom'];
  if (mode === 'columns') return ['left', 'right'];
  return count === 3 ? ['left', 'top_right', 'bottom_right'] : ['top_left', 'top_right', 'bottom_left', 'bottom_right'];
}

export function viewError(message: string, code = 'target_unavailable'): never {
  throw new AgentOperationError(code, message);
}

export type ViewEffect = { undo?: () => void; valid?: () => boolean; limited?: string; unchanged?: boolean };
type Frame = { id: string; undo: () => void; valid: () => boolean };

// Restore only presentation owned by this page. Never store a market dataset or Pine source here.
export function createViewHistory(pageId: string, identity: () => unknown) {
  const frames: Frame[] = [];
  const receipts = new Map<string, { key: string; status: string; limited?: string }>();
  let version = 0;
  let prior = '';
  function revision() {
    const value = JSON.stringify(identity());
    if (value !== prior) { prior = value; version++; }
    return version;
  }
  function guard(target: ViewTarget | null | undefined) {
    if (target && (target.page_id !== pageId || target.expected_view_revision !== revision())) {
      viewError('目标页面或视图已改变。请重新读取 get_workbench_views。', 'view_changed');
    }
  }
  function describe() {
    const top = frames.at(-1);
    return { page_id: pageId, view_revision: revision(), restore_id: top && top.valid() ? top.id : null,
      restore_depth: frames.length, restore_conflict: Boolean(top && !top.valid()) };
  }
  function apply(args: ViewCommand, run: () => ViewEffect) {
    const key = JSON.stringify(args);
    const receipt = receipts.get(args.request_id);
    if (receipt) {
      if (receipt.key !== key) viewError('该请求号已用于另一操作。', 'request_conflict');
      return { status: 'replayed', original_status: receipt.status, limited: receipt.limited };
    }
    guard(args);
    const effect = run();
    if (effect.undo) {
      if (frames.length >= 24) frames.shift();
      frames.push({ id: crypto.randomUUID(), undo: effect.undo, valid: effect.valid ?? (() => true) });
    }
    if (!effect.unchanged) { version++; prior = JSON.stringify(identity()); }
    const status = effect.limited ? 'limited' : effect.unchanged ? 'unchanged' : 'applied';
    receipts.set(args.request_id, { key, status, limited: effect.limited });
    if (receipts.size > 128) receipts.delete(receipts.keys().next().value!);
    return { status, limited: effect.limited };
  }
  function restore(id: string, scope?: string): ViewEffect {
    if (frames.at(-1)?.id !== id) viewError('还原层已变化，先读取当前视图。', 'view_changed');
    let count = 0;
    do {
      const top = frames.at(-1)!;
      if (!top.valid()) {
        if (count) return { limited: '已还原可用层。用户已修改更早的视图，停止还原。' };
        viewError('原视图已被手动改变，无法覆盖。', 'view_changed');
      }
      top.undo();
      frames.pop();
      count++;
    } while (scope === 'session' && frames.length);
    return {};
  }
  return { guard, describe, apply, restore, reset: () => { frames.length = 0; }, revoke: () => { frames.length = 0; receipts.clear(); version++; } };
}
