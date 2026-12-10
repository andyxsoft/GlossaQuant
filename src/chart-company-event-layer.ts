import type { IChartApi } from 'lightweight-charts';
import './chart-company-event-layer.css';
import {
  chartCompanyEventKinds, chartCompanyEventMarks, type ChartCompanyEventKind, type ChartCompanyEventMark,
  type ChartCompanyEventPreferences, type ChartCompanyEventSnapshot, type ChartCompanyEventSource,
} from './chart-company-events';
import type { Dataset } from './data';
import { getLocale, onLocaleChange, translateLabel } from './i18n';

const words = {
  dividend: ['除息', 'Ex-dividend'],
  earnings: ['财报', 'Earnings'],
  expected: ['预计财报', 'Expected earnings'],
  split: ['拆并股', 'Stock split'],
  group: ['项公司事件', 'corporate events'],
  details: ['公司事件详情', 'Corporate event details'],
  close: ['关闭事件详情', 'Close event details'],
  loading: ['读取公司事件…', 'Loading corporate events…'],
  partial: ['部分公司事件可用', 'Some corporate events are available'],
  unavailable: ['公司事件暂不可用', 'Corporate events unavailable'],
  stale: ['显示本机已缓存的公司事件', 'Showing cached corporate events'],
} as const;
const label = (key: keyof typeof words) => translateLabel(words[key]);
const glyphs: Record<ChartCompanyEventKind, string> = { dividend: 'D', earnings: 'E', split: 'S' };
const markerSpacing = 28;
const markerInset = 13;
const statusRetry = 61_000;

interface MarkerGroup { key: string; x: number; marks: ChartCompanyEventMark[] }

let detailSequence = 0;

function title(mark: ChartCompanyEventMark) {
  return label(mark.event.kind === 'earnings' && mark.event.expected ? 'expected' : mark.event.kind);
}

