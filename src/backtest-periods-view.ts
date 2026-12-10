import type { Locale } from './i18n';
import type { Dataset } from './data';
import type { BacktestPerformance } from './backtest-performance';
import { backtestPeriodSizes, buildBacktestPeriods, type BacktestPeriod, type BacktestPeriodSize } from './backtest-periods';

type PeriodsViewOptions = { locale: () => Locale; navigate: (row: BacktestPeriod) => boolean };

const pageSize = 15;
const copy = {
  'zh-CN': {
    title: '分期对照', size: '分期', day: '按日', week: '按周', month: '按月', quarter: '按季度', year: '按年',
    dates: '样本区间', strategy: '策略', benchmark: '买入持有', excess: '相对收益', chart: '图表',
    points: ' 个百分点', bars: (count: string) => `${count} 根 K 线`, open: '查看',
    openRange: (dates: string) => `查看 ${dates} 的图表区间`,
    previous: '上一页', next: '下一页', page: (current: string, total: string) => `第 ${current} / ${total} 页`,
    method: '按交易日分期，从上一个周期末值计算，首期从初始资金计算。首末期只统计样本覆盖的时段。缺少估值或起点不为正时，收益率显示为 —。',
    unavailable: '当前样本暂无分期数据。', failed: '当前图表无法定位该区间。',
    positioned: (dates: string) => `已定位 ${dates} 的图表区间。`,
  },
  en: {
    title: 'Performance by period', size: 'Period', day: 'Daily', week: 'Weekly', month: 'Monthly', quarter: 'Quarterly', year: 'Yearly',
    dates: 'Sample dates', strategy: 'Strategy', benchmark: 'Buy and hold', excess: 'Relative return', chart: 'Chart',
    points: ' pp', bars: (count: string) => `${count} bars`, open: 'View',
    openRange: (dates: string) => `View the chart range for ${dates}`,
    previous: 'Previous', next: 'Next', page: (current: string, total: string) => `Page ${current} of ${total}`,
    method: 'Periods use trading dates and start from the last period close, or initial capital for the first period. The first and last periods use the available sample dates. Returns show — when any mark is missing or the starting value is nonpositive.',
    unavailable: 'No period data are available for this sample.', failed: 'This chart cannot show the selected range.',
    positioned: (dates: string) => `The chart is positioned on ${dates}.`,
  },
  ja: {
    title: '期間別の比較', size: '集計期間', day: '日別', week: '週別', month: '月別', quarter: '四半期別', year: '年別',
    dates: 'サンプル期間', strategy: '戦略', benchmark: '買い持ち', excess: '相対リターン', chart: 'チャート',
    points: 'ポイント', bars: (count: string) => `ローソク足 ${count} 本`, open: '表示',
    openRange: (dates: string) => `${dates} のチャート範囲を表示`,
    previous: '前のページ', next: '次のページ', page: (current: string, total: string) => `${current} / ${total} ページ`,
    method: '取引日ごとに集計期間を区切り、前期末の値（初回は初期資金）を基準に計算します。最初と最後の期間はサンプル内の日付のみを対象とします。評価値がない場合や起点が正でない場合、リターンは — と表示されます。',
    unavailable: 'このサンプルには期間別データがありません。', failed: '現在のチャートではその期間を表示できません。',
    positioned: (dates: string) => `チャートを ${dates} に移動しました。`,
  },
};

