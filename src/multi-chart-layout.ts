import { workspaceStorage } from './workspace-storage';
import { readChartStyle, type ChartStyle } from './chart';
import { readChartDisplayPreferences, type ChartDisplayPreferences } from './chart-display-preferences';
import { readChartPriceScale, type ChartPriceScaleSettings } from './chart-price-scale';
import { readChartScriptOverrides, type ChartScriptOverrideMap } from './chart-script-overrides';
import { onLocaleChange, t, translateChrome } from './i18n';
import { readIndicatorPanePreferences, type IndicatorPanePreferences } from './indicator-pane-layout';
import { marketSelection, type MarketSelection } from './market-feed';
import { readChartLinkGroups, type ChartLinkGroups } from './multi-chart-links';
import './multi-chart-layout.css';

export type ChartLayoutMode = 'single' | 'columns' | 'rows' | 'grid';
export type ChartSlot = 1 | 2 | 3;
export const chartSlots = [1, 2, 3] as const;
type SyncKey = 'crosshair' | 'range' | 'symbol' | 'period' | 'indicators' | 'drawings';

export interface MultiChartLayout {
  mode: ChartLayoutMode;
  sync: Record<SyncKey, boolean>;
  linkGroups: ChartLinkGroups;
  slots: (MarketSelection | null)[];
  activeSlots: ChartSlot[];
  indicatorIds: (string[] | null)[];
  scriptOverrides: ChartScriptOverrideMap[];
  indicatorPanes: IndicatorPanePreferences[];
  styles: ChartStyle[];
  priceScales: ChartPriceScaleSettings[];
  displayPreferences: ChartDisplayPreferences[];
  ratios: { columns: number; rows: number };
}

const storageKey = 'local-indicator-workbench.multi-chart.v1';
const modes: Record<ChartLayoutMode, string> = { single: '单图', columns: '双图并排', rows: '双图上下', grid: '四图网格' };
const syncLabels: Record<SyncKey, string> = {
  crosshair: '同步十字线', range: '同步时间范围', symbol: '全布局同步标的', period: '全布局同步周期',
  indicators: '共享指标', drawings: '共享同标的画线',
};
const ratio = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0.32, Math.min(0.68, value)) : 0.5;

export function readMultiChartLayout(value: unknown): MultiChartLayout {
  const saved = value && typeof value === 'object' ? value as Partial<MultiChartLayout> : {};
  const savedMode = saved.mode && Object.hasOwn(modes, saved.mode) ? saved.mode : 'single';
  const activeSlots = savedMode === 'single' ? [] : Array.isArray(saved.activeSlots)
    ? chartSlots.filter((slot) => saved.activeSlots!.includes(slot))
    : chartSlots.slice(0, savedMode === 'grid' ? 3 : 1);
  const mode = activeSlots.length > 1 ? 'grid' : activeSlots.length ? savedMode === 'rows' ? 'rows' : 'columns' : 'single';
  const slots = Array.from({ length: 3 }, (_, index): MarketSelection | null => {
    const selection = Array.isArray(saved.slots) ? saved.slots[index] : null;
    if (!selection || typeof selection.symbol !== 'string' || typeof selection.period !== 'string') return null;
    if (selection.symbol === 'DEMO' && (selection.period === '5m' || selection.period === '1h')) {
      return { symbol: selection.symbol, period: selection.period };
    }
    const mode = selection.tradeSessions;
    try { return marketSelection(selection.symbol, selection.period, mode === 'all' || mode === 'intraday' ? mode : undefined); }
    catch { return null; }
  });
  const indicatorIds = chartSlots.map((slot) => {
    const ids = Array.isArray(saved.indicatorIds) ? saved.indicatorIds[slot - 1] : null;
    return Array.isArray(ids) ? [...new Set(ids.filter((id) => typeof id === 'string' && id.length <= 120))] : null;
  });
  const indicatorPanes = chartSlots.map((slot) => readIndicatorPanePreferences(
    Array.isArray(saved.indicatorPanes) ? saved.indicatorPanes[slot - 1] : undefined,
  ));
  const scriptOverrides = chartSlots.map((slot) => readChartScriptOverrides(
    Array.isArray(saved.scriptOverrides) ? saved.scriptOverrides[slot - 1] : undefined,
  ));
  const styles = chartSlots.map((slot) => readChartStyle(Array.isArray(saved.styles) ? saved.styles[slot - 1] : undefined));
  const priceScales = chartSlots.map((slot) => readChartPriceScale(Array.isArray(saved.priceScales) ? saved.priceScales[slot - 1] : undefined));
  const displayPreferences = chartSlots.map((slot) => readChartDisplayPreferences(
    Array.isArray(saved.displayPreferences) ? saved.displayPreferences[slot - 1] : undefined,
  ));
  return { mode, slots, activeSlots, indicatorIds, scriptOverrides, indicatorPanes, styles, priceScales, displayPreferences,
    linkGroups: readChartLinkGroups(saved.linkGroups),
    ratios: { columns: ratio(saved.ratios?.columns), rows: ratio(saved.ratios?.rows) }, sync: {
    crosshair: saved.sync?.crosshair !== false, range: saved.sync?.range === true,
    symbol: saved.sync?.symbol === true, period: saved.sync?.period === true, indicators: saved.sync?.indicators === true,
    drawings: saved.sync?.drawings === true,
  } };
}

