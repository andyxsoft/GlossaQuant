import { ColorType, createChart, CrosshairMode, LineSeries, LineStyle, type UTCTimestamp } from 'lightweight-charts';
import type { Locale } from './i18n';

type Side = 'baseline' | 'candidate';
type ComparisonValue = number | string | boolean | null;
type RecordKind = 'entries' | 'exits' | 'open_trades' | 'equity';
export interface ComparedRun {
  run_id: string;
  snapshot_id: string;
  name: string | null;
  engine: string | null;
  strategy_kind?: string | null;
  source_hash?: string | null;
  data_hash: string | null;
  currency: string | null;
  symbol: string | null;
  period: string | null;
  policy?: string | null;
  time_basis?: string | null;
  trade_sessions?: string | null;
  bars: number | null;
  first_time: number | null;
  last_time: number | null;
  draft_id?: string;
  draft_revision?: number;
  base_run_id?: string;
}

interface ComparisonChange { field: string; baseline: ComparisonValue; candidate: ComparisonValue }
interface ComparisonDifference extends ComparisonChange { kind?: RecordKind; index: number; time: number | null }
interface ComparisonCheck { status: 'matched' | 'difference' | 'unavailable'; checked: number; first_difference: ComparisonDifference | null }
interface ComparisonMetric { baseline: number | null; candidate: number | null; delta?: number | null }
interface EquityPoint { time: number; baseline: number | null; candidate: number | null }

export interface RunComparison {
  comparable: boolean;
  baseline: ComparedRun;
  candidate: ComparedRun;
  scope: {
    same_sample: boolean;
    same_currency: boolean | null;
    blockers: string[];
    settings_changed: ComparisonChange[];
    settings_unavailable: string[];
    inputs_changed?: string[];
  };
  metrics: Record<string, ComparisonMetric>;
  comparisons?: Partial<Record<RecordKind, ComparisonCheck>>;
  first_difference?: ComparisonDifference | null;
  data?: { equity: EquityPoint[] };
}