export function createChartCompanyEventLayer(host: HTMLElement, chart: IChartApi, source: ChartCompanyEventSource) {
  const scale = chart.timeScale();
  const root = document.createElement('div');
  root.className = 'chart-company-event-layer';
  root.dataset.i18nIgnore = '';
  root.hidden = true;
  const track = document.createElement('div');
  track.className = 'chart-company-event-track';
  const status = document.createElement('span');
  status.className = 'chart-company-event-status';
  status.setAttribute('role', 'status');
  status.hidden = true;
  const detail = document.createElement('section');
  detail.className = 'chart-company-event-detail';
  detail.id = `chart-company-event-detail-${++detailSequence}`;
  detail.setAttribute('role', 'region');
  detail.hidden = true;
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'chart-company-event-close';
  closeButton.textContent = '×';
  const rows = document.createElement('ul');
  detail.append(closeButton, rows);
  root.append(track, detail, status);
  host.append(root);

  const listeners = new AbortController();
  const { signal } = listeners;
  const buttons = new Map<string, HTMLButtonElement>();
  let frame: number | undefined;
  let dataset: Dataset | undefined;
  let preferences: ChartCompanyEventPreferences = { dividend: false, split: false, earnings: false };
  let symbol: string | undefined;
  let requested: { symbol: string; locale: ReturnType<typeof getLocale>; expires?: number } | undefined;
  let snapshot: ChartCompanyEventSnapshot | undefined;
  let marks: ChartCompanyEventMark[] = [];
  let opened: string | undefined;
  let activeGroups = new Map<string, MarkerGroup>();

  function close(restoreFocus = false) {
    if (opened === undefined) return;
    const trigger = buttons.get(opened);
    trigger?.setAttribute('aria-expanded', 'false');
    detail.hidden = true;
    opened = undefined;
    if (restoreFocus) (trigger?.isConnected ? trigger : host).focus({ preventScroll: true });
  }

  function localize() {
    close();
    detail.setAttribute('aria-label', label('details'));
    closeButton.setAttribute('aria-label', label('close'));
    updateRequest();
    schedulePaint();
  }

  function paintStatus() {
    const key = !snapshot ? 'loading' : snapshot.stale ? 'stale'
      : snapshot.status === 'partial' ? 'partial' : snapshot.status === 'unavailable' ? 'unavailable' : undefined;
    const text = key ? label(key) : '';
    if (status.textContent !== text) status.textContent = text;
    status.hidden = !key;
    status.title = snapshot?.warning ?? '';
  }

  function placeDetail(group: MarkerGroup) {
    const width = root.clientWidth;
    const detailWidth = detail.offsetWidth;
    const left = Math.max(4, Math.min(width - detailWidth - 4, group.x - detailWidth / 2));
    detail.style.left = `${left}px`;
  }

  function open(group: MarkerGroup, trigger: HTMLButtonElement) {
    const same = opened === group.key;
    close(same);
    if (same) return;
    opened = group.key;
    rows.replaceChildren(...group.marks.map((mark) => {
      const row = document.createElement('li');
      const heading = document.createElement('strong');
      heading.textContent = title(mark);
      const date = document.createElement('time');
      date.dateTime = date.textContent = mark.event.date;
      row.append(heading, date);
      if (mark.event.description) {
        const description = document.createElement('p');
        description.textContent = mark.event.description;
        row.append(description);
      }
      return row;
    }));
    trigger.setAttribute('aria-expanded', 'true');
    detail.hidden = false;
    placeDetail(group);
    closeButton.focus({ preventScroll: true });
  }

  function makeMarker(group: MarkerGroup) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chart-company-event';
    button.setAttribute('aria-controls', detail.id);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      const current = activeGroups.get(group.key);
      if (current && !host.inert && !document.querySelector('dialog[open]')) open(current, button);
    }, { signal });
    return button;
  }

  function visibleGroups(width: number) {
    const visible = scale.getVisibleRange();
    if (!visible || width < markerSpacing) return [];
    const groups: MarkerGroup[] = [];
    for (const mark of marks) {
      if (mark.time < Number(visible.from) || mark.time > Number(visible.to)) continue;
      const rawX = scale.timeToCoordinate(mark.time);
      if (rawX === null || rawX < 0 || rawX >= width) continue;
      const x = Math.max(markerInset, Math.min(width - markerInset, Math.round(rawX)));
      const group = groups.at(-1);
      if (group && x - group.x < markerSpacing) group.marks.push(mark);
      else groups.push({ x, key: '', marks: [mark] });
    }
    for (const group of groups) group.key = JSON.stringify(group.marks.map(({ event, time }) => [event.id, time]));
    return groups;
  }

  function paint() {
    frame = undefined;
    const pane = chart.panes()[0];
    const width = scale.width();
    if (root.hidden || !pane || width <= 0 || !host.getClientRects().length) return;
    root.style.left = `${pane.priceScale('left').width()}px`;
    root.style.width = `${width}px`;
    root.style.bottom = `${scale.height() + 4}px`;
    root.style.setProperty('--chart-company-event-height', `${Math.max(36, chart.chartElement().clientHeight - scale.height())}px`);
    const groups = visibleGroups(width);
    activeGroups = new Map(groups.map((group) => [group.key, group]));
    for (const [key, button] of buttons) {
      if (activeGroups.has(key)) continue;
      const hadFocus = document.activeElement === button || (opened === key && detail.contains(document.activeElement));
      if (opened === key) close();
      button.remove();
      buttons.delete(key);
      if (hadFocus) host.focus({ preventScroll: true });
    }
    root.toggleAttribute('data-visible-marks', groups.length > 0);
    let node: ChildNode | null = track.firstChild;
    for (const group of groups) {
      const button = buttons.get(group.key) ?? makeMarker(group);
      buttons.set(group.key, button);
      const single = group.marks.length === 1 ? group.marks[0] : undefined;
      button.style.left = `${group.x}px`;
      button.dataset.chartCompanyEvent = single?.event.kind ?? 'group';
      button.dataset.barTime = String(group.marks[0].time);
      button.toggleAttribute('data-expected', single?.event.kind === 'earnings' && single.event.expected === true);
      if (single) button.dataset.eventDate = single.event.date;
      const hint = single ? `${title(single)} · ${single.event.date}` : `${group.marks.length} ${label('group')}`;
      const glyph = single ? glyphs[single.event.kind] : String(group.marks.length);
      if (button.textContent !== glyph) button.textContent = glyph;
      if (button.title !== hint) {
        button.title = hint;
        button.setAttribute('aria-label', hint);
      }
      if (button !== node) track.insertBefore(button, node);
      node = button.nextSibling;
    }
    if (opened) {
      const group = activeGroups.get(opened);
      if (group) placeDetail(group);
    }
    paintStatus();
  }

  function schedulePaint() {
    if (frame === undefined) frame = requestAnimationFrame(paint);
  }

  function project() {
    marks = dataset && snapshot ? chartCompanyEventMarks(dataset, snapshot, preferences) : [];
    schedulePaint();
  }

  function updateRequest() {
    const input = symbol;
    const eligible = input && dataset?.name === input && !dataset.demo && (dataset.pineTimeframe || dataset.marketTradeSessions)
      && dataset.candles.length > 0 && chartCompanyEventKinds.some((kind) => preferences[kind]);
    root.hidden = !eligible;
    if (!input || !eligible) {
      if (detail.contains(document.activeElement) || track.contains(document.activeElement)) host.focus({ preventScroll: true });
      close();
      requested = snapshot = undefined;
      marks = [];
      track.replaceChildren();
      buttons.clear();
      activeGroups.clear();
      root.removeAttribute('data-visible-marks');
      return;
    }
    const locale = getLocale();
    const current = requested;
    const same = current?.symbol === input && current.locale === locale;
    if (same && (current.expires === undefined || current.expires > Date.now())) return;
    if (!same) {
      snapshot = undefined;
      close();
      project();
    }
    const request: NonNullable<typeof requested> = { symbol: input, locale };
    requested = request;
    schedulePaint();
    void source.load(input, locale).then((result) => {
      if (requested !== request || signal.aborted) return;
      request.expires = Date.now() + (result.status === 'available' && !result.stale ? 15 * 60_000 : statusRetry);
      snapshot = result;
      project();
    });
  }

  closeButton.addEventListener('click', () => close(true), { signal });
  for (const name of ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu']) {
    root.addEventListener(name, (event) => event.stopPropagation(), { signal });
  }
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || opened === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }, { signal });
  document.addEventListener('pointerdown', (event) => {
    if (opened !== undefined && event.target instanceof Node && !root.contains(event.target)) close();
  }, { capture: true, signal });
  scale.subscribeVisibleLogicalRangeChange(schedulePaint);
  scale.subscribeSizeChange(schedulePaint);
  const stopLocale = onLocaleChange(localize);
  localize();

  return {
    setSymbol(value?: string) {
      if (symbol === value) return;
      symbol = value;
      updateRequest();
    },
    setDataset(value: Dataset) {
      dataset = value;
      updateRequest();
      if (!root.hidden) project();
    },
    setPreferences(value: ChartCompanyEventPreferences) {
      preferences = value;
      updateRequest();
      if (!root.hidden) project();
    },
    dismiss() { close(); },
    destroy() {
      listeners.abort();
      stopLocale();
      scale.unsubscribeVisibleLogicalRangeChange(schedulePaint);
      scale.unsubscribeSizeChange(schedulePaint);
      if (frame !== undefined) cancelAnimationFrame(frame);
      root.remove();
    },
  };
}
