import { workspaceStorage } from './workspace-storage';
import { readChartStyle, type ChartStyle } from './chart';
import { readChartDisplayPreferences, type ChartDisplayPreferences } from './chart-display-preferences';
import { readChartPriceScale, type ChartPriceScaleSettings } from './chart-price-scale';
import { readComparisonSettings, type ComparisonSettings } from './comparison';
import type { ChartTimeAxes } from './exchange-time';
import { getLocale, onLocaleChange, t, translateChrome } from './i18n';
import { readIndicatorPanePreferences, type IndicatorPanePreferences } from './indicator-pane-layout';
import { marketPeriodLabel, marketSelection, type MarketSelection } from './market-feed';
import { readMultiChartLayout, type MultiChartLayout } from './multi-chart-layout';
import type { PeerComparisonSnapshot } from './multi-chart';
import { readWorkspaceScripts, type WorkspaceScript } from './script-configuration';
import { readPanelLayout, type PanelLayout } from './workspace-layout';
import './workspace-profiles.css';

export interface ChartPresentation {
  style: ChartStyle;
  displayPreferences: ChartDisplayPreferences;
  priceScale: ChartPriceScaleSettings;
  indicatorPanes: IndicatorPanePreferences;
  candleDetails: boolean;
  tradeMarkers: boolean;
  timeAxes: ChartTimeAxes;
}
export interface WorkspaceSnapshot {
  feed: { kind: 'market'; selection: MarketSelection } | { kind: 'demo'; interval: 300 | 3600 };
  chart: ChartPresentation;
  panels: PanelLayout;
  comparison: ComparisonSettings;
  comparisonSymbol?: string;
  multiChart?: MultiChartLayout;
  peerComparisons?: PeerComparisonSnapshot[];
  scripts: WorkspaceScript[];
  selectedId: string;
}

interface WorkspaceProfile { id: string; name: string; snapshot: WorkspaceSnapshot }

const storageKey = 'local-indicator-workbench.profiles.v1';
const limit = 24;

export function readChartPresentation(value: unknown, fallbackAxes: ChartTimeAxes): ChartPresentation {
  const chart = value && typeof value === 'object' ? value as Partial<ChartPresentation> & { logScale?: boolean } : {};
  const axes = chart.timeAxes;
  return {
    style: readChartStyle(chart.style),
    displayPreferences: readChartDisplayPreferences(chart.displayPreferences),
    priceScale: readChartPriceScale(chart.priceScale ?? (chart.logScale === true ? { mode: 'logarithmic' } : undefined)),
    indicatorPanes: readIndicatorPanePreferences(chart.indicatorPanes),
    candleDetails: chart.candleDetails === true,
    tradeMarkers: chart.tradeMarkers === true,
    timeAxes: typeof axes?.local === 'boolean' && typeof axes.beijing === 'boolean' && (axes.local || axes.beijing)
      ? { local: axes.local, beijing: axes.beijing } : fallbackAxes,
  };
}

function readSnapshot(value: unknown): WorkspaceSnapshot | undefined {
  if (!value || typeof value !== 'object') return;
  const saved = value as Partial<WorkspaceSnapshot>;
  let feed = saved.feed;
  if (feed?.kind === 'market') {
    const { selection } = feed;
    if (!selection || typeof selection.symbol !== 'string' || typeof selection.period !== 'string') return;
    try {
      const sessions = selection.tradeSessions === 'all' ? 'all' : 'intraday';
      feed = { kind: 'market', selection: marketSelection(selection.symbol, selection.period, sessions) };
    } catch { return; }
  } else if (feed?.kind !== 'demo' || (feed.interval !== 300 && feed.interval !== 3600)) return;
  const scripts = readWorkspaceScripts(saved.scripts);
  if (!scripts) return;
  const multiChart = readMultiChartLayout(saved.multiChart);
  const comparisons = Array.isArray(saved.peerComparisons) ? saved.peerComparisons : [];
  const peerComparisons = multiChart.activeSlots.flatMap((slot) => {
    const symbol = multiChart.slots[slot - 1]?.symbol;
    const match = comparisons.find((entry) => entry?.slot === slot && entry.symbol === symbol);
    return match && symbol && symbol !== 'DEMO' ? [{ slot, symbol, settings: readComparisonSettings(match.settings) }] : [];
  });
  return { feed, scripts, selectedId: scripts.find((script) => script.id === saved.selectedId)?.id ?? '',
    chart: readChartPresentation(saved.chart, { local: true, beijing: false }), panels: readPanelLayout(saved.panels),
    comparison: readComparisonSettings(saved.comparison),
    comparisonSymbol: feed.kind === 'market' && saved.comparisonSymbol === feed.selection.symbol ? saved.comparisonSymbol : undefined,
    multiChart, peerComparisons };
}