const labels = {
  title: ['回测对比', 'Backtest comparison'], baseline: ['基准', 'Baseline'], candidate: ['候选', 'Candidate'],
  comparable: ['可对比', 'Comparable'], incomparable: ['不可直接对比', 'Not directly comparable'],
  pairedScope: ['两次运行使用相同样本与记账币种。差值按候选减基准计算。', 'Both runs use the same sample and accounting currency. Deltas are candidate minus baseline.'],
  descriptive: ['分别显示原始结果。逐笔对比及差值需要相同样本与记账币种。', 'Each run is shown separately. Trade comparisons and deltas require the same sample and accounting currency.'],
  sampleMismatch: ['冻结行情内容不同', 'Frozen market data differs'], symbolMismatch: ['交易标的不同', 'Instruments differ'],
  sampleUnavailable: ['无法核实行情快照', 'Frozen market data cannot be verified'],
  scoringMismatch: ['绩效计分区间不同', 'Scoring windows differ'],
  eventMismatch: ['事件样本或版本不同', 'Event snapshots differ'],
  gate: ['事件开仓过滤', 'Entry gate'], gateOff: ['关闭过滤','Off'], gateIn: ['仅窗口内','Inside only'], gateOut: ['仅窗口外','Outside only'],
  periodMismatch: ['K 线周期不同', 'Bar timeframes differ'], policyMismatch: ['行情来源或调整口径不同', 'Market-data policies differ'],
  timeBasisMismatch: ['K 线时间口径不同', 'Bar time conventions differ'], sessionsMismatch: ['交易时段不同', 'Trading sessions differ'],
  currencyMismatch: ['记账币种不同', 'Accounting currencies differ'], currencyMissing: ['记账币种无法核实', 'Accounting currency is unavailable'],
  run: ['运行 ID', 'Run ID'], snapshot: ['冻结快照', 'Frozen snapshot'], draft: ['草稿 ID', 'Draft ID'],
  draftRevision: ['草稿修订', 'Draft revision'], parentRun: ['基准运行', 'Base run'], bars: ['K 线', 'Bars'],
  allSessions: ['全时段', 'All sessions'], regularSession: ['仅盘中', 'Regular session'],
  equity: ['账户净值', 'Account equity'], chartTime: ['K 线时间', 'Bar time'], fit: ['全样本', 'Fit sample'],
  axisHelp: ['方向键可逐根查看净值。', 'Use Left and Right to inspect equity by bar.'],
  equityEmpty: ['没有可绘制的配对净值。', 'No paired equity is available to chart.'],
  jumped: ['已定位至 {time}', 'Jumped to {time}'], jump: ['在净值图定位 {time}', 'Jump to {time} on the equity chart'],
  metrics: ['回测指标', 'Backtest metrics'], metric: ['指标', 'Metric'], delta: ['差值', 'Delta'],
  initialCapital: ['初始资金', 'Initial capital'], finalEquity: ['期末净值', 'Final equity'], realizedProfit: ['已实现盈亏', 'Realized P&L'],
  netProfit: ['净盈亏', 'Net P&L'], openProfit: ['持仓盈亏', 'Open P&L'], maxDrawdown: ['引擎最大回撤金额', 'Engine max drawdown amount'],
  drawdownPercent: ['引擎最大回撤', 'Engine max drawdown'],
  closeDrawdown: ['收盘净值最大回撤', 'Max closing equity drawdown'],
  pineVersion: ['Pine 版本', 'Pine version'], marginLong: ['多头保证金 (%)', 'Long margin (%)'],
  marginShort: ['空头保证金 (%)', 'Short margin (%)'], percentPoints: [' 个百分点', ' pp'],
  closedTrades: ['平仓笔数', 'Closed trades'], openTrades: ['持仓笔数', 'Open trades'], fills: ['归档成交腿', 'Archived entry and exit legs'],
  changes: ['成本、执行与输入设置', 'Costs, execution and inputs'], setting: ['设置', 'Setting'],
  inputsChanged: ['有变更的输入', 'Changed inputs'], engine: ['运行引擎', 'Engine'], strategyKind: ['策略类型', 'Strategy type'],
  warmupBars: ['预热 K 线数', 'Warm-up bars'],
  noChanges: ['可核实的成本与执行设置相同。', 'All verifiable cost and execution settings match.'],
  unknownSettings: ['无法核实的设置', 'Settings unavailable for comparison'],
  commissionType: ['手续费类型', 'Commission type'], commissionValue: ['手续费值', 'Commission value'],
  processOrdersOnClose: ['允许收盘成交', 'Close fills enabled'], calcOnOrderFills: ['成交后重算', 'Recalculate on fills'],
  slippage: ['滑点（tick）', 'Slippage (ticks)'], source: ['脚本版本', 'Script version'], cashPerOrder: ['按笔固定费用', 'Fixed charge per order'],
  tickSize: ['模拟最小变动价位', 'Simulation tick size'],
  defaultQtyType: ['默认下单规模类型', 'Default order size type'], defaultQtyValue: ['默认下单规模', 'Default order size'],
  fixedQty: ['固定数量', 'Fixed units'], cashQty: ['固定金额', 'Fixed cash'], equityQty: ['账户权益百分比', 'Percent of equity'],
  cashPerUnit: ['按单位固定费用', 'Fixed charge per unit'], commissionPercent: ['按百分比计费', 'Percentage fee'],
  yes: ['是', 'Yes'], no: ['否', 'No'],
  differences: ['逐项对比', 'Record comparisons'], check: ['核对项', 'Record'], status: ['结果', 'Outcome'], examined: ['核对条数', 'Items checked'],
  firstDifference: ['首次可核对差异', 'First observed difference'], entries: ['入场量（按 K 线与成交价汇总）', 'Entry size by bar and fill price'],
  exits: ['归档出场记录', 'Archived exits'], firstOverall: ['最早可核对差异', 'Earliest observed difference'],
  matched: ['一致', 'Match'], difference: ['有差异', 'Difference'], unavailable: ['无法核对', 'Unavailable'],
  index: ['第 {index} 条', 'Item {index}'], recordCount: ['记录数量', 'Row count'], entryTime: ['入场时间', 'Entry time'],
  exitTime: ['出场时间', 'Exit time'], entryPrice: ['入场价', 'Entry price'], exitPrice: ['出场价', 'Exit price'],
  side: ['方向', 'Side'], size: ['数量', 'Quantity'], commission: ['手续费', 'Commission'], profit: ['盈亏', 'P&L'], value: ['数值', 'Value'], price: ['成交价', 'Fill price'],
} as const;