function periodCopy(locale: Locale) {
  return copy[locale === 'en' || locale === 'ja' ? locale : 'zh-CN'];
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button() {
  const control = element('button', 'backtest-periods-button');
  control.type = 'button';
  return control;
}

function finite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function dateRange({ firstDate, lastDate }: BacktestPeriod) {
  return firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`;
}

const columns = ['dates', 'strategy', 'benchmark', 'excess', 'chart'] as const;

export function createBacktestPeriodsView(host: HTMLElement, options: PeriodsViewOptions) {
  const section = element('details', 'backtest-periods');
  section.dataset.i18nIgnore = '';
  section.hidden = true;
  const summary = element('summary');
  const toolbar = element('div', 'backtest-periods-toolbar');
  const group = element('label');
  const sizeLabel = element('span');
  const sizeControl = element('select');
  sizeControl.dataset.backtestPeriodSize = '';
  group.append(sizeLabel, sizeControl);
  const method = element('p', 'backtest-periods-method');
  toolbar.append(group, method);

  const wrap = element('div', 'backtest-periods-scroll');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  const table = element('table', 'backtest-periods-table');
  const header = table.createTHead().insertRow();
  const headings = columns.map(() => {
    const cell = element('th');
    cell.scope = 'col';
    header.append(cell);
    return cell;
  });
  const body = table.createTBody();
  wrap.append(table);

  const pager = element('div', 'backtest-periods-pager');
  const previous = button();
  previous.dataset.backtestPeriodPage = 'previous';
  const next = button();
  next.dataset.backtestPeriodPage = 'next';
  const pageLabel = element('span', 'backtest-periods-page');
  pageLabel.setAttribute('aria-live', 'polite');
  pager.append(previous, pageLabel, next);
  const status = element('p', 'backtest-periods-status');
  status.setAttribute('role', 'status');
  section.append(summary, toolbar, wrap, pager, status);
  host.append(section);

  let sample: Dataset | undefined;
  let model: BacktestPerformance | undefined;
  let preferredSize: BacktestPeriodSize = 'month';
  let sizes: readonly BacktestPeriodSize[] = [];
  let renderedSize: BacktestPeriodSize | undefined;
  let sizeOptionsKey = '';
  let rows: readonly BacktestPeriod[] = [];
  let scale = 0;
  let page = 0;
  let active: string | undefined;
  let feedback: { row: BacktestPeriod; success: boolean } | undefined;

  function renderStatus() {
    const words = periodCopy(options.locale());
    const message = feedback ? feedback.success ? words.positioned(dateRange(feedback.row)) : words.failed : '';
    status.textContent = rows.length ? message : words.unavailable;
  }

  function returnCell(value: number | undefined, percentage: Intl.NumberFormat, series: 'strategy' | 'benchmark') {
    const cell = element('td', 'backtest-periods-return');
    cell.dataset.series = series;
    cell.append(element('span', 'backtest-periods-value', finite(value) ? percentage.format(value / 100) : '—'));
    if (!finite(value)) return cell;
    const track = element('span', 'backtest-periods-track');
    track.setAttribute('aria-hidden', 'true');
    if (value && scale) {
      const bar = element('span', 'backtest-periods-bar');
      bar.dataset.direction = value < 0 ? 'negative' : 'positive';
      bar.style.setProperty('--period-bar-length', `${50 * (Math.abs(value) / scale)}%`);
      track.append(bar);
    }
    cell.append(track);
    return cell;
  }

  function paintSelection() {
    for (const row of body.rows) {
      const selected = row.dataset.backtestPeriodRow === active;
      row.toggleAttribute('data-active', selected);
      row.querySelector('[data-backtest-period-navigate]')?.setAttribute('aria-current', String(selected));
    }
  }

  function renderRow(record: BacktestPeriod, numbers: Intl.NumberFormat, percentage: Intl.NumberFormat, points: Intl.NumberFormat) {
    const words = periodCopy(options.locale());
    const row = element('tr');
    row.dataset.backtestPeriodRow = record.key;
    const sampleDates = element('th', 'backtest-periods-dates');
    sampleDates.scope = 'row';
    const dates = element('strong');
    const start = element('time', '', record.firstDate);
    start.dateTime = record.firstDate;
    dates.append(start);
    if (record.lastDate !== record.firstDate) {
      const end = element('time', '', record.lastDate);
      end.dateTime = record.lastDate;
      dates.append(' – ', end);
    }
    sampleDates.append(dates, element('small', '', words.bars(numbers.format(record.barCount))));
    const excess = element('td', 'backtest-periods-excess',
      finite(record.excessReturn) ? points.format(record.excessReturn) + words.points : '—');
    const action = element('td');
    const open = button();
    open.dataset.backtestPeriodNavigate = '';
    open.textContent = words.open;
    open.setAttribute('aria-label', words.openRange(dateRange(record)));
    open.addEventListener('click', () => {
      const success = options.navigate(record);
      if (!rows.includes(record)) return;
      feedback = { row: record, success };
      if (success) active = record.key;
      paintSelection();
      renderStatus();
    });
    action.append(open);
    row.append(sampleDates, returnCell(record.strategyReturn, percentage, 'strategy'),
      returnCell(record.benchmarkReturn, percentage, 'benchmark'), excess, action);
    return row;
  }

  function render() {
    const locale = options.locale();
    const words = periodCopy(locale);
    summary.textContent = words.title;
    section.hidden = !sample || !model;
    if (section.hidden || !section.open) return;
    sizeLabel.textContent = words.size;
    method.textContent = words.method;
    columns.forEach((key, index) => { headings[index].textContent = words[key]; });
    wrap.setAttribute('aria-label', words.title);
    previous.textContent = words.previous;
    next.textContent = words.next;
    const size = sizes.includes(preferredSize) ? preferredSize : sizes.includes('month') ? 'month' : sizes[0];
    const key = `${locale}:${sizes.join(',')}`;
    if (sizeOptionsKey !== key) {
      sizeOptionsKey = key;
      sizeControl.replaceChildren(...sizes.map((value) => new Option(words[value], value)));
    }
    sizeControl.value = size ?? '';
    sizeControl.disabled = sizes.length < 2;
    if (renderedSize !== size && size && sample && model) {
      renderedSize = size;
      rows = [...buildBacktestPeriods(sample, model, size)].sort((a, b) => b.through - a.through);
      scale = rows.reduce((max, row) => Math.max(max, finite(row.strategyReturn) ? Math.abs(row.strategyReturn) : 0,
        finite(row.benchmarkReturn) ? Math.abs(row.benchmarkReturn) : 0), 0);
    }
    const focusedRow = document.activeElement?.closest<HTMLElement>('[data-backtest-period-row]')?.dataset.backtestPeriodRow;
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    page = Math.min(page, pages - 1);
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const percentage = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
    const points = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
    const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
    body.replaceChildren(...visible.map((row) => renderRow(row, number, percentage, points)));
    wrap.hidden = !visible.length;
    pager.hidden = pages < 2;
    previous.disabled = page === 0;
    next.disabled = page + 1 >= pages;
    pageLabel.textContent = words.page(number.format(page + 1), number.format(pages));
    paintSelection();
    renderStatus();
    if (focusedRow) {
      const destination = [...body.rows].find((row) => row.dataset.backtestPeriodRow === focusedRow);
      const control = destination?.querySelector<HTMLButtonElement>('[data-backtest-period-navigate]');
      (control ?? (sizeControl.disabled ? summary : sizeControl)).focus({ preventScroll: true });
    }
  }

  function paginate(delta: number, fallbackFocus: HTMLButtonElement) {
    const lastPage = Math.ceil(rows.length / pageSize) - 1;
    const target = Math.max(0, Math.min(lastPage, page + delta));
    if (target === page) return;
    page = target;
    render();
    if (document.activeElement === (delta > 0 ? next : previous) && (delta > 0 ? next.disabled : previous.disabled)) {
      fallbackFocus.focus({ preventScroll: true });
    }
  }

  section.addEventListener('toggle', () => { if (section.open) render(); });
  previous.addEventListener('click', () => paginate(-1, next));
  next.addEventListener('click', () => paginate(1, previous));
  sizeControl.addEventListener('change', () => {
    const size = sizes.find((value) => value === sizeControl.value);
    if (!size || size === renderedSize) return;
    preferredSize = size;
    page = 0;
    active = undefined;
    feedback = undefined;
    render();
  });
  render();

  return {
    set(dataset?: Dataset, performance?: BacktestPerformance) {
      if (sample === dataset && model === performance) return;
      const prior = sample;
      const changed = prior?.name !== dataset?.name || prior?.interval !== dataset?.interval
        || prior?.priceBasisSnapshot !== dataset?.priceBasisSnapshot || prior?.candles[0]?.time !== dataset?.candles[0]?.time;
      sample = dataset;
      model = performance;
      sizes = dataset ? backtestPeriodSizes(dataset.interval) : [];
      renderedSize = undefined;
      rows = [];
      active = undefined;
      feedback = undefined;
      if (changed || !sample || !model) page = 0;
      render();
    },
    refresh: render,
    clearSelection() {
      active = undefined;
      feedback = undefined;
      if (section.open) {
        paintSelection();
        renderStatus();
      }
    },
  };
}
