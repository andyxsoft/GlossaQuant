import {
  MismatchDirection, type IChartApi, type IPaneApi, type ISeriesApi, type MouseEventParams,
  type SeriesDataItemTypeMap, type SeriesType, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import type { ChartTableColumn } from './chart-table-view';
import { onLocaleChange, t, translateLabel } from './i18n';

type LegendSeries = ISeriesApi<SeriesType>;
type LegendData = SeriesDataItemTypeMap[SeriesType];

export interface LegendReadContext {
  time?: Time;
  logical?: number;
  data?: LegendData;
  latest: boolean;
}

export interface PaneLegendValue {
  label: string;
  compactLatest?: () => string | undefined;
  series?: LegendSeries;
  format?: (value: number) => string;
  color?: string;
  labelDetail?: string;
  read?: (context: LegendReadContext) => number | undefined;
  inactive?: boolean;
}

export type PaneLegendAction = 'moveUp' | 'moveDown' | 'toggleCollapsed' | 'toggleFocused';

export interface PaneLegendControls {
  id: string;
  collapsed: boolean;
  focused: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  disabled?: boolean;
  run(action: PaneLegendAction): void;
}

export interface PaneLegendSpec {
  pane: IPaneApi<Time>;
  title: string;
  detail?: string;
  values?: readonly PaneLegendValue[];
  disclosureId?: string;
  action?: { glyph: '+' | '×'; label: string; run: () => void };
  scriptSettings?: { id: string; open: (opener: HTMLButtonElement) => void };
  paneControls?: PaneLegendControls;
}

export interface ChartReadingGroup {
  title: string;
  values: { label: string; value: string; detail?: string }[];
}

interface PaneLegendView {
  pane: IPaneApi<Time>;
  panel: HTMLElement;
  content: HTMLElement;
  hint: HTMLElement;
  disclosure?: ReturnType<typeof createLegendDisclosure>;
  paneControls?: PaneLegendControls;
  readings: { spec: PaneLegendValue; output: HTMLElement; compact?: HTMLElement }[];
}

interface ChartLegendOptions {
  formatTime?: (time?: Time) => string | undefined;
  collapseDetails?: boolean;
}

const defaultFormat = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 8 });
let legendIdSequence = 0;
const paneCopy = {
  options: ['窗格选项', 'Pane options'],
  collapse: ['折叠窗格', 'Collapse pane'],
  expand: ['展开窗格', 'Expand pane'],
  moveUp: ['上移窗格', 'Move pane up'],
  moveDown: ['下移窗格', 'Move pane down'],
  maximize: ['放大窗格', 'Maximize pane'],
  restore: ['恢复窗格布局', 'Restore pane layout'],
  restoreShort: ['恢复', 'Restore'],
} as const;
const paneLabel = (key: keyof typeof paneCopy) => translateLabel(paneCopy[key]);

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function createLegendDisclosure(key: string) {
  const panel = element('div', 'chart-legends-pane chart-legends-collapsible');
  const header = element('div', 'chart-legend-compact');
  const content = element('div', 'chart-legends-content');
  content.id = `chart-legend-content-${++legendIdSequence}`;
  const toggle = element('button', 'chart-legend-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', content.id);
  const title = element('strong', 'chart-legend-title');
  title.id = `chart-legend-title-${++legendIdSequence}`;
  const readout = element('span', 'chart-legend-compact-value');
  const action = element('button', 'chart-legend-action');
  action.type = 'button';
  const options = element('button', 'chart-pane-options', '⋯');
  options.type = 'button';
  options.hidden = true;
  options.setAttribute('aria-haspopup', 'menu');
  options.setAttribute('aria-expanded', 'false');
  const restore = element('button', 'chart-pane-restore');
  restore.type = 'button';
  restore.hidden = true;
  restore.dataset.paneQuickAction = 'toggleFocused';

  function setExpanded(expanded: boolean) {
    content.hidden = !expanded;
    panel.dataset.expanded = String(expanded);
    toggle.setAttribute('aria-expanded', String(expanded));
    const label = t(expanded ? '收起图表信息' : '展开图表信息');
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }

  header.append(toggle, title, readout, restore, options, action);
  panel.append(header, content);
  return { key, panel, header, content, toggle, title, readout, action, options, restore, setExpanded };
}