type Label = keyof typeof labels;
const labelsByBlocker: Record<string, Label> = {
  data_hash_mismatch: 'sampleMismatch', symbol_mismatch: 'symbolMismatch', period_mismatch: 'periodMismatch',
  policy_mismatch: 'policyMismatch', time_basis_mismatch: 'timeBasisMismatch', trade_sessions_mismatch: 'sessionsMismatch',
  currency_mismatch: 'currencyMismatch', currency_unavailable: 'currencyMissing', sample_unavailable: 'sampleUnavailable', scoring_window_mismatch: 'scoringMismatch',
  event_input_mismatch: 'eventMismatch',
};
const recordLabels: Record<RecordKind, Label> = { entries: 'entries', exits: 'exits', open_trades: 'openTrades', equity: 'equity' };
const fieldLabels: Record<string, Label> = {
  entry_gate: 'gate',
  initial_capital: 'initialCapital', initialCapital: 'initialCapital', commission_type: 'commissionType', commissionType: 'commissionType',
  commission_value: 'commissionValue', commissionValue: 'commissionValue', process_orders_on_close: 'processOrdersOnClose',
  processOrdersOnClose: 'processOrdersOnClose', calc_on_order_fills: 'calcOnOrderFills', calcOnOrderFills: 'calcOnOrderFills',
  slippage: 'slippage', source_hash: 'source', count: 'recordCount', entryTime: 'entryTime', entry_time: 'entryTime', exitTime: 'exitTime',
  pine_version: 'pineVersion', margin_long: 'marginLong', margin_short: 'marginShort',
  tick_size: 'tickSize', default_qty_type: 'defaultQtyType', default_qty_value: 'defaultQtyValue',
  exit_time: 'exitTime', entryPrice: 'entryPrice', entry_price: 'entryPrice', exitPrice: 'exitPrice', exit_price: 'exitPrice',
  size: 'size', side: 'side', commission: 'commission', profit: 'profit', time: 'chartTime', value: 'value', price: 'price',
  engine: 'engine', strategy_kind: 'strategyKind', warmup_bars: 'warmupBars',
};
const enumValueLabels: Record<string, Label> = { percent: 'commissionPercent', cash_per_order: 'cashPerOrder', cash_per_contract: 'cashPerUnit',
  inside: 'gateIn', outside: 'gateOut', off: 'gateOff',
  fixed: 'fixedQty', cash: 'cashQty', percent_of_equity: 'equityQty' };
const metricLabels: [string, Label, 'currency' | 'count' | 'percent'][] = [
  ['initial_capital', 'initialCapital', 'currency'], ['final_equity', 'finalEquity', 'currency'], ['realized_profit', 'realizedProfit', 'currency'],
  ['net_profit', 'netProfit', 'currency'], ['open_profit', 'openProfit', 'currency'], ['max_drawdown', 'maxDrawdown', 'currency'],
  ['max_drawdown_percent', 'drawdownPercent', 'percent'], ['max_close_drawdown_percent', 'closeDrawdown', 'percent'],
  ['closed_trades', 'closedTrades', 'count'],
  ['open_trades', 'openTrades', 'count'], ['fill_records', 'fills', 'count'],
];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
function utcTime(value: unknown) {
  if (!finite(value)) return '—';
  const stamp = new Date(value * 1000);
  return Number.isFinite(stamp.getTime()) ? `${stamp.toISOString().slice(0, 19).replace('T', ' ')} UTC` : '—';
}

