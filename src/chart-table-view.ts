import type { Candle, Dataset } from './data';
import { chartClocks, chartTimeLabel, type ChartTimeAxes } from './exchange-time';
import { getLocale, onLocaleChange, t } from './i18n';
import './chart-table-view.css';

export interface ChartTableColumn {
  label: string;
  read: (time: number) => string | undefined;
}

export interface ChartTableContext {
  identity?: string;
  symbolLabel?: string;
  timeAxes?: ChartTimeAxes;
  range?: { from: number; to: number };
  contextLabel?: string;
  provisionalTime?: number;
  averaged?: boolean;
}

interface ChartTableOptions {
  onNavigate: (time: number) => boolean | void;
  onOpenChange?: (open: boolean) => void;
  columns?: () => readonly ChartTableColumn[];
}

const copy = {
  'zh-CN': {
    title: '表格视图', back: '返回图表', scope: '数据范围', loaded: '全部已加载', visible: '当前可见范围',
    time: '时间', open: '开盘', high: '最高', low: '最低', close: '收盘', volume: '成交量',
    change: '较上一根涨跌', unconfirmed: '未收盘', averaged: '平均 K 线',
    previous: '更新一页', next: '更早一页', empty: '当前范围没有 K 线。',
    locate: (time: string) => `在图上定位 ${time}`, failed: '无法在当前图表定位此 K 线。',
  },
  en: {
    title: 'Table view', back: 'Back to chart', scope: 'Data range', loaded: 'All loaded bars', visible: 'Visible range',
    time: 'Time', open: 'Open', high: 'High', low: 'Low', close: 'Close', volume: 'Volume',
    change: 'Change vs. previous bar', unconfirmed: 'Unconfirmed', averaged: 'Heikin-Ashi',
    previous: 'Newer page', next: 'Older page', empty: 'There are no bars in this range.',
    locate: (time: string) => `Locate ${time} on the chart`, failed: 'This bar could not be located on the current chart.',
  },
};

const pageSize = 50;
const defaultAxes = { local: true, beijing: false };
let views = 0;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

function button(className: string) {
  const element = node('button', className);
  element.type = 'button';
  return element;
}

function bound(candles: readonly Candle[], time: number, upper = false) {
  let start = 0;
  let end = candles.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    const value = candles[middle].time;
    if (value < time || (upper && value === time)) start = middle + 1;
    else end = middle;
  }
  return start;
}

function bounds(candles: readonly Candle[], range?: ChartTableContext['range']) {
  return range ? [bound(candles, range.from), bound(candles, range.to, true)] : [0, candles.length];
}

function titleLabel(dataset: Dataset, context: ChartTableContext) {
  const name = dataset.demo ? t(dataset.name) : dataset.name;
  const instrument = context.symbolLabel && context.symbolLabel !== name ? `${context.symbolLabel} · ${name}` : name;
  if (dataset.cadenceLabel) return [instrument, t(dataset.cadenceLabel)];
  const seconds = dataset.interval;
  if (!(seconds > 0)) return [instrument];
  const unit = seconds % 86400 === 0 ? 'day' : seconds % 3600 === 0 ? 'hour' : seconds % 60 === 0 ? 'minute' : 'second';
  const amount = seconds / ({ day: 86400, hour: 3600, minute: 60, second: 1 }[unit]);
  return [instrument, new Intl.NumberFormat(getLocale(), { style: 'unit', unit, unitDisplay: 'short' }).format(amount)];
}

function scopeKey(dataset?: Dataset, identity?: string) {
  return identity ?? (dataset ? JSON.stringify([dataset.name, dataset.interval, dataset.pineTimeframe,
    dataset.marketTradeSessions, dataset.demo]) : undefined);
}

function formatPrice(value: number, price: Intl.NumberFormat) {
  return Number.isFinite(value) ? price.format(value) : '—';
}