export function loadMultiChartLayout() {
  try { return readMultiChartLayout(JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null')); }
  catch { return readMultiChartLayout(null); }
}

export function saveMultiChartLayout(settings: MultiChartLayout) {
  try {
    workspaceStorage.setItem(storageKey, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function createMultiChartLayoutMenu(host: HTMLElement,
  updateMode: (mode: ChartLayoutMode) => void, updateSync: (key: SyncKey, enabled: boolean) => void, addChart: () => void) {
  const menu = document.createElement('details');
  menu.className = 'chart-view-menu';
  const summary = document.createElement('summary');
  summary.className = 'button';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'button chart-view-add';
  add.setAttribute('aria-controls', 'multi-chart');
  add.onclick = addChart;
  const controls = document.createElement('div');
  controls.className = 'chart-view-options';
  const layouts = document.createElement('div');
  layouts.className = 'chart-view-layouts';
  layouts.setAttribute('role', 'group');
  layouts.setAttribute('aria-label', '图表排列');
  const modeButtons = new Map<ChartLayoutMode, HTMLButtonElement>();
  for (const [mode, label] of Object.entries(modes) as [ChartLayoutMode, string][]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button subtle';
    button.textContent = label;
    button.onclick = () => updateMode(mode);
    modeButtons.set(mode, button);
    layouts.append(button);
  }
  const syncing = document.createElement('fieldset');
  const heading = document.createElement('legend');
  heading.textContent = '跨图联动';
  const toggles = new Map<SyncKey, HTMLInputElement>();
  syncing.append(heading);
  for (const [key, text] of Object.entries(syncLabels) as [SyncKey, string][]) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.sync = key;
    input.onchange = () => updateSync(key, input.checked);
    toggles.set(key, input);
    label.append(input, document.createTextNode(text));
    syncing.append(label);
  }
  controls.append(layouts, syncing);
  menu.append(summary, controls);
  host.append(menu, add);
  let mode: ChartLayoutMode = 'single';
  let slotCount = 0;

  function label() {
    summary.textContent = t(mode === 'grid' && slotCount === 2 ? '三图网格' : modes[mode]);
    summary.title = t('选择图表布局');
    add.textContent = t('添加副图');
    add.title = t(slotCount === 3 ? '最多同时打开四张图表' : '添加一张独立图表');
  }
  onLocaleChange(label);
  label();
  translateChrome(menu);
  document.addEventListener('click', (event) => {
    if (menu.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    summary.focus();
  });

  return {
    render(settings: MultiChartLayout, suspended: boolean) {
      mode = settings.mode;
      slotCount = settings.activeSlots.length;
      label();
      add.hidden = suspended;
      add.disabled = slotCount >= 3;
      for (const [key, button] of modeButtons) {
        button.setAttribute('aria-pressed', String(key === mode && (mode !== 'grid' || slotCount === 3)));
      }
      for (const [key, input] of toggles) input.checked = settings.sync[key];
      menu.hidden = suspended;
      if (suspended) menu.open = false;
    },
    focusAdd: () => add.focus({ preventScroll: true }),
  };
}
