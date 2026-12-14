import type { IChartApi, IPaneApi, Time } from 'lightweight-charts';

type Pane = IPaneApi<Time>;

export interface IndicatorPanePreferences {
  order: string[];
  collapsed: string[];
}

const titleHeight = 32;
const minimumPaneHeight = 2;
const separatorHeight = 1;

function scriptIds(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))];
}

export function readIndicatorPanePreferences(value: unknown): IndicatorPanePreferences {
  const record = value && typeof value === 'object' ? value as Partial<IndicatorPanePreferences> : {};
  return { order: scriptIds(record.order), collapsed: scriptIds(record.collapsed) };
}

export function createIndicatorPaneLayout(chart: IChartApi, host: HTMLElement, onChange: (preferencesChanged: boolean) => void) {
  const element = chart.chartElement();
  const window = host.ownerDocument.defaultView;
  const scale = chart.timeScale();
  const scriptFactors = new Map<string, number>();
  const otherFactors = new Map<Pane, number>();
  const markedRows = new Set<HTMLElement>();
  let panes = new Map<string, Pane>();
  let ids = new Map<Pane, string>();
  let order: string[] = [];
  let collapsed = new Set<string>();
  let focused: string | undefined;
  let previousSlots: (string | Pane)[] = [];
  let applied = new Map<Pane, number>();
  let frame: number | undefined;

  function baseFactor(pane: Pane) {
    const id = ids.get(pane);
    return (id === undefined ? otherFactors.get(pane) : scriptFactors.get(id)) ?? pane.getStretchFactor();
  }

  function rememberFactor(pane: Pane, factor: number) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const id = ids.get(pane);
    if (id === undefined) otherFactors.set(pane, factor);
    else scriptFactors.set(id, factor);
  }

  function isCollapsed(pane: Pane) {
    const id = ids.get(pane);
    return id !== undefined && collapsed.has(id);
  }

  function focusedPane() {
    return focused === undefined ? undefined : panes.get(focused);
  }

  function isSuppressed(pane: Pane) {
    const selected = focusedPane();
    return selected !== undefined && selected !== pane;
  }

  function recordResizes(all: readonly Pane[]) {
    if (focusedPane()) return;
    if (!applied.size) {
      for (const pane of all) rememberFactor(pane, pane.getStretchFactor());
      return;
    }
    const resized = all.filter((pane) => applied.has(pane) && !isCollapsed(pane));
    if (!resized.some((pane) => Math.abs(pane.getStretchFactor() - applied.get(pane)!) > 1e-6)) return;
    const original = resized.reduce((sum, pane) => sum + baseFactor(pane), 0);
    const current = resized.reduce((sum, pane) => sum + pane.getStretchFactor(), 0);
    for (const pane of resized) rememberFactor(pane, pane.getStretchFactor() * original / current);
  }

  function markRows(all: readonly Pane[]) {
    if (!focusedPane()) delete element.dataset.indicatorPaneFocus;
    else element.dataset.indicatorPaneFocus = 'true';
    const next = new Set<HTMLElement>();
    for (const pane of all) {
      const mode = isSuppressed(pane) ? 'suppressed' : !focusedPane() && isCollapsed(pane) ? 'collapsed' : undefined;
      if (!mode) continue;
      const row = pane.getHTMLElement();
      if (!row) continue;
      row.dataset.indicatorPaneLayout = mode;
      next.add(row);
    }
    for (const row of markedRows) if (!next.has(row)) delete row.dataset.indicatorPaneLayout;
    markedRows.clear();
    for (const row of next) markedRows.add(row);
  }

  function layout() {
    const all = chart.panes();
    for (const pane of otherFactors.keys()) if (!all.includes(pane)) otherFactors.delete(pane);
    for (const pane of all) rememberFactor(pane, baseFactor(pane));
    markRows(all);
    const available = element.clientHeight - scale.height() - separatorHeight * (all.length - 1);
    const selected = focusedPane();
    const strips = selected ? [] : all.filter(isCollapsed);
    const constrained = Boolean(selected) || strips.length > 0;
    if (constrained && available <= 0) return;
    const stripHeight = Math.max(minimumPaneHeight, Math.min(titleHeight, Math.floor(available / (strips.length + 1))));
    const expandedHeight = available - strips.length * stripHeight;
    const expandedFactor = all.reduce((sum, pane) => sum + (isCollapsed(pane) ? 0 : baseFactor(pane)), 0);
    const next = new Map<Pane, number>();
    for (const pane of all) {
      let factor = baseFactor(pane);
      if (selected) {
        factor = pane !== selected ? minimumPaneHeight : Math.max(minimumPaneHeight, available - minimumPaneHeight * (all.length - 1));
      } else if (strips.length) {
        factor = isCollapsed(pane) ? stripHeight : Math.max(minimumPaneHeight, expandedHeight * factor / expandedFactor);
      }
      if (Math.abs(pane.getStretchFactor() - factor) > 1e-6) pane.setStretchFactor(factor);
      if (constrained) next.set(pane, factor);
    }
    applied = next;
  }

  function schedule() {
    if (!window || frame !== undefined) return;
    frame = window.requestAnimationFrame(() => {
      frame = undefined;
      recordResizes(chart.panes());
      layout();
    });
  }

  const resize = new ResizeObserver(schedule);
  resize.observe(host);
  scale.subscribeSizeChange(schedule);
  const mutation = new MutationObserver(schedule);
  const table = element.querySelector('table');
  if (table) mutation.observe(table, { childList: true });

  function activeOrder() {
    return order.filter((id) => panes.has(id));
  }

  function applyOrder() {
    const sorted = activeOrder().map((id) => panes.get(id)!);
    const slots = sorted.map((pane) => pane.paneIndex()).sort((a, b) => a - b);
    // Swap only indicator slots, including when a comparison pane lies between them.
    for (const [position, pane] of sorted.entries()) {
      if (pane.paneIndex() !== slots[position]) chart.swapPanes(pane.paneIndex(), slots[position]);
    }
  }

  function beforeRender() {
    const current = chart.panes();
    recordResizes(current);
    if (panes.size && !previousSlots.length) previousSlots = current.map((pane) => ids.get(pane) ?? pane);
  }

  function restoreSlots() {
    const current = chart.panes();
    const live = new Set(current);
    const retained = new Set<Pane>();
    for (const slot of previousSlots) {
      const pane = typeof slot === 'string' ? panes.get(slot) : slot;
      if (pane && live.has(pane)) retained.add(pane);
    }
    // Existing comparison panes keep their positions relative to a recreated indicator.
    const desired = [...retained, ...current.filter((pane) => !retained.has(pane))];
    for (const [index, pane] of desired.entries()) {
      if (pane.paneIndex() !== index) chart.swapPanes(pane.paneIndex(), index);
    }
  }

  function setPanes(updated: ReadonlyMap<string, Pane>, pendingIndicators = false) {
    panes = new Map(updated);
    ids = new Map([...panes].map(([id, pane]) => [pane, id]));
    // Partial results arrive in worker completion order. Only commit pane
    // ordering once the full set of visible scripts has settled.
    if (!pendingIndicators) order = [...new Set([...order, ...panes.keys()])];
    // During script recomputation the price pane must remain visible until the selected indicator returns.
    if (!pendingIndicators && !focusedPane()) focused = undefined;
    if (previousSlots.length) restoreSlots();
    if (!pendingIndicators) previousSlots = [];
    applyOrder();
    layout();
  }

  function state(id: string) {
    const active = activeOrder();
    const index = active.indexOf(id);
    const canMove = !focusedPane();
    return {
      collapsed: focused !== id && collapsed.has(id), focused: focused === id && index >= 0,
      disabled: !canMove && focused !== id,
      canMoveUp: canMove && index > 0,
      canMoveDown: canMove && index >= 0 && index < active.length - 1,
    };
  }

  function move(id: string, direction: -1 | 1) {
    if (focusedPane()) return;
    const active = activeOrder();
    const index = active.indexOf(id);
    const neighbor = index >= 0 ? active[index + direction] : undefined;
    if (neighbor === undefined) return;
    beforeRender();
    const from = order.indexOf(id);
    const to = order.indexOf(neighbor);
    [order[from], order[to]] = [order[to], order[from]];
    applyOrder();
    layout();
    onChange(true);
  }

  function toggleCollapsed(id: string) {
    if (!panes.has(id) || focusedPane()) return;
    beforeRender();
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    layout();
    onChange(true);
  }

  function restoreFocus() {
    if (focused === undefined) return false;
    focused = undefined;
    layout();
    onChange(false);
    return true;
  }

  function toggleFocused(id: string) {
    if (!panes.has(id)) return;
    if (focused === id) {
      restoreFocus();
      return;
    }
    beforeRender();
    focused = id;
    layout();
    onChange(false);
  }

  function snapshot(): IndicatorPanePreferences {
    return { order: [...order], collapsed: [...collapsed] };
  }

  function restore(preferences: IndicatorPanePreferences) {
    beforeRender();
    const next = readIndicatorPanePreferences(preferences);
    order = [...new Set([...next.order, ...panes.keys()])];
    collapsed = new Set(next.collapsed);
    focused = undefined;
    applyOrder();
    layout();
  }

  function destroy() {
    if (frame !== undefined) window?.cancelAnimationFrame(frame);
    scale.unsubscribeSizeChange(schedule);
    resize.disconnect();
    mutation.disconnect();
    delete element.dataset.indicatorPaneFocus;
    for (const row of markedRows) delete row.dataset.indicatorPaneLayout;
  }

  return { beforeRender, setPanes, state, list: () => activeOrder().map(id => ({ pane_id: id, ...state(id) })), isSuppressed, move, toggleCollapsed, toggleFocused, restoreFocus, snapshot, restore, destroy };
}