function lowerBound(points: readonly EquityPoint[], time: number) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (points[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function renderRunComparison(root: HTMLElement, data: RunComparison, initialLocale: Locale) {
  let locale = initialLocale;
  const say = (key: Label, values?: Record<string, string | number>) => labels[key][locale === 'en' ? 1 : 0]
    .replace(/\{(\w+)\}/g, (token, key: string) => values?.[key] === undefined ? token : String(values[key]));
  const named = (names: Record<string, Label>, key: string) => Object.hasOwn(names, key) ? say(names[key]) : key;
  const number = (value: number, digits = 2) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  const valueText = (value: ComparisonValue, field: string, side: Side) => {
    if (value == null) return '—';
    if (typeof value === 'boolean') return say(value ? 'yes' : 'no');
    if (!finite(value)) return typeof value === 'string' ? named(enumValueLabels, value) : '—';
    if (['time', 'entry_time', 'exit_time', 'entryTime', 'exitTime'].includes(field)) return utcTime(value);
    const result = number(value, 8);
    if (field === 'initial_capital' || field === 'initialCapital') return [result, data[side].currency].filter(Boolean).join(' ');
    return result;
  };

  const view = element('div', '', 'run-comparison-view');
  view.dataset.i18nIgnore = '';
  const header = element('div', '', 'run-comparison-head');
  const title = element('h3');
  const status = element('span', '', 'run-comparison-status');
  header.append(title, status);
  const runs = element('div', '', 'run-comparison-runs');
  const scope = element('div', '', 'run-comparison-scope');
  const chartFrame = element('div', '', 'run-comparison-chart');
  const chartHeader = element('div', '', 'run-comparison-chart-head');
  const chartTitle = element('h4');
  const legend = element('div', '', 'run-comparison-legend');
  const fit = element('button', '', 'run-comparison-button');
  fit.type = 'button';
  fit.dataset.action = 'fit-comparison';
  chartHeader.append(chartTitle, legend, fit);
  const plot = element('div', '', 'run-comparison-canvas');
  plot.tabIndex = 0;
  plot.setAttribute('role', 'region');
  const readout = element('dl', '', 'run-comparison-values');
  const announcement = element('p', '', 'run-comparison-announcement');
  announcement.setAttribute('role', 'status');
  chartFrame.append(chartHeader, plot, readout, announcement);
  const chartEmpty = element('p', '', 'run-comparison-note');
  const metrics = element('section', '', 'run-comparison-section');
  const changes = element('section', '', 'run-comparison-section');
  const differenceSection = element('section', '', 'run-comparison-section');
  view.append(header, runs, scope, chartFrame, chartEmpty, metrics, changes, differenceSection);
  root.replaceChildren(view);

  const equity = new Map<number, EquityPoint>();
  for (const row of data.comparable ? data.data?.equity ?? [] : []) {
    if (Number.isSafeInteger(row.time) && Number.isFinite(new Date(row.time * 1000).getTime())) equity.set(row.time, row);
  }
  const points = [...equity.values()].sort((left, right) => left.time - right.time);
  const hasChart = points.some(({ baseline, candidate }) => finite(baseline) || finite(candidate));
  const color = (variable: string) => getComputedStyle(view).getPropertyValue(variable).trim();
  const appearance = () => {
    const edge = color('--rc-edge');
    return {
      layout: { background: { type: ColorType.Solid, color: color('--rc-surface') }, textColor: color('--rc-muted'), attributionLogo: false },
      grid: { vertLines: { color: edge }, horzLines: { color: edge } },
      rightPriceScale: { borderColor: edge, minimumWidth: 64 },
      timeScale: { borderColor: edge, timeVisible: true },
    };
  };
  chartFrame.hidden = !hasChart;
  chartEmpty.hidden = !data.comparable || hasChart;
  const chart = hasChart ? createChart(plot, { ...appearance(), autoSize: true, crosshair: { mode: CrosshairMode.Normal } }) : undefined;
  const sideSeries = (side: Side, lineStyle: LineStyle) => chart?.addSeries(LineSeries, {
    color: color(`--rc-${side}`), lineWidth: 2, lineStyle, lastValueVisible: false, priceLineVisible: false,
  });
  const baselineLine = sideSeries('baseline', LineStyle.Solid);
  const candidateLine = sideSeries('candidate', LineStyle.Dashed);
  const seriesData = (side: Side) => points.map((row) => {
    const time = row.time as UTCTimestamp;
    const value = row[side];
    return finite(value) ? { time, value } : { time };
  });
  baselineLine?.setData(seriesData('baseline'));
  candidateLine?.setData(seriesData('candidate'));
  chart?.timeScale().fitContent();
  let activeTime = points.at(-1)?.time;
  let jumped = false;
  let previousReadout = '';

  function amount(value: number | null | undefined, currency?: string | null, signed = false) {
    if (!finite(value)) return '—';
    const base = `${signed && value > 0 ? '+' : ''}${number(value)}`;
    return [base, currency].filter(Boolean).join(' ');
  }

  function chartValues(time = activeTime) {
    const token = `${locale}:${time}`;
    if (previousReadout === token) return;
    previousReadout = token;
    const row = time === undefined ? undefined : equity.get(time);
    const values: [Label, string][] = [['chartTime', utcTime(time)], ['baseline', amount(row?.baseline, data.baseline.currency)],
      ['candidate', amount(row?.candidate, data.candidate.currency)]];
    readout.replaceChildren(...values.map(([label, value]) => {
      const group = element('div');
      group.append(element('dt', say(label)), element('dd', value));
      return group;
    }));
  }

  function jump(stamp: number, focus = false) {
    if (!chart || !baselineLine || !candidateLine || !points.length) return;
    const next = lowerBound(points, stamp);
    const after = points[next];
    const prior = points[next - 1];
    const index = !after || (prior && stamp - prior.time < after.time - stamp) ? next - 1 : next;
    const row = points[index];
    if (!row) return;
    activeTime = row.time;
    jumped = true;
    const timeScale = chart.timeScale();
    const range = timeScale.getVisibleLogicalRange();
    if (!range || index < range.from || index > range.to) {
      const width = Math.max(12, Math.min(100, range ? range.to - range.from : 60));
      const from = Math.min(Math.max(0, index - width / 2), Math.max(0, points.length - width));
      timeScale.setVisibleLogicalRange({ from, to: from + width });
    }
    if (finite(row.baseline)) chart.setCrosshairPosition(row.baseline, row.time as UTCTimestamp, baselineLine);
    else if (finite(row.candidate)) chart.setCrosshairPosition(row.candidate, row.time as UTCTimestamp, candidateLine);
    else chart.clearCrosshairPosition();
    chartValues(row.time);
    announcement.textContent = say('jumped', { time: utcTime(row.time) });
    if (focus) {
      chartFrame.scrollIntoView({ block: 'nearest' });
      plot.focus({ preventScroll: true });
    }
  }

  chart?.subscribeCrosshairMove((event) => {
    if (event.sourceEvent) chartValues(typeof event.time === 'number' && event.point ? event.time : activeTime);
  });
  plot.addEventListener('pointerleave', () => chartValues());
  plot.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const index = lowerBound(points, activeTime ?? 0) + (event.key === 'ArrowRight' ? 1 : -1);
    if (!points[index]) return;
    event.preventDefault();
    jump(points[index].time);
  });
  fit.onclick = () => chart?.timeScale().fitContent();

  function makeTable(headers: Label[], rows: HTMLElement[], context: Label) {
    const wrap = element('div', '', 'run-comparison-table-wrap');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', say(context));
    const table = element('table', '', 'run-comparison-table');
    const head = element('tr');
    for (const key of headers) {
      const cell = element('th', say(key));
      cell.scope = 'col';
      head.append(cell);
    }
    table.createTHead().append(head);
    table.createTBody().append(...rows);
    wrap.append(table);
    return wrap;
  }

  function labeledRow(text: string) {
    const row = element('tr');
    const title = element('th', text);
    title.scope = 'row';
    row.append(title);
    return row;
  }

  function runCard(side: Side) {
    const run = data[side];
    const card = element('article', '', 'run-comparison-card');
    card.dataset.side = side;
    const market = [run.symbol, run.period, run.engine, run.currency,
      run.trade_sessions === 'all' ? say('allSessions') : run.trade_sessions === 'intraday' ? say('regularSession') : undefined].filter(Boolean).join(' · ');
    card.append(element('span', say(side)), element('strong', run.name || run.run_id), element('span', market));
    const identity = element('dl');
    const fields: [Label, string][] = [['run', run.run_id], ['snapshot', run.snapshot_id], ['bars', finite(run.bars) ? number(run.bars, 0) : '—']];
    if (run.draft_id) fields.push(['draft', run.draft_id]);
    if (finite(run.draft_revision)) fields.push(['draftRevision', String(run.draft_revision)]);
    if (run.base_run_id) fields.push(['parentRun', run.base_run_id]);
    for (const [key, value] of fields) {
      const row = element('div');
      const detail = element('dd');
      detail.append(element('code', value));
      row.append(element('dt', say(key)), detail);
      identity.append(row);
    }
    if (finite(run.first_time) || finite(run.last_time)) card.append(element('span', `${utcTime(run.first_time)} → ${utcTime(run.last_time)}`));
    card.append(identity);
    return card;
  }

  function metricTable() {
    const headers: Label[] = ['metric', 'baseline', 'candidate'];
    if (data.comparable) headers.push('delta');
    const metricValue = (value: number | null | undefined, unit: string, currency?: string | null, delta = false) => {
      if (!finite(value)) return '—';
      if (unit === 'currency') return amount(value, currency, delta);
      const mark = delta && value > 0 ? '+' : '';
      if (unit === 'count') return `${mark}${number(value, 0)}`;
      return `${mark}${number(value)}${delta ? say('percentPoints') : '%'}`;
    };
    const rows = metricLabels.map(([key, label, unit]) => {
      const row = labeledRow(say(label));
      const values = data.metrics[key];
      row.insertCell().textContent = metricValue(values?.baseline, unit, data.baseline.currency);
      row.insertCell().textContent = metricValue(values?.candidate, unit, data.candidate.currency);
      if (data.comparable) row.insertCell().textContent = metricValue(values?.delta, unit, data.baseline.currency, true);
      return row;
    });
    return makeTable(headers, rows, 'metrics');
  }

  function changeRows() {
    const children: HTMLElement[] = [element('h4', say('changes'))];
    const settings = data.scope.settings_changed;
    if (settings.length) {
      const rows = settings.map(({ field, baseline, candidate }) => {
        const row = labeledRow(named(fieldLabels, field));
        row.insertCell().textContent = valueText(baseline, field, 'baseline');
        row.insertCell().textContent = valueText(candidate, field, 'candidate');
        return row;
      });
      children.push(makeTable(['setting', 'baseline', 'candidate'], rows, 'changes'));
    } else children.push(element('p', say('noChanges'), 'run-comparison-note'));
    if (data.scope.inputs_changed?.length) children.push(element('p', [say('inputsChanged'), ...data.scope.inputs_changed].join(' · '), 'run-comparison-note'));
    if (data.scope.settings_unavailable.length) children.push(element('p', [say('unknownSettings'),
      ...data.scope.settings_unavailable.map((key) => named(fieldLabels, key))].join(' · '), 'run-comparison-note'));
    return children;
  }

  function firstDifference(difference: ComparisonDifference) {
    const detail = element('div', '', 'run-comparison-first');
    const index = finite(difference.index) ? say('index', { index: number(difference.index + 1, 0) }) : '';
    detail.append(element('span', [named(fieldLabels, difference.field), index].filter(Boolean).join(' · ')));
    const stamp = difference.time;
    if (finite(stamp)) {
      if (hasChart) {
        const link = element('button', utcTime(stamp), 'run-comparison-jump');
        link.type = 'button';
        link.dataset.comparisonTime = String(stamp);
        link.setAttribute('aria-label', say('jump', { time: utcTime(stamp) }));
        link.onclick = () => jump(stamp, true);
        detail.append(link);
      } else detail.append(element('span', utcTime(stamp)));
    }
    const values = element('dl');
    values.append(element('dt', say('baseline')), element('dd', valueText(difference.baseline, difference.field, 'baseline')),
      element('dt', say('candidate')), element('dd', valueText(difference.candidate, difference.field, 'candidate')));
    detail.append(values);
    return detail;
  }

  function differenceRows() {
    const children: HTMLElement[] = [element('h4', say('differences'))];
    if (data.first_difference) {
      const first = element('div', '', 'run-comparison-scope');
      const kind = data.first_difference.kind;
      first.append(element('strong', [say('firstOverall'), kind && named(recordLabels, kind)].filter(Boolean).join(' · '), 'run-comparison-note'),
        firstDifference(data.first_difference));
      children.push(first);
    }
    const kinds = Object.keys(recordLabels) as RecordKind[];
    const rows = kinds.flatMap((kind) => {
      const evidence = data.comparisons?.[kind];
      if (!evidence) return [];
      const row = labeledRow(say(recordLabels[kind]));
      const state = row.insertCell();
      state.textContent = say(evidence.status);
      state.dataset.tone = evidence.status === 'difference' ? 'warning' : evidence.status === 'matched' ? 'positive' : '';
      row.insertCell().textContent = finite(evidence.checked) ? number(evidence.checked, 0) : '—';
      const first = row.insertCell();
      if (evidence.first_difference) first.append(firstDifference(evidence.first_difference));
      else first.textContent = '—';
      return [row];
    });
    if (rows.length) children.push(makeTable(['check', 'status', 'examined', 'firstDifference'], rows, 'differences'));
    return children;
  }

  function paint() {
    view.lang = locale;
    title.textContent = say('title');
    status.textContent = say(data.comparable ? 'comparable' : 'incomparable');
    status.dataset.tone = data.comparable ? 'positive' : 'warning';
    runs.replaceChildren(runCard('baseline'), runCard('candidate'));
    scope.replaceChildren(element('p', say(data.comparable ? 'pairedScope' : 'descriptive'), 'run-comparison-note'));
    if (data.scope.blockers.length) {
      const reasons = element('ul');
      reasons.append(...data.scope.blockers.map((reason) => element('li', named(labelsByBlocker, reason))));
      scope.append(reasons);
    }
    chartTitle.textContent = say('equity');
    fit.textContent = say('fit');
    plot.setAttribute('aria-label', `${say('equity')} · ${say('axisHelp')}`);
    chartEmpty.textContent = say('equityEmpty');
    legend.replaceChildren(...(['baseline', 'candidate'] as const).map((side) => {
      const key = element('span');
      key.append(element('i'), element('b', say(side)));
      return key;
    }));
    chart?.applyOptions({ localization: { locale, dateFormat: 'yyyy-MM-dd', timeFormatter: (stamp: unknown) => utcTime(stamp) } });
    chartValues();
    if (jumped) announcement.textContent = say('jumped', { time: utcTime(activeTime) });
    metrics.replaceChildren(element('h4', say('metrics')), metricTable());
    changes.replaceChildren(...changeRows());
    differenceSection.hidden = !data.comparable || (!data.comparisons && !data.first_difference);
    if (!differenceSection.hidden) differenceSection.replaceChildren(...differenceRows());
  }

  paint();
  return {
    dispose() { chart?.remove(); view.remove(); },
    setLocale(next: Locale) { locale = next; paint(); },
    refreshAppearance() {
      chart?.applyOptions(appearance());
      baselineLine?.applyOptions({ color: color('--rc-baseline') });
      candidateLine?.applyOptions({ color: color('--rc-candidate') });
    },
  };
}