function createPaneOptionsMenu(read: (id: string) => PaneLegendView | undefined,
  activate: (id: string, action: PaneLegendAction, control: HTMLButtonElement) => void) {
  const menu = element('div', 'chart-pane-menu');
  menu.id = `chart-pane-menu-${++legendIdSequence}`;
  menu.hidden = true;
  menu.dataset.i18nIgnore = '';
  menu.setAttribute('role', 'menu');
  const listeners = new AbortController();
  const { signal } = listeners;
  let opener: HTMLButtonElement | undefined;
  let activeId: string | undefined;
  const actions: readonly PaneLegendAction[] = ['toggleCollapsed', 'moveUp', 'moveDown', 'toggleFocused'];
  const buttons = actions.map((action) => {
    const button = element('button', 'chart-pane-menu-action');
    button.type = 'button';
    button.tabIndex = -1;
    button.dataset.paneAction = action;
    button.setAttribute('role', 'menuitem');
    button.addEventListener('click', () => {
      if (activeId === undefined || !opener || button.getAttribute('aria-disabled') === 'true') return;
      const id = activeId;
      const trigger = opener;
      close(true);
      activate(id, action, trigger);
    }, { signal });
    return button;
  });
  menu.append(...buttons);
  document.body.append(menu);

  function close(restore = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    activeId = undefined;
    opener?.setAttribute('aria-expanded', 'false');
    if (restore && opener?.isConnected) opener.focus({ preventScroll: true });
    opener = undefined;
  }

  function refresh() {
    if (menu.hidden || activeId === undefined) return;
    const current = read(activeId);
    const controls = current?.paneControls;
    if (!controls || (controls.disabled && !controls.focused) || !opener?.getClientRects().length
      || current.disclosure?.options !== opener || document.querySelector('dialog[open]')) {
      close();
      return;
    }
    const lockLayout = Boolean(controls.disabled || controls.focused);
    const items = [
      { label: paneLabel(controls.collapsed ? 'expand' : 'collapse'), disabled: lockLayout },
      { label: paneLabel('moveUp'), disabled: lockLayout || !controls.canMoveUp },
      { label: paneLabel('moveDown'), disabled: lockLayout || !controls.canMoveDown },
      { label: paneLabel(controls.focused ? 'restore' : 'maximize'), disabled: false },
    ];
    for (const [index, button] of buttons.entries()) {
      if (button.textContent !== items[index].label) button.textContent = items[index].label;
      button.setAttribute('aria-disabled', String(items[index].disabled));
    }
    menu.setAttribute('aria-label', opener.getAttribute('aria-label') ?? paneLabel('options'));
    const anchor = opener.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    const viewport = document.documentElement;
    const inset = 8;
    menu.style.left = `${Math.max(inset, Math.min(anchor.left, viewport.clientWidth - bounds.width - inset))}px`;
    const top = anchor.bottom + 4 + bounds.height <= viewport.clientHeight - inset ? anchor.bottom + 4 : anchor.top - bounds.height - 4;
    menu.style.top = `${Math.max(inset, top)}px`;
  }

  function toggle(id: string, trigger: HTMLButtonElement, direction?: 'first' | 'last') {
    if (opener === trigger && !direction) { close(true); return; }
    close();
    if (trigger.disabled || document.querySelector('dialog[open]')) return;
    opener = trigger;
    activeId = id;
    menu.hidden = false;
    refresh();
    if (menu.hidden) return;
    trigger.setAttribute('aria-expanded', 'true');
    (direction === 'last' ? buttons.at(-1) : buttons[0])?.focus({ preventScroll: true });
  }

  menu.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Tab') { close(true); return; }
    if (!['Escape', 'Enter', ' ', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { close(true); return; }
    if (event.key === 'Enter' || event.key === ' ') {
      if (!event.repeat && document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
      return;
    }
    const current = buttons.findIndex((button) => button === document.activeElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index]?.focus({ preventScroll: true });
  }, { signal });
  menu.addEventListener('focusout', ({ relatedTarget }) => {
    if (relatedTarget !== opener && !(relatedTarget instanceof Node && menu.contains(relatedTarget))) close();
  }, { signal });
  document.addEventListener('pointerdown', ({ target }) => {
    if (target !== opener && !(target instanceof Node && menu.contains(target))) close();
  }, { capture: true, signal });
  window.addEventListener('scroll', ({ target }) => {
    if (!(target instanceof Node && menu.contains(target))) close();
  }, { capture: true, passive: true, signal });
  window.addEventListener('resize', () => close(menu.contains(document.activeElement)), { signal });
  return { id: menu.id, toggle, refresh, destroy() { close(); listeners.abort(); menu.remove(); } };
}

function timeText(time?: Time) {
  if (time === undefined) return '所选时点';
  if (typeof time === 'string') return time;
  if (typeof time === 'object') {
    return `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
  }
  const utc = new Date(time * 1000).toISOString();
  return `${utc.slice(5, 16).replace('T', ' ')} UTC`;
}

function dataValue(data?: LegendData) {
  if (!data) return;
  if ('value' in data && typeof data.value === 'number') return data.value;
  if ('close' in data && typeof data.close === 'number') return data.close;
}

export function createChartLegends(host: HTMLElement, chart: IChartApi, { formatTime, collapseDetails }: ChartLegendOptions = {}) {
  const scale = chart.timeScale();
  const owners = new Map<string, readonly PaneLegendSpec[]>();
  const subscribed = new Set<LegendSeries>();
  const expanded = new Map<string, boolean>();
  const settingsButtons = new Map<string, HTMLButtonElement>();
  const onReadingChanges = new Set<() => void>();
  const onTableChanges = new Set<() => void>();
  let views: PaneLegendView[] = [];
  let cursor: { time?: Time; logical?: number } | undefined;
  let anchored = false;
  let animation: number | undefined;
  let rebuildNeeded = false;
  let geometryNeeded = false;
  let tableChanged = false;
  let destroyed = false;
  let paneMenu: ReturnType<typeof createPaneOptionsMenu> | undefined;
  let restoreFocus: { id: string; from: HTMLButtonElement } | undefined;

  function queue(geometry = false) {
    if (destroyed) return;
    geometryNeeded ||= geometry;
    if (animation !== undefined) return;
    animation = window.requestAnimationFrame(() => {
      animation = undefined;
      const refreshMenu = rebuildNeeded || geometryNeeded;
      const focused = document.activeElement;
      if (rebuildNeeded) {
        rebuildNeeded = false;
        rebuild();
      }
      if (geometryNeeded) {
        geometryNeeded = false;
        mount(focused);
      }
      if (refreshMenu) paneMenu?.refresh();
      updateValues();
      for (const read of onReadingChanges) read();
      if (tableChanged) {
        tableChanged = false;
        for (const read of onTableChanges) read();
      }
    });
  }

  const geometryChanged = () => queue(true);
  function dataChanged() {
    tableChanged = true;
    queue();
  }
  const stopLocale = onLocaleChange(() => { rebuildNeeded = true; queue(true); });
  const mutation = new MutationObserver((records) => {
    if (records.some(({ target, addedNodes, removedNodes }) => target instanceof Element
        && !target.closest('.chart-legends-pane')
        && [...addedNodes, ...removedNodes].some((node) => !(node instanceof Element && node.matches('.chart-legends-pane'))))) {
      geometryChanged();
    }
  });
  mutation.observe(chart.chartElement(), { childList: true, subtree: true });
  scale.subscribeSizeChange(geometryChanged);

  function paneView(id: string) { return views.find(({ paneControls }) => paneControls?.id === id); }

  function runPaneAction(id: string, action: PaneLegendAction, from: HTMLButtonElement) {
    const controls = paneView(id)?.paneControls;
    if (!controls || (controls.disabled && !(controls.focused && action === 'toggleFocused'))
      || (controls.focused && action !== 'toggleFocused')
      || (action === 'moveUp' && !controls.canMoveUp) || (action === 'moveDown' && !controls.canMoveDown)) return;
    restoreFocus = { id, from };
    controls.run(action);
    queue(true);
  }

  function configurePaneControls(view: PaneLegendView, key: string) {
    const { disclosure, paneControls: controls, panel } = view;
    if (!disclosure) return;
    const collapsed = controls?.collapsed === true;
    const focused = controls?.focused === true;
    const { toggle, options, restore, content } = disclosure;
    disclosure.setExpanded(!collapsed && (expanded.get(key) ?? false));
    toggle.disabled = collapsed && Boolean(controls?.disabled);
    toggle.setAttribute('aria-controls', content.id);
    toggle.onclick = () => {
      const shown = content.hidden;
      disclosure.setExpanded(shown);
      expanded.set(key, shown);
      queue();
    };
    options.hidden = !controls;
    if (controls && !focused && document.activeElement === restore) restoreFocus = { id: controls.id, from: restore };
    restore.hidden = !focused;
    if (!controls) {
      delete panel.dataset.paneControlsId;
      delete panel.dataset.paneCollapsed;
      delete panel.dataset.paneFocused;
      delete toggle.dataset.paneQuickAction;
      options.onclick = options.onkeydown = restore.onclick = null;
      return;
    }

    paneMenu ??= createPaneOptionsMenu(paneView, runPaneAction);
    panel.dataset.paneControlsId = controls.id;
    panel.dataset.paneCollapsed = String(collapsed);
    panel.dataset.paneFocused = String(focused);
    options.dataset.paneOptions = controls.id;
    options.disabled = Boolean(controls.disabled) && !focused;
    options.setAttribute('aria-controls', paneMenu.id);
    options.title = paneLabel('options');
    options.setAttribute('aria-label', `${paneLabel('options')} · ${disclosure.title.textContent}`);
    options.onclick = () => paneMenu?.toggle(controls.id, options);
    options.onkeydown = (event) => {
      if (event.defaultPrevented || event.isComposing || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
      event.preventDefault();
      event.stopPropagation();
      paneMenu?.toggle(controls.id, options, event.key === 'ArrowUp' ? 'last' : 'first');
    };
    restore.textContent = paneLabel('restoreShort');
    restore.setAttribute('aria-label', paneLabel('restore'));
    restore.title = paneLabel('restore');
    restore.onclick = () => runPaneAction(controls.id, 'toggleFocused', restore);
    if (collapsed) {
      toggle.removeAttribute('aria-controls');
      toggle.dataset.paneQuickAction = 'toggleCollapsed';
      toggle.setAttribute('aria-label', paneLabel('expand'));
      toggle.title = paneLabel('expand');
      toggle.onclick = () => runPaneAction(controls.id, 'toggleCollapsed', toggle);
    } else delete toggle.dataset.paneQuickAction;
  }

  function configureScriptSettings(spec: PaneLegendSpec, title: HTMLElement, container: HTMLElement,
    keys: Set<string>, before?: HTMLElement) {
    const settings = spec.scriptSettings;
    title.ondblclick = null;
    title.classList.toggle('chart-legend-configurable', Boolean(settings));
    if (!settings) return;
    const key = `${spec.pane.paneIndex() === 0 ? 'main' : 'pane'}:${settings.id}`;
    keys.add(key);
    let button = settingsButtons.get(key);
    if (!button) {
      button = element('button', 'chart-legend-settings', '⚙');
      button.type = 'button';
      button.dataset.scriptSettings = settings.id;
      button.setAttribute('aria-haspopup', 'dialog');
      settingsButtons.set(key, button);
    }
    const trigger = button;
    const label = translateLabel(['脚本设置 · {name}', 'Script settings · {name}'], undefined, { name: spec.title });
    trigger.setAttribute('aria-label', label);
    trigger.title = label;
    trigger.onclick = () => {
      if (trigger.getClientRects().length && !document.querySelector('dialog[open]')) settings.open(trigger);
    };
    title.ondblclick = (event) => {
      if (!trigger.getClientRects().length || document.querySelector('dialog[open]')) return;
      event.stopPropagation();
      trigger.focus({ preventScroll: true });
      trigger.click();
    };
    if (trigger.parentElement !== container) container.insertBefore(trigger, before ?? null);
  }

  function rebuild() {
    const previousViews = new Map(views.map((view) => [view.pane, view]));
    const previousDisclosures = new Map(views.flatMap(({ disclosure }) => disclosure ? [[disclosure.key, disclosure] as const] : []));
    const byPane = new Map<IPaneApi<Time>, PaneLegendSpec[]>();
    for (const specs of owners.values()) {
      for (const spec of specs) {
        const group = byPane.get(spec.pane);
        if (group) group.push(spec);
        else byPane.set(spec.pane, [spec]);
      }
    }
    const nextViews = new Map<IPaneApi<Time>, PaneLegendView>();
    const nextSeries = new Set<LegendSeries>();
    const nextPanels = new Set<HTMLElement>();
    const settingsKeys = new Set<string>();
    function configureAction(button: HTMLButtonElement, action: PaneLegendSpec['action']) {
      button.hidden = !action;
      if (!action) {
        button.onclick = null;
        return;
      }
      button.textContent = action.glyph;
      button.setAttribute('aria-label', action.label);
      button.title = action.label;
      button.onclick = () => {
        if (action.glyph === '×' && document.activeElement === button) {
          const price = nextViews.get(chart.panes()[0])?.disclosure;
          (price && (price.action.hidden ? price.toggle : price.action))?.focus();
        }
        action.run();
      };
    }
    for (const [pane, specs] of byPane) {
      const first = specs[0];
      const paneControls = specs.find((spec) => spec.paneControls)?.paneControls;
      const stableKey = first.disclosureId ?? (paneControls && `managed:${paneControls.id}`);
      const key = stableKey ?? `pane:${pane.paneIndex()}`;
      const previous = previousViews.get(pane);
      const reusable = previous?.disclosure?.key === key ? previous.disclosure : stableKey ? previousDisclosures.get(stableKey) : undefined;
      const disclosure = !collapseDetails ? undefined : reusable && !nextPanels.has(reusable.panel) ? reusable : createLegendDisclosure(key);
      const panel = disclosure?.panel ?? previous?.panel ?? element('div', 'chart-legends-pane');
      const content = disclosure?.content ?? panel;
      content.replaceChildren();
      const view: PaneLegendView = { pane, panel, content, disclosure, paneControls, hint: element('span', 'chart-legend-time'), readings: [] };
      nextViews.set(pane, view);
      nextPanels.add(panel);
      const sample = first.values?.find(({ inactive }) => !inactive);
      if (disclosure) {
        disclosure.title.textContent = first.title;
        disclosure.title.title = first.title;
        if (first.scriptSettings) disclosure.header.dataset.scriptLegend = first.scriptSettings.id;
        else delete disclosure.header.dataset.scriptLegend;
        disclosure.readout.hidden = !sample;
        configurePaneControls(view, key);
        configureAction(disclosure.action, first.action);
        configureScriptSettings(first, disclosure.title, disclosure.header, settingsKeys, disclosure.action);
      }
      for (const spec of specs) {
        const legend = element('div', 'chart-legend');
        legend.setAttribute('role', 'group');
        const title = element('strong', 'chart-legend-title', spec.title);
        title.id = `chart-legend-title-${++legendIdSequence}`;
        const compactTitle = spec === first && disclosure?.title;
        legend.setAttribute('aria-labelledby', compactTitle ? compactTitle.id : title.id);
        const heading = element('div', 'chart-legend-heading');
        if (!compactTitle) heading.append(title);
        if (spec.scriptSettings && !compactTitle) legend.dataset.scriptLegend = spec.scriptSettings.id;
        if (spec === first) heading.append(view.hint);
        if (spec.detail) {
          const detail = element('span', 'chart-legend-detail', spec.detail);
          heading.append(detail);
        }
        if (!compactTitle) {
          configureScriptSettings(spec, title, heading, settingsKeys);
          if (spec.action) {
            const action = element('button', 'chart-legend-action');
            action.type = 'button';
            configureAction(action, spec.action);
            heading.append(action);
          }
        }
        legend.append(heading);
        if (spec.values?.length) {
          const values = element('dl', 'chart-legend-values');
          for (const reading of spec.values) {
            const item = element('div', 'chart-legend-reading');
            const label = element('dt', 'chart-legend-label', reading.label);
            if (reading.labelDetail) label.title = reading.labelDetail;
            if (reading.color) item.style.setProperty('--legend-color', reading.color);
            const output = element('dd', 'chart-legend-value', '—');
            item.append(label, output);
            values.append(item);
            view.readings.push({ spec: reading, output, compact: reading === sample ? disclosure?.readout : undefined });
            if (reading.series && !reading.inactive) nextSeries.add(reading.series);
          }
          legend.append(values);
        }
        view.content.append(legend);
      }
    }
    for (const series of subscribed) {
      if (!nextSeries.has(series)) series.unsubscribeDataChanged(dataChanged);
    }
    for (const series of nextSeries) {
      if (!subscribed.has(series)) series.subscribeDataChanged(dataChanged);
    }
    subscribed.clear();
    for (const series of nextSeries) subscribed.add(series);
    for (const { panel } of views) {
      if (!nextPanels.has(panel)) panel.remove();
    }
    for (const [key, button] of settingsButtons) {
      if (settingsKeys.has(key)) continue;
      button.remove();
      if (!document.querySelector('dialog[open]')) settingsButtons.delete(key);
    }
    views = [...nextViews.values()];
  }

  function mount(focused: Element | null) {
    const livePanes = new Set(chart.panes());
    for (const { pane, panel } of views) {
      const row = livePanes.has(pane) ? pane.getHTMLElement() : null;
      // Lightweight Charts 5.3 renders each pane as an axis, canvas, axis row.
      const canvasHost = row instanceof HTMLTableRowElement ? row.cells.item(1)?.firstElementChild : null;
      if (!(canvasHost instanceof HTMLElement) || !host.contains(canvasHost)) panel.remove();
      else if (panel.parentElement !== canvasHost) canvasHost.append(panel);
    }
    if (restoreFocus) {
      const { id, from } = restoreFocus;
      const disclosure = paneView(id)?.disclosure;
      const target = from.getClientRects().length ? from : disclosure?.options;
      if (target?.isConnected && target.getClientRects().length) {
        restoreFocus = undefined;
        if (document.activeElement === document.body || document.activeElement === from) target.focus({ preventScroll: true });
      } else if (!disclosure || (document.activeElement !== document.body && document.activeElement !== from)) restoreFocus = undefined;
    } else if (focused instanceof HTMLElement && focused.isConnected && host.contains(focused)
      && document.activeElement === document.body && focused.getClientRects().length) focused.focus({ preventScroll: true });
  }

  function reader(position?: { time?: Time; logical?: number }) {
    const latest = position === undefined;
    const logical = position?.time === undefined ? position?.logical : scale.timeToIndex(position.time, false) ?? undefined;
    const dataBySeries = new Map<LegendSeries, LegendData | undefined>();
    return (spec: PaneLegendValue) => {
      const { series } = spec;
      let data: LegendData | undefined;
      if (series && !spec.inactive) {
        if (!dataBySeries.has(series)) {
          const row = latest
            ? series.dataByIndex(Number.MAX_SAFE_INTEGER, MismatchDirection.NearestLeft)
            : logical === undefined ? null : series.dataByIndex(logical, MismatchDirection.None);
          dataBySeries.set(series, row ?? undefined);
        }
        data = dataBySeries.get(series);
      }
      const value = spec.inactive ? undefined : spec.read ? spec.read({
        data, time: latest ? data?.time : position?.time, logical, latest,
      }) : dataValue(data);
      return typeof value === 'number' && Number.isFinite(value) ? (spec.format ?? defaultFormat.format)(value) : '—';
    };
  }

  function updateValues() {
    const readValue = reader(cursor);
    for (const { readings, hint, content } of views) {
      if (!content.hidden) {
        const stamp = cursor === undefined ? t('最新') : formatTime?.(cursor?.time) ?? timeText(cursor?.time);
        if (hint.textContent !== stamp) hint.textContent = stamp;
      }
      for (const { spec, output, compact } of readings) {
        if (content.hidden && !compact) continue;
        const label = readValue(spec);
        if (output.textContent !== label) output.textContent = label;
        if (label === '—') output.setAttribute('aria-label', t('暂无数据'));
        else output.removeAttribute('aria-label');
        if (compact) {
          const latest = cursor === undefined ? spec.compactLatest?.() : undefined;
          const text = latest ?? label;
          if (compact.textContent !== text) compact.textContent = text;
          const name = latest ?? `${spec.label} ${label === '—' ? t('暂无数据') : label}`;
          compact.setAttribute('aria-label', name);
          compact.title = name;
        }
      }
    }
  }

  function followCrosshair({ point, time, logical, sourceEvent }: MouseEventParams<Time>) {
    if (anchored && !sourceEvent) return;
    anchored = false;
    cursor = point || time !== undefined || logical !== undefined ? { time, logical } : undefined;
    queue();
  }
  chart.subscribeCrosshairMove(followCrosshair);

  return {
    set(owner: string, specs: readonly PaneLegendSpec[]) {
      if (specs.length) owners.set(owner, specs);
      else owners.delete(owner);
      rebuildNeeded = true;
      tableChanged = true;
      queue(true);
    },
    clear(owner: string) {
      if (!owners.delete(owner)) return;
      rebuildNeeded = true;
      tableChanged = true;
      queue(true);
    },
    refresh: geometryChanged,
    refreshValues: () => queue(),
    tableColumns(): ChartTableColumn[] {
      let lastTime: number | undefined;
      let readValue: ReturnType<typeof reader> | undefined;
      return [...owners].flatMap(([owner, specs]) => owner === 'market' ? [] : specs.flatMap(({ title, values }) =>
        (values ?? []).filter(({ inactive }) => !inactive).map((spec) => ({
          label: title === spec.label ? title : `${title} · ${spec.label}`,
          read(time: number) {
            if (lastTime !== time || !readValue) {
              lastTime = time;
              readValue = reader({ time: time as UTCTimestamp });
            }
            const value = readValue(spec);
            return value === '—' ? undefined : value;
          },
        }))));
    },
    onTableChange(listener: () => void) {
      onTableChanges.add(listener);
      return () => { onTableChanges.delete(listener); };
    },
    readingsAt(time: Time): ChartReadingGroup[] {
      const readValue = reader({ time });
      return [...owners].flatMap(([owner, specs]) => owner === 'market' ? [] : specs
        .filter((spec) => spec.values?.length)
        .map(({ title, values }) => ({ title, values: values!.map((spec) => ({
          label: spec.label, value: readValue(spec), detail: spec.labelDetail,
        })) })));
    },
    subscribeReadings(listener: () => void) {
      onReadingChanges.add(listener);
      return () => { onReadingChanges.delete(listener); };
    },
    setTime(time?: Time) {
      anchored = time !== undefined;
      cursor = time === undefined ? undefined : { time };
      queue();
    },
    destroy() {
      destroyed = true;
      stopLocale();
      paneMenu?.destroy();
      if (animation !== undefined) window.cancelAnimationFrame(animation);
      chart.unsubscribeCrosshairMove(followCrosshair);
      scale.unsubscribeSizeChange(geometryChanged);
      mutation.disconnect();
      for (const series of subscribed) series.unsubscribeDataChanged(dataChanged);
      subscribed.clear();
      onReadingChanges.clear();
      onTableChanges.clear();
      owners.clear();
      for (const { panel } of views) panel.remove();
      settingsButtons.clear();
    },
  };
}