function load() {
  const result: { profiles: WorkspaceProfile[]; previous?: WorkspaceSnapshot } = { profiles: [] };
  try {
    const saved = JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null');
    if (!Array.isArray(saved?.profiles)) return result;
    const ids = new Set<string>();
    for (const entry of saved.profiles) {
      if (typeof entry?.id !== 'string' || ids.has(entry.id) || typeof entry.name !== 'string' || !entry.name.trim()) continue;
      const snapshot = readSnapshot(entry.snapshot);
      if (!snapshot) continue;
      ids.add(entry.id);
      result.profiles.push({ id: entry.id, name: entry.name.slice(0, 48), snapshot });
      if (result.profiles.length >= limit) break;
    }
    result.previous = readSnapshot(saved.previous);
  } catch { /* Invalid saved layouts leave the currently open chart available. */ }
  return result;
}

function sampleLabel({ feed }: WorkspaceSnapshot) {
  if (feed.kind === 'demo') return t(feed.interval === 300 ? '5 分钟演示' : '小时演示');
  return `${feed.selection.symbol} · ${t(marketPeriodLabel(feed.selection.period))}`;
}

export function createWorkspaceProfiles(
  launch: HTMLButtonElement,
  options: { capture: () => WorkspaceSnapshot | undefined; apply: (next: WorkspaceSnapshot) => Promise<void>; locked: () => boolean },
) {
  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-profiles';
  dialog.setAttribute('aria-labelledby', 'workspace-profiles-title');
  dialog.innerHTML = `<header><h2 id="workspace-profiles-title" data-i18n>已保存的图表布局</h2>
      <button type="button" class="button subtle" data-close>关闭</button></header>
    <form><label for="workspace-profile-name">布局名称</label><div class="workspace-profile-name">
      <input id="workspace-profile-name" type="text" required maxlength="48" placeholder="例如 港股短线" autocomplete="off" />
      <button type="submit" class="button primary" data-save>保存当前图表</button>
      <button type="button" class="button subtle" data-cancel hidden>取消</button></div></form>
    <p class="meta" data-i18n>保存标的、周期、图表显示、指标与参数、对比标的和面板位置。</p>
    <ul class="workspace-profile-list"></ul>
    <div class="workspace-profile-actions">
      <button type="button" class="button subtle" data-revert hidden>切回上一个工作图</button>
      <button type="button" class="button subtle" data-undo-delete hidden>撤销删除</button>
    </div><p class="meta" role="status" data-status></p>`;
  document.body.append(dialog);
  const control = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const close = control<HTMLButtonElement>('[data-close]');
  const form = control<HTMLFormElement>('form');
  const name = control<HTMLInputElement>('input');
  const list = control<HTMLUListElement>('ul');
  const save = control<HTMLButtonElement>('[data-save]');
  const cancel = control<HTMLButtonElement>('[data-cancel]');
  const revert = control<HTMLButtonElement>('[data-revert]');
  const undoDelete = control<HTMLButtonElement>('[data-undo-delete]');
  const status = control<HTMLElement>('[data-status]');
  let { profiles, previous } = load();
  let deleted: { profile: WorkspaceProfile; index: number } | undefined;
  let renaming: string | undefined;
  let working = false;
  let error = '';

  function write(next: WorkspaceProfile[], undo = previous) {
    workspaceStorage.setItem(storageKey, JSON.stringify({ profiles: next, previous: undo }));
    profiles = next;
    previous = undo;
  }

  function message(text: string) {
    error = text;
    status.textContent = t(text);
  }

  function resetName() {
    name.value = '';
    renaming = undefined;
    cancel.hidden = true;
    save.textContent = '保存当前图表';
  }

  function button(label: string, action: () => void, disabled: boolean) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'button subtle';
    control.textContent = label;
    control.disabled = disabled;
    control.addEventListener('click', action);
    return control;
  }

  function change(operation: () => void) {
    try { operation(); }
    catch { message('无法保存图表布局，请检查本机存储空间。'); }
    render();
  }

  function render() {
    const blocked = working || options.locked();
    const active = document.activeElement;
    const focused = active instanceof HTMLButtonElement && list.contains(active) ? active : undefined;
    save.disabled = revert.disabled = blocked;
    close.disabled = name.disabled = cancel.disabled = undoDelete.disabled = working;
    revert.hidden = !previous;
    undoDelete.hidden = !deleted;
    list.replaceChildren(...profiles.map((profile) => {
      const row = document.createElement('li');
      const description = document.createElement('div');
      const heading = document.createElement('strong');
      const details = document.createElement('span');
      heading.textContent = profile.name;
      heading.dataset.i18nIgnore = '';
      details.className = 'meta';
      details.textContent = `${sampleLabel(profile.snapshot)} · ${t('{count} 个脚本', { count: profile.snapshot.scripts.length })}`;
      description.append(heading, details);
      const open = button('打开布局', () => void apply(profile.snapshot), blocked);
      const rename = button('重命名', () => {
        renaming = profile.id;
        name.value = profile.name;
        save.textContent = '保存名称';
        cancel.hidden = false;
        name.focus();
        name.select();
      }, working);
      const remove = button('删除', () => change(() => {
        const index = profiles.indexOf(profile);
        write(profiles.filter((item) => item.id !== profile.id));
        deleted = { profile, index };
        if (renaming === profile.id) resetName();
      }), working);
      const actions = document.createElement('div');
      actions.className = 'workspace-profile-row-actions';
      for (const [action, control] of [['open', open], ['rename', rename], ['remove', remove]] as const) {
        control.dataset.profileAction = `${profile.id}-${action}`;
        actions.append(control);
      }
      row.append(description, actions);
      return row;
    }));
    if (!profiles.length) {
      const empty = document.createElement('li');
      empty.dataset.i18n = '';
      empty.className = 'meta';
      empty.textContent = '还没有保存的图表布局。';
      list.append(empty);
    }
    if (focused) Array.from(list.querySelectorAll('button')).find((control) => control.dataset.profileAction === focused.dataset.profileAction)?.focus();
    translateChrome(dialog);
  }

  async function apply(snapshot: WorkspaceSnapshot) {
    if (working || options.locked()) return;
    const current = options.capture();
    working = true;
    message('正在切换图表布局…');
    render();
    try {
      await options.apply(snapshot);
      if (current) {
        try { write(profiles, current); }
        catch { previous = current; }
      }
      dialog.close();
      launch.closest('details')?.querySelector('summary')?.focus();
    } catch (failure) {
      message(failure instanceof Error ? failure.message : '暂时无法切换图表布局。');
    } finally {
      working = false;
      if (dialog.open) render();
    }
  }

  launch.addEventListener('click', () => {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    launch.closest('details')?.removeAttribute('open');
    resetName();
    message('');
    render();
    dialog.showModal();
    name.focus();
  });
  close.onclick = () => dialog.close();
  dialog.addEventListener('cancel', (event) => { if (working) event.preventDefault(); });
  dialog.addEventListener('close', () => launch.closest('details')?.querySelector('summary')?.focus());
  cancel.onclick = () => { resetName(); name.focus(); };
  revert.onclick = () => { if (previous) void apply(previous); };
  undoDelete.onclick = () => change(() => {
    if (!deleted) return;
    const restored = [...profiles];
    restored.splice(deleted.index, 0, deleted.profile);
    write(restored);
    deleted = undefined;
  });
  form.onsubmit = (event) => {
    event.preventDefault();
    if (working || options.locked()) return;
    const label = name.value.trim();
    if (!label) return;
    if (profiles.some(({ id, name }) => id !== renaming && name.toLocaleLowerCase(getLocale()) === label.toLocaleLowerCase(getLocale()))) {
      message('已有同名布局，请换一个名称。');
      return;
    }
    if (renaming) change(() => {
      const id = renaming;
      write(profiles.map((item) => item.id === id ? { ...item, name: label } : item));
      resetName();
      message('已保存布局名称。');
    });
    else {
      if (profiles.length >= limit) { message('保存的布局已达上限，请先删除一个。'); return; }
      const snapshot = options.capture();
      if (!snapshot) { message('请在实时图表或演示图表中保存布局。'); return; }
      change(() => {
        write([{ id: crypto.randomUUID(), name: label, snapshot }, ...profiles]);
        resetName();
        message('已保存当前图表布局。');
      });
    }
  };
  onLocaleChange(() => { if (dialog.open) { render(); message(error); } });
  return {
    refresh: () => { if (dialog.open) render(); },
    choices: () => profiles.map(({ id, name, snapshot }) => ({ id, name, market: snapshot.feed.kind === 'market' })),
    startupSnapshot: (id: string) => profiles.find((profile) => profile.id === id)?.snapshot,
  };
}