export function createChartTableView(host: HTMLElement, options: ChartTableOptions) {
  const section = node('section', 'chart-table-view');
  section.dataset.i18nIgnore = '';
  const header = node('header', 'chart-table-header');
  const heading = node('div', 'chart-table-heading');
  const title = node('h2');
  title.id = `chart-table-title-${++views}`;
  section.setAttribute('aria-labelledby', title.id);
  const scope = node('p', 'chart-table-scope');
  heading.append(title, scope);
  const controls = node('div', 'chart-table-controls');
  const ranges = node('select');
  ranges.dataset.chartTableRange = '';
  ranges.append(new Option('', 'loaded'), new Option('', 'visible'));
  const back = button('button subtle');
  back.dataset.chartTableClose = '';
  controls.append(ranges, back);
  header.append(heading, controls);

  const scroll = node('div', 'chart-table-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-labelledby', title.id);
  const empty = node('p', 'chart-table-empty');
  empty.setAttribute('role', 'status');
  const table = node('table', 'chart-table');
  const headers = table.createTHead().insertRow();
  const body = table.createTBody();
  scroll.append(empty, table);

  const footer = node('footer', 'chart-table-footer');
  const message = node('span', 'chart-table-message');
  message.setAttribute('role', 'status');
  message.hidden = true;
  const paging = node('div', 'chart-table-pagination');
  const previous = button('button subtle');
  previous.dataset.chartTablePage = 'newer';
  const count = node('span', 'chart-table-count');
  count.setAttribute('aria-live', 'polite');
  const next = button('button subtle');
  next.dataset.chartTablePage = 'older';
  paging.append(previous, count, next);
  footer.append(message, paging);
  section.append(header, scroll, footer);
  host.append(section);
  host.hidden = true;

  let dataset: Dataset | undefined;
  let context: ChartTableContext = {};
  let identity: string | undefined;
  let opener: HTMLElement | undefined;
  let page = 0;
  let visible = false;
  let destroyed = false;
  let frame: number | undefined;
  let columnsKey = '';

  function locate(time: number, renderedIdentity: string | undefined) {
    if (!visible || !dataset || identity !== renderedIdentity || dataset.candles[bound(dataset.candles, time)]?.time !== time) return;
    if (options.onNavigate(time) !== false) close(false);
    else {
      message.textContent = copy[getLocale() === 'en' ? 'en' : 'zh-CN'].failed;
      message.hidden = false;
    }
  }

  function render(keepRowFocus = true) {
    if (!visible) return;
    const locale = getLocale();
    const words = copy[locale === 'en' ? 'en' : 'zh-CN'];
    title.textContent = words.title;
    back.textContent = words.back;
    ranges.setAttribute('aria-label', words.scope);
    ranges.options[0].textContent = words.loaded;
    ranges.options[1].textContent = words.visible;
    previous.textContent = words.previous;
    next.textContent = words.next;
    empty.textContent = words.empty;
    if (!message.hidden) message.textContent = words.failed;
    const showRange = Boolean(dataset && context.range && Number.isFinite(context.range.from)
      && Number.isFinite(context.range.to) && context.range.from <= context.range.to);
    if (!showRange && document.activeElement === ranges) back.focus({ preventScroll: true });
    if (!showRange) ranges.value = 'loaded';
    ranges.hidden = !showRange;
    const instrument = dataset ? titleLabel(dataset, context) : [context.symbolLabel];
    scope.textContent = [...instrument, context.averaged ? words.averaged : '',
      context.contextLabel ? t(context.contextLabel) : ''].filter(Boolean).join(' · ');

    const labels = [words.time, words.open, words.high, words.low, words.close,
      ...(dataset?.hasVolume ? [words.volume] : []), words.change];
    const columns = dataset ? options.columns?.() ?? [] : [];
    const headings = [...labels, ...columns.map(({ label }) => label)];
    const nextKey = JSON.stringify(headings);
    if (nextKey !== columnsKey) {
      columnsKey = nextKey;
      headers.replaceChildren(...headings.map((label) => {
        const cell = node('th');
        cell.scope = 'col';
        cell.textContent = label;
        cell.title = label;
        return cell;
      }));
    }

    const focused = document.activeElement instanceof HTMLButtonElement && body.contains(document.activeElement)
      ? document.activeElement : undefined;
    const focusedTime = focused?.dataset.chartTableLocate;
    const candles = dataset?.candles ?? [];
    const interval = dataset?.interval ?? 0;
    const hasVolume = dataset?.hasVolume ?? false;
    const [first, end] = bounds(candles, showRange && ranges.value === 'visible' ? context.range : undefined);
    const total = end - first;
    const pages = Math.ceil(total / pageSize);
    if (focusedTime && keepRowFocus) {
      const stamp = Number(focusedTime);
      const index = bound(candles, stamp);
      if (candles[index]?.time === stamp && index >= first && index < end) page = Math.floor((end - index - 1) / pageSize);
    }
    page = Math.min(page, Math.max(0, pages - 1));
    const startRow = page * pageSize;
    const endRow = Math.min(startRow + pageSize, total);
    table.hidden = total === 0;
    empty.hidden = total > 0;
    previous.disabled = page === 0;
    next.disabled = page + 1 >= pages;
    const numbers = new Intl.NumberFormat(locale);
    const price = new Intl.NumberFormat(locale, { maximumSignificantDigits: 10 });
    const change = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
    const pagination = total ? `${numbers.format(startRow + 1)}–${numbers.format(endRow)} / ${numbers.format(total)}` : '';
    if (count.textContent !== pagination) count.textContent = pagination;
    paging.hidden = total === 0;
    previous.hidden = next.hidden = pages <= 1;
    footer.hidden = paging.hidden && message.hidden;
    const clocks = dataset ? chartClocks(dataset, context.timeAxes ?? defaultAxes) : [];
    const rows = [];
    const renderedIdentity = identity;
    for (let offset = startRow; offset < endRow; offset++) {
      const index = end - offset - 1;
      const candle = candles[index];
      const stamp = new Date(candle.time * 1000);
      const validTime = Number.isSafeInteger(candle.time) && Number.isFinite(stamp.getTime());
      const date = validTime ? stamp.toISOString() : '';
      const time = !validTime ? '' : interval >= 86400 ? date.slice(0, 10)
        : clocks.map((clock) => chartTimeLabel(candle.time, clock, interval < 60 || candle.time % 60 !== 0)).filter(Boolean).join(' / ');
      const row = node('tr');
      row.dataset.barTime = String(candle.time);
      const timeCell = node('th');
      timeCell.scope = 'row';
      const timestamp = node('time');
      if (date) timestamp.dateTime = interval >= 86400 ? time : date;
      timestamp.textContent = time || '—';
      if (validTime && time) {
        const jump = button('chart-table-locate');
        jump.dataset.chartTableLocate = String(candle.time);
        jump.title = words.locate(time);
        jump.setAttribute('aria-label', jump.title);
        jump.append(timestamp);
        jump.addEventListener('click', () => locate(candle.time, renderedIdentity));
        timeCell.append(jump);
      } else timeCell.append(timestamp);
      if (candle.time === context.provisionalTime) {
        row.dataset.provisional = '';
        const badge = node('span', 'chart-table-provisional');
        badge.textContent = words.unconfirmed;
        timeCell.append(badge);
      }
      row.append(timeCell);
      for (const value of [candle.open, candle.high, candle.low, candle.close]) {
        row.insertCell().textContent = formatPrice(value, price);
      }
      if (hasVolume) row.insertCell().textContent = Number.isFinite(candle.volume) ? numbers.format(candle.volume) : '—';
      const prior = candles[index - 1]?.close;
      const delta = typeof prior === 'number' && Number.isFinite(prior) && prior !== 0 ? candle.close / prior - 1 : Number.NaN;
      const changeCell = row.insertCell();
      changeCell.textContent = formatPrice(delta, change);
      if (Number.isFinite(delta) && delta !== 0) changeCell.dataset.change = delta > 0 ? 'positive' : 'negative';
      for (const column of columns) {
        const cell = row.insertCell();
        const value = validTime ? column.read(candle.time) ?? '—' : '—';
        cell.className = 'chart-table-indicator';
        cell.textContent = value;
        cell.title = value;
      }
      rows.push(row);
    }
    body.replaceChildren(...rows);
    if (focusedTime) {
      const restored = keepRowFocus ? [...body.querySelectorAll<HTMLButtonElement>('[data-chart-table-locate]')]
        .find((item) => item.dataset.chartTableLocate === focusedTime) : undefined;
      (restored ?? scroll).focus({ preventScroll: true });
    }
  }

  function refresh() {
    if (!visible || frame !== undefined) return;
    frame = requestAnimationFrame(() => { frame = undefined; render(); });
  }

  function setData(nextData?: Dataset, nextContext: ChartTableContext = {}) {
    const nextIdentity = scopeKey(nextData, nextContext.identity);
    const changedSource = nextIdentity !== identity;
    dataset = nextData;
    context = nextContext;
    identity = nextIdentity;
    if (changedSource) {
      page = scroll.scrollTop = scroll.scrollLeft = 0;
      ranges.value = 'loaded';
      message.hidden = true;
      if (visible) render(false);
    } else refresh();
  }

  function open(trigger?: HTMLElement) {
    if (destroyed) return false;
    if (visible) return true;
    visible = true;
    opener = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    host.hidden = false;
    message.hidden = true;
    render();
    options.onOpenChange?.(true);
    back.focus({ preventScroll: true });
    return true;
  }

  function close(restoreFocus = true) {
    if (!visible) return;
    visible = false;
    if (frame !== undefined) { cancelAnimationFrame(frame); frame = undefined; }
    host.hidden = true;
    options.onOpenChange?.(false);
    const previousFocus = opener;
    opener = undefined;
    if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }

  function changePage(direction: number) {
    const active = document.activeElement;
    page = Math.max(0, page + direction);
    scroll.scrollTop = 0;
    render(false);
    if (active === previous && previous.disabled) (next.hidden ? scroll : next).focus();
    else if (active === next && next.disabled) (previous.hidden ? scroll : previous).focus();
  }

  ranges.addEventListener('change', () => { page = scroll.scrollTop = 0; render(false); });
  previous.addEventListener('click', () => changePage(-1));
  next.addEventListener('click', () => changePage(1));
  back.addEventListener('click', () => close());
  section.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  const stopLocale = onLocaleChange(refresh);

  return {
    setData, refresh, open, close, isOpen: () => visible,
    destroy() {
      destroyed = true;
      close(false);
      stopLocale();
      section.remove();
    },
  };
}
