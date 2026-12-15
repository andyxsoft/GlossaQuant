import { renderBacktestAudit } from '../src/backtest-audit-view';
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, LineSeries, LineStyle,
  type SeriesMarker, type UTCTimestamp } from 'lightweight-charts';
import { buildBacktestPerformance, performanceReturn } from '../src/backtest-performance';
import type { BacktestPeriod } from '../src/backtest-periods';
import { createBacktestPeriodsView } from '../src/backtest-periods-view';
import { canFocusBacktestTrade, createBacktestTradeFocus, type BacktestTradeTarget } from '../src/backtest-trade-focus';
import { createBacktestTradeTable } from '../src/backtest-trade-table';
import type { Dataset } from '../src/data';
import { englishPineAuditWarnings } from '../src/pine';
import type { ClosedStrategyTrade, PineInputValue, StrategyResult, StrategyTrade } from '../src/pine';
import type { ResearchCoverage } from '../src/research-coverage';
import type { ResearchEvaluation } from '../src/backtest-performance';
import { renderRunComparison, type RunComparison } from '../src/run-comparison-view';

interface Comparison {
  field: string;
  status: string;
  checked?: number;
  first_difference?: { index?: number; key?: string; time?: number; primary?: unknown; secondary?: unknown };
}

interface ReportData {
  version: 1;
  locale: 'zh-CN' | 'en';
  run: {
    run_id: string;
    snapshot_id: string;
    name: string;
    created_at: string;
    engine: string;
    strategy_kind?: string;
    draft_id?: string;
    draft_revision?: number;
    base_run_id?: string | null;
    source?: string;
    symbol?: string | null;
    period?: string | null;
    time_basis?: string | null;
    price_basis?: 'forward';
    price_basis_as_of?: number;
    csv?: { file_name: string; sha256: string; excluded_rows: number; time_zone?: string; price_basis?: string; currency?: string; data_source?: string };
    data_hash?: string;
    coverage?: Partial<ResearchCoverage>;
    evaluation?: ResearchEvaluation;
    warnings?: string[];
    parameters?: Record<string, PineInputValue>;
  };
  dataset: Dataset;
  strategy: StrategyResult;
  inputs?: { title: string; value: PineInputValue }[];
  verification?: {
    verification_id?: string;
    engine: string;
    status: string;
    reason?: string;
    coverage?: string[];
    notes?: string[];
    comparisons?: Comparison[];
    equity?: StrategyResult['equity'];
  } | null;
}

interface ComparisonPage {
  version: 1;
  kind: 'run-comparison';
  locale: Locale;
  comparison: RunComparison;
}

const copy = {
  report: ['冻结回测报告', 'Frozen backtest report'],
  language: ['语言', 'Language'],
  chart: ['行情与净值', 'Price and equity'],
  periods: ['分期收益', 'Period returns'],
  trades: ['模拟成交', 'Simulated trades'],
  verification: ['独立复验', 'Independent verification'],
  sample: ['冻结样本', 'Frozen sample'],
  parameters: ['运行参数', 'Run parameters'],
  warnings: ['运行提示', 'Run notes'],
  initial: ['初始资金', 'Initial capital'],
  final: ['期末净值', 'Final equity'],
  yield: ['总收益率', 'Total return'],
  drawdown: ['引擎最大回撤', 'Engine max drawdown'],
  intrabar: ['柱内最大回撤', 'Max intrabar drawdown'],
  worstClose: ['收盘净值最大回撤', 'Max closing equity drawdown'],
  profit: ['已实现净盈亏', 'Realized net P&L'],
  closed: ['已平仓', 'Closed trades'],
  openTrades: ['持仓中', 'Open trades'],
  all: ['全样本', 'Fit sample'],
  recent: ['最近 120 根', 'Last 120 bars'],
  candles: ['K 线', 'Candlesticks'],
  equity: ['主引擎净值', 'Primary equity'],
  secondaryEquity: ['复验引擎净值', 'Verification equity'],
  equityMode: ['净值显示', 'Equity display'],
  equityCurrency: ['金额', 'Currency'],
  equityReturn: ['累计收益率', 'Cumulative return'],
  primaryReturn: ['主引擎收益率', 'Primary return'],
  verificationReturn: ['复验引擎收益率', 'Verification return'],
  closeDrawdown: ['收盘净值回撤', 'Closing equity drawdown'],
  benchmark: ['买入持有', 'Buy and hold'],
  benchmarkReturn: ['买入持有收益率', 'Buy-and-hold return'],
  excessReturn: ['相对基准收益', 'Excess return'],
  percentagePoints: ['{value} 个百分点', '{value} pp'],
  benchmarkMethod: [
    '基准以相同初始资金，在首根已确认 K 线收盘时买入并持有至末根收盘，沿用冻结样本的价格口径。按价格变化估值，交易费用、额外现金分红和汇率调整均设为零。',
    'Buy and hold invests the same initial capital from the first confirmed close through the last, using the frozen sample’s price basis. The benchmark tracks price changes with zero trading costs, additional cash dividends, and exchange-rate adjustments.',
  ],
  chartHint: ['图表可缩放，方向键可逐根查看。', 'Zoom the chart or use Left and Right to inspect bars.'],
  chartEmpty: ['当前样本没有可绘制的 K 线。', 'No bars are available to chart in this sample.'],
  chartSelection: ['定位至 {time}', 'Jumped to {time}'],
  periodSelection: ['定位至区间 {from} 至 {through}', 'Focused range {from} to {through}'],
  tradeEntrySelection: ['第 {number} 笔交易入场 · {time}', 'Trade {number} entry · {time}'],
  tradeExitSelection: ['第 {number} 笔交易出场 · {time}', 'Trade {number} exit · {time}'],
  tradeRangeSelection: ['第 {number} 笔交易 · {from} 至 {to}', 'Trade {number} · {from} to {to}'],
  tradeEntryMarker: ['入场', 'Entry'],
  tradeExitMarker: ['出场', 'Exit'],
  bar: ['K 线时间', 'Bar time'],
  open: ['开', 'Open'],
  high: ['高', 'High'],
  low: ['低', 'Low'],
  close: ['收', 'Close'],
  runId: ['运行 ID', 'Run ID'],
  draftId: ['策略草稿', 'Strategy draft'],
  draftRevision: ['草稿修订', 'Draft revision'],
  baseRunId: ['基线运行', 'Baseline run'],
  snapshotId: ['快照 ID', 'Snapshot ID'],
  dataHash: ['行情摘要', 'Data hash'],
  generated: ['运行时间', 'Run created'],
  engine: ['运行引擎', 'Engine'],
  strategyKind: ['策略类型', 'Strategy type'],
  symbol: ['标的', 'Symbol'],
  period: ['周期', 'Timeframe'],
  source: ['样本来源', 'Sample source'],
  timeBasis: ['时间口径', 'Time basis'],
  priceBasis: ['价格口径', 'Price basis'],
  forwardPrices: ['长桥前复权', 'Longbridge forward-adjusted'],
  forwardRetrieved: ['复权数据采集时间', 'Adjusted data retrieved'],
  forwardCaveat: [
    '前复权按采集时长桥可用的公司行动重算历史价格。成交价格为复权模拟值，样本可能包含在回测日期之后才发生的公司行动。',
    'Longbridge recalculates historical prices with the corporate actions available at retrieval. Simulated fills use adjusted prices, which may reflect actions that occurred after the simulated trade date.',
  ],
  marketSessions: ['交易时段', 'Trade sessions'],
  allSessions: ['全时段', 'All sessions'],
  regular: ['仅盘中', 'Regular session'],
  providerTime: ['供应商 UTC 时间', 'Provider timestamps in UTC'],
  exchangeDates: ['交易所日期的 UTC 标签', 'Exchange dates labeled in UTC'],
  chartTime: ['冻结图表标签', 'Frozen chart time labels'],
  demoTime: ['演示数据 UTC 时间', 'Demo timestamps in UTC'],
  csvBarOpen: ['CSV 开盘时标转 UTC', 'CSV opening timestamps converted to UTC'],
  csvBarClose: ['CSV 收盘时标转 UTC K 线区间', 'CSV closing timestamps converted to UTC bar intervals'],
  csvTradingDate: ['CSV 交易日 UTC 标签', 'CSV trading dates labeled in UTC'],
  cached: ['本地长桥缓存', 'Local Longbridge cache'],
  current: ['冻结图表快照', 'Frozen chart snapshot'],
  demo: ['演示数据', 'Demo data'],
  csv: ['本地 CSV', 'Local CSV'],
  csvFile: ['最近导入文件', 'Last imported file'],
  csvHash: ['文件 SHA-256', 'File SHA-256'],
  csvTimeZone: ['来源时区', 'Source time zone'],
  csvPriceBasis: ['CSV 申报价格口径', 'Declared CSV price basis'],
  csvUnadjusted: ['未复权', 'Unadjusted'],
  csvForward: ['前复权', 'Forward-adjusted'],
  csvBackward: ['后复权', 'Backward-adjusted'],
  csvUnknown: ['未声明', 'Undeclared'],
  csvCurrency: ['CSV 申报币种', 'Declared CSV currency'],
  stockTicker: ['来源代码', 'Provider symbol'], stockBatch: ['本机历史批次', 'Local history batch'],
  csvSource: ['文件声明来源', 'File-declared source'], stockCurrency: ['行情币种', 'Quote currency'],
  tencent: ['腾讯行情', 'Tencent Quotes'], splitAdjusted: ['拆股调整', 'Split-adjusted'],
  stockUnadjusted: ['不复权', 'Unadjusted'],
  csvExcluded: ['最近导入排除未确认 K 线', 'Unconfirmed bars excluded in last import'],
  bars: ['样本 K 线', 'Sample bars'],
  requestedFrom: ['请求起点（含）', 'Requested start (inclusive)'],
  requestedTo: ['请求终点（不含）', 'Requested end (exclusive)'],
  scoringWindow: ['实际计分范围', 'Actual scoring window'],
  warmupWindow: ['实际预热范围', 'Actual warm-up window'],
  trainingWindow: ['声明的训练范围（不含终点）', 'Declared training window (exclusive end)'],
  first: ['首根 K 线', 'First bar'],
  last: ['末根 K 线', 'Last bar'],
  calendar: ['交易日历', 'Trading calendar'],
  calendarVerified: ['已核对', 'Checked'],
  calendarPartial: ['部分已知', 'Partially known'],
  calendarUnknown: ['未知', 'Unknown'],
  calendarNa: ['不适用', 'Unavailable for this sample'],
  calendarDates: ['日历区间', 'Calendar dates'],
  missingDays: ['无样本 K 线的交易日', 'Trading dates without sample bars'],
  unknownDays: ['日历未知的日期', 'Dates with unknown calendar'],
  intradayCoverage: ['盘中覆盖核验', 'Intraday coverage check'],
  intradayGaps: ['盘中疑似缺口', 'Suspected intraday gaps'],
  intradayEdges: ['时段边界覆盖不足', 'Incomplete session coverage'],
  orderFill: ['撮合规则', 'Fill timing'],
  fillClose: ['允许收盘成交', 'Close fills enabled'],
  fillNext: ['下一可用 K 线起成交', 'Orders fill from the next available bar'],
  commission: ['手续费', 'Commission'],
  defaultQty: ['默认下单规模', 'Default order size'],
  fixedQty: ['单位', 'units'],
  percentOfEquity: ['账户权益 %', '% of equity'],
  perOrder: ['每笔', 'per order'],
  perUnit: ['每单位', 'per unit'],
  slip: ['滑点（tick）', 'Slippage (ticks)'],
  simulationTick: ['模拟最小变动价位', 'Simulation tick size'],
  recalculate: ['成交后重算', 'Recalculate on fills'],
  fast: ['快线周期', 'Fast length'],
  slow: ['慢线周期', 'Slow length'],
  quantity: ['数量', 'Quantity'],
  template: ['策略模板', 'Strategy template'],
  yes: ['是', 'Yes'],
  no: ['否', 'No'],
  entryTime: ['入场时间', 'Entry time'],
  entryPrice: ['入场价', 'Entry price'],
  exitTime: ['出场时间', 'Exit time'],
  exitPrice: ['出场价', 'Exit price'],
  tradeProfit: ['已实现盈亏', 'Realized P&L'],
  jump: ['定位至图表 {time}', 'Jump to {time} on the chart'],
  matched: ['已复验一致', 'Verified match'],
  difference: ['检测到差异', 'Differences found'],
  unsupported: ['超出复验范围', 'Outside verification scope'],
  unavailable: ['复验引擎未就绪', 'Verification engine unavailable'],
  not_covered: ['样本未覆盖复验条件', 'Sample outside verification coverage'],
  noVerification: ['这次运行没有保存独立复验结果。', 'No independent verification was saved for this run.'],
  verificationId: ['复验 ID', 'Verification ID'],
  checked: ['核对条数', 'Items checked'],
  field: ['核对项', 'Comparison'],
  status: ['结果', 'Outcome'],
  firstDifference: ['首次差异', 'First difference'],
  primaryValue: ['主引擎', 'Primary'],
  secondaryValue: ['复验引擎', 'Verification'],
  rowIndex: ['第 {row} 条', 'Item {row}'],
  verificationCoverage: ['核对范围', 'Verification scope'],
  openPosition: ['期末仓位', 'Final position'],
  equityPerBar: ['逐根净值', 'Bar-by-bar equity'],
  numericValue: ['数值', 'Value'],
  recordCount: ['记录数量', 'Row count'],
  invalid: ['无法打开这份回测报告。', 'This backtest report could not be opened.'],
  credit: ['图表由 TradingView 提供', 'Charting by TradingView'],
  notices: ['开源许可', 'Open-source notices'],
} as const;

type Copy = keyof typeof copy;
type Locale = ReportData['locale'];
type ValueMap = Record<string, string | number>;
type EquityMode = 'equity' | 'return' | 'drawdown';
type EquityPoint = { time: number; value: number };
const pageSize = 20;
const marketColor = '#087763';
const downColor = '#b34156';
const secondColor = '#946323';
const benchmarkColor = '#4658a2';
const knownTimeBasis: Record<string, Copy> = {
  provider_utc: 'providerTime', exchange_date_label_utc: 'exchangeDates', current_chart_labels: 'chartTime', synthetic_utc: 'demoTime',
  csv_bar_open_utc: 'csvBarOpen', csv_bar_close_utc: 'csvBarClose', csv_trading_date_utc: 'csvTradingDate',
};
const knownSources: Record<string, Copy> = { cache: 'cached', current: 'current', demo: 'demo', csv: 'csv' };
const knownCsvPriceBasis: Record<string, Copy> = { unadjusted: 'csvUnadjusted', forward: 'csvForward', backward: 'csvBackward', unknown: 'csvUnknown' };
const knownCalendars: Record<string, Copy> = { verified: 'calendarVerified', partial: 'calendarPartial', unavailable: 'calendarUnknown', not_applicable: 'calendarNa' };
const knownVerification: Record<string, Copy> = {
  matched: 'matched', difference: 'difference', unsupported: 'unsupported', unavailable: 'unavailable', not_covered: 'not_covered',
};
const knownComparisons: Record<string, Copy> = {
  closed_trades: 'closed', open_trades: 'openTrades', equity: 'equityPerBar', position_size: 'openPosition',
  entryTime: 'entryTime', exitTime: 'exitTime', entryPrice: 'entryPrice', exitPrice: 'exitPrice', size: 'quantity',
  commission: 'commission', profit: 'tradeProfit', value: 'numericValue', count: 'recordCount', positionSize: 'openPosition', time: 'bar',
};
const knownParameters: Record<string, Copy> = {
  template: 'template', fast: 'fast', slow: 'slow', quantity: 'quantity', initial_capital: 'initial', commission_percent: 'commission',
};
const englishVerificationNotes: Record<string, string> = {
  '无法读取已保存的独立复验。': 'The saved independent verification could not be read.',
  '已平仓逐笔记录': 'Closed trades', '未平仓记录': 'Open trades', '逐根账户净值': 'Bar-by-bar equity', '期末仓位': 'Final position',
  '两边同名数值指标': 'Matching numeric indicator outputs', '两边同名显式信号': 'Matching explicit signal outputs',
  '逐笔记录比较冻结 K 线标签、成交价、数量、合计费用与盈亏。': 'Trade comparison uses frozen bar timestamps, fill prices, quantities, total fees and P&L.',
  '量价金额容差为绝对 0.000001 加相对 1e-10。': 'The absolute tolerance is 0.000001 plus a relative tolerance of 1e-10.',
  '原始委托、盘口、实际交易所成交时点、日历与公司行动未纳入本次核对。': 'Order intents, order books, exchange fill times, calendars and corporate actions were outside this verification.',
  '没有同名显式信号输出，内部信号未核对。': 'Verification requires matching explicit signal outputs to compare internal signals.',
};

function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
function validTime(value: unknown): value is number { return finite(value) && Number.isFinite(new Date(value * 1000).getTime()); }
function closedTrade(trade: StrategyTrade): trade is ClosedStrategyTrade { return 'exitTime' in trade; }

function element<K extends keyof HTMLElementTagNameMap>(tag: K, value = '', className = '') {
  const result = document.createElement(tag);
  result.className = className;
  result.textContent = value;
  return result;
}

function field(label: string, value: string, options: { tone?: string; code?: boolean } = {}) {
  const row = element('div');
  const detail = element('dd');
  if (options.tone) detail.dataset.tone = options.tone;
  if (options.code) detail.append(element('code', value));
  else detail.textContent = value;
  row.append(element('dt', label), detail);
  return row;
}

function sortedTimes<T extends { time: number }>(data: readonly T[]) {
  const points = new Map<number, T>();
  for (const row of data) if (validTime(row.time)) points.set(row.time, row);
  return [...points.values()].sort((first, second) => first.time - second.time);
}

function lowerBound(times: readonly number[], target: number) {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const index = (low + high) >>> 1;
    if (times[index] < target) low = index + 1;
    else high = index;
  }
  return low;
}

function readData() {
  try {
    const source = document.getElementById('report-data')?.textContent;
    const data = source ? JSON.parse(source) as ReportData | ComparisonPage : undefined;
    if (data?.version !== 1) return;
    if ('kind' in data && data.kind === 'run-comparison' && typeof data.comparison?.comparable === 'boolean'
      && typeof data.comparison.baseline?.run_id === 'string' && typeof data.comparison.candidate?.run_id === 'string'
      && Array.isArray(data.comparison.scope?.blockers) && data.comparison.metrics) return data;
    if ('run' in data && typeof data.run?.name === 'string' && Array.isArray(data.dataset?.candles) && data.strategy) return data;
  } catch { /* The report displays a readable failure when the embedded data is damaged. */ }
}

function showComparison(root: HTMLElement, data: ComparisonPage) {
  const header = element('header', '', 'report-hero');
  const title = element('h1');
  const language = element('label', '', 'report-language');
  const languageLabel = element('span');
  const select = element('select');
  select.append(new Option('简体中文', 'zh-CN'), new Option('English', 'en'));
  language.append(languageLabel, select);
  header.append(title, language);
  const view = element('div', '', 'report-comparison-content');
  const footer = element('footer', '', 'report-footer');
  const credit = element('a');
  credit.href = 'https://www.tradingview.com/';
  credit.rel = 'noreferrer';
  const notices = document.getElementById('report-notices');
  const disclosure = element('details');
  const disclosureTitle = element('summary');
  footer.append(credit);
  if (notices instanceof HTMLTemplateElement) {
    disclosure.append(disclosureTitle, notices.content.cloneNode(true));
    footer.append(disclosure);
  }
  root.append(header, view, footer);
  select.value = data.locale === 'en' ? 'en' : 'zh-CN';
  const comparison = renderRunComparison(view, data.comparison, select.value === 'en' ? 'en' : 'zh-CN');
  function applyLanguage() {
    const locale: Locale = select.value === 'en' ? 'en' : 'zh-CN';
    const index = locale === 'en' ? 1 : 0;
    title.textContent = locale === 'en' ? 'Backtest comparison' : '回测对照';
    document.documentElement.lang = locale;
    document.title = title.textContent;
    languageLabel.textContent = copy.language[index];
    credit.textContent = copy.credit[index];
    disclosureTitle.textContent = copy.notices[index];
    comparison.setLocale(locale);
  }
  select.addEventListener('change', applyLanguage);
  applyLanguage();
}

function showReport(root: HTMLElement, data: ReportData) {
  const { run, dataset, strategy, verification } = data;
  let locale: Locale = data.locale === 'en' ? 'en' : 'zh-CN';
  const say = (key: Copy, values?: ValueMap) => copy[key][locale === 'en' ? 1 : 0].replace(/\{(\w+)\}/g,
    (token, name: string) => values?.[name] === undefined ? token : String(values[name]));
  const mapped = (labels: Record<string, Copy>, key?: string | null) => key && Object.hasOwn(labels, key) ? say(labels[key]) : key || '—';
  const count = (value: unknown) => finite(value) ? new Intl.NumberFormat(locale).format(value) : '—';
  const amount = (value: unknown) => finite(value) ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value) : '—';
  const precise = (value: unknown) => finite(value) ? new Intl.NumberFormat(locale, { maximumSignificantDigits: 10 }).format(value) : '—';
  const currency = (value: unknown) => [amount(value), strategy.currency].filter(Boolean).join(' ');
  const signed = (value: unknown) => finite(value) && value !== 0 ? value > 0 ? 'positive' : 'negative' : '';
  const percent = (value: unknown) => finite(value) ? `${amount(value)}%` : '—';
  const time = (value: unknown, showClock = dataset.interval < 86_400) => {
    if (!validTime(value)) return '—';
    const timestamp = new Date(value * 1000).toISOString();
    if (!showClock) return timestamp.slice(0, 10);
    return `${timestamp.slice(0, dataset.interval < 60 ? 19 : 16).replace('T', ' ')} UTC`;
  };
  const isoTime = (value?: string | null) => value && !Number.isNaN(Date.parse(value)) ? time(Date.parse(value) / 1000, true) : '—';
  function inputValue(value: unknown) {
    if (typeof value === 'boolean') return say(value ? 'yes' : 'no');
    if (finite(value)) return precise(value);
    if (typeof value === 'string') return value;
    return '—';
  }

  root.innerHTML = `
    <header class="report-hero">
      <div><p class="report-caption" data-copy="report"></p><h1 id="report-name"></h1><p class="report-hero-detail"></p></div>
      <label class="report-language"><span data-copy="language"></span>
        <select id="report-locale"><option value="zh-CN">简体中文</option><option value="en">English</option></select>
      </label>
      <nav class="report-nav">
        <a href="#report-chart" data-copy="chart"></a><a href="#report-periods" data-copy="periods"></a>
        <a href="#report-trades" data-copy="trades"></a>
        <a href="#report-verification" data-copy="verification"></a><a href="#report-sample" data-copy="sample"></a>
      </nav>
    </header>
    <dl id="report-metrics" class="report-metrics"></dl>
    <div id="report-audit"></div>
    <div class="report-columns">
      <section id="report-chart" class="report-panel" aria-labelledby="report-chart-title">
        <header class="report-panel-header"><div><h2 id="report-chart-title" data-copy="chart"></h2><p id="report-range"></p></div>
          <div class="report-actions"><button class="report-button" type="button" data-action="fit" data-copy="all"></button>
            <button class="report-button" type="button" data-action="recent" data-copy="recent"></button>
            <label class="report-equity-mode" hidden><span class="report-sr-only" data-copy="equityMode"></span>
              <select id="report-equity-mode" class="report-button">
                <option value="equity" data-copy="equityCurrency"></option>
                <option value="return" data-copy="equityReturn"></option>
                <option value="drawdown" data-copy="closeDrawdown"></option>
              </select>
            </label>
            <button class="report-button report-benchmark-toggle" type="button" data-action="benchmark" data-copy="benchmark"
              aria-pressed="true" hidden></button>
          </div></header>
        <dl id="report-chart-values" class="report-chart-values"></dl>
        <div id="report-chart-canvas" class="report-chart-host" role="region" aria-labelledby="report-chart-title" aria-describedby="report-chart-hint" tabindex="0"></div>
        <p class="report-section-body report-note" id="report-chart-empty" data-copy="chartEmpty" hidden></p>
        <div class="report-chart-legend">
          <span data-copy="candles"></span><span id="report-primary-line" hidden><i></i><b></b></span>
          <span id="report-secondary-line" hidden><i data-line="secondary"></i><b></b></span>
          <span id="report-benchmark-line" hidden><i data-line="benchmark"></i><b data-copy="benchmark"></b></span>
          <p id="report-chart-hint" class="report-chart-hint" data-copy="chartHint"></p>
        </div>
        <div class="report-benchmark" id="report-benchmark" hidden>
          <dl class="report-benchmark-metrics"></dl><p class="report-note" data-copy="benchmarkMethod"></p>
        </div>
        <p id="report-chart-selection" class="report-sr-only" role="status"></p>
      </section>
      <aside class="report-context">
        <section id="report-sample" class="report-panel" aria-labelledby="report-sample-title">
          <header class="report-panel-header"><h2 id="report-sample-title" data-copy="sample"></h2></header>
          <dl class="report-defs" id="report-run-meta"></dl>
        </section>
        <section id="report-parameters" class="report-panel" aria-labelledby="report-parameters-title">
          <header class="report-panel-header"><h2 id="report-parameters-title" data-copy="parameters"></h2></header>
          <dl class="report-defs"></dl>
        </section>
      </aside>
    </div>
    <div class="report-panel" id="report-periods">
      <div id="report-period-table" class="report-period-table"></div>
    </div>
    <section class="report-panel report-trades" id="report-trades" aria-labelledby="report-trades-title">
      <header class="report-panel-header"><h2 id="report-trades-title" data-copy="trades"></h2></header>
      <div id="report-trade-table" class="report-trade-table"></div>
    </section>
    <section id="report-verification" class="report-panel" aria-labelledby="report-verification-title">
      <header class="report-panel-header"><div><h2 id="report-verification-title" data-copy="verification"></h2><p id="report-verification-meta"></p></div>
        <span class="report-state" id="report-verification-status" hidden></span></header>
      <div class="report-section-body" id="report-verification-notes"></div>
      <div class="report-table-wrap" role="region" aria-labelledby="report-verification-title" tabindex="0" hidden>
        <table class="report-table"><thead><tr><th scope="col" data-copy="field"></th><th scope="col" data-copy="status"></th>
          <th scope="col" data-copy="checked"></th><th scope="col" data-copy="firstDifference"></th>
        </tr></thead><tbody></tbody></table>
      </div>
    </section>
    <section class="report-panel" id="report-warnings" aria-labelledby="report-warnings-title" hidden>
      <header class="report-panel-header"><h2 id="report-warnings-title" data-copy="warnings"></h2></header>
      <div class="report-section-body"></div>
    </section>
    <footer class="report-footer"><span id="report-footer-id"></span><a href="https://www.tradingview.com/" data-copy="credit"></a>
      <details id="report-library-notices" hidden><summary data-copy="notices"></summary></details></footer>`;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const button = (action: string) => find<HTMLButtonElement>(`[data-action="${action}"]`);
  const notice = document.getElementById('report-notices');
  if (notice instanceof HTMLTemplateElement) {
    const disclosure = find('#report-library-notices');
    disclosure.append(notice.content.cloneNode(true));
    disclosure.hidden = false;
  }
  const candles = sortedTimes(dataset.candles).filter((bar) => [bar.open, bar.high, bar.low, bar.close].every(finite));
  const performance = buildBacktestPerformance(dataset, strategy);
  const primaryEquity = performance.equity.filter(({ time }) => validTime(time));
  const secondaryEquity = sortedTimes(verification?.equity ?? []).filter(({ value }) => finite(value));
  const benchmark = candles.length === dataset.candles.length ? performance.benchmark : [];
  const closeDrawdown = performance.drawdown.filter(({ time }) => validTime(time));
  const byTime = new Map<number, Dataset['candles'][number]>(candles.map((bar) => [bar.time, bar]));
  const equityByTime = new Map(primaryEquity.map(({ time, value }) => [time, value]));
  const referenceByTime = new Map(secondaryEquity.map(({ time, value }) => [time, value]));
  const benchmarkByTime = new Map(benchmark.map(({ time, value }) => [time, value]));
  const drawdownByTime = new Map(closeDrawdown.map(({ time, value }) => [time, value]));
  const times = [...new Set([...byTime.keys(), ...equityByTime.keys(), ...referenceByTime.keys()])].sort((a, b) => a - b);
  const barTimes = candles.map(({ time }) => Number(time));
  const frozenBars = new Set(barTimes);
  const tradeResult = {
    openTrades: Array.isArray(strategy.openTrades) ? strategy.openTrades : [],
    closedTrades: Array.isArray(strategy.closedTrades) ? strategy.closedTrades : [],
    currency: strategy.currency,
  };
  const trades = [...tradeResult.openTrades.slice().reverse(), ...tradeResult.closedTrades.slice().reverse()];
  const plot = find('#report-chart-canvas');
  const equityModeControl = find<HTMLSelectElement>('#report-equity-mode');
  const canChangeUnits = performance.initialCapital !== undefined;
  const benchmarkToggle = button('benchmark');
  const primaryLegend = find('#report-primary-line');
  const secondaryLegend = find('#report-secondary-line');
  const benchmarkLegend = find('#report-benchmark-line');
  let chart: ReturnType<typeof createChart> | undefined;
  let price: ReturnType<typeof addPrices> | undefined;
  let primaryLine: ReturnType<typeof addEquityLine> | undefined;
  let verificationLine: ReturnType<typeof addEquityLine> | undefined;
  let benchmarkLine: ReturnType<typeof addEquityLine> | undefined;
  let equityMode: EquityMode = 'equity';
  let showBenchmark = true;
  let activeTime = barTimes.at(-1);
  let activeTrade: BacktestTradeTarget | undefined;
  let activePeriod: Pick<BacktestPeriod, 'from' | 'through'> | undefined;
  let hasJumped = false;
  let currentReadout = '';

  function addPrices(target: ReturnType<typeof createChart>) {
    const precision = candles.some((bar) => [bar.open, bar.high, bar.low, bar.close].some((value) => value !== 0 && Math.abs(value) < .1)) ? 6 : 3;
    return target.addSeries(CandlestickSeries, {
      upColor: marketColor, downColor, borderVisible: false, wickUpColor: marketColor, wickDownColor: downColor,
      lastValueVisible: false, priceLineVisible: false, priceFormat: { type: 'price', precision, minMove: 10 ** -precision },
    });
  }

  function addEquityLine(target: ReturnType<typeof createChart>, color: string, lineStyle: LineStyle) {
    return target.addSeries(LineSeries, { color, lineStyle, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, 1);
  }

  function returnPercent(value: unknown) {
    const start = performance.initialCapital;
    return start !== undefined && finite(value) ? performanceReturn(value, start) : undefined;
  }

  function axisPoints(points: readonly EquityPoint[], relative: boolean) {
    return points.flatMap(({ time, value }) => {
      const plotted = relative ? returnPercent(value) : value;
      return finite(plotted) ? [{ time: time as UTCTimestamp, value: plotted }] : [];
    });
  }

  function paintEquityVisibility() {
    const drawdown = equityMode === 'drawdown';
    primaryLegend.hidden = !primaryLine;
    primaryLegend.toggleAttribute('data-drawdown', drawdown);
    primaryLegend.querySelector('b')!.textContent = say(drawdown ? 'closeDrawdown' : equityMode === 'return' ? 'primaryReturn' : 'equity');
    secondaryLegend.hidden = !verificationLine || drawdown;
    secondaryLegend.querySelector('b')!.textContent = say(equityMode === 'return' ? 'verificationReturn' : 'secondaryEquity');
    const benchmarkVisible = showBenchmark && !drawdown && Boolean(benchmarkLine);
    benchmarkLegend.hidden = !benchmarkVisible;
    benchmarkToggle.disabled = drawdown;
    benchmarkToggle.setAttribute('aria-pressed', String(benchmarkVisible));
    verificationLine?.applyOptions({ visible: !drawdown });
    benchmarkLine?.applyOptions({ visible: benchmarkVisible });
  }

  function paintEquityMode() {
    const drawdown = equityMode === 'drawdown';
    const relative = equityMode === 'return';
    const priceFormat = equityMode === 'equity'
      ? { type: 'price', precision: 2, minMove: .01 } as const
      : { type: 'custom', minMove: .01, formatter: percent } as const;
    const range = chart?.timeScale().getVisibleLogicalRange();
    primaryLine?.applyOptions({ color: drawdown ? downColor : marketColor, priceFormat });
    primaryLine?.setData(axisPoints(drawdown ? closeDrawdown : primaryEquity, relative));
    if (!drawdown) {
      verificationLine?.applyOptions({ priceFormat });
      verificationLine?.setData(axisPoints(secondaryEquity, relative));
      benchmarkLine?.applyOptions({ priceFormat });
      benchmarkLine?.setData(axisPoints(benchmark, relative));
    }
    paintEquityVisibility();
    if (range) chart?.timeScale().setVisibleLogicalRange(range);
  }

  function markers() {
    const marks = new Map<string, SeriesMarker<UTCTimestamp>>();
    for (const trade of trades) {
      const entry = byTime.get(trade.entryTime);
      const exit = closedTrade(trade) && byTime.get(trade.exitTime);
      const short = trade.size < 0;
      if (entry) marks.set(`${entry.time}:entry:${short}`, { time: entry.time, position: short ? 'aboveBar' : 'belowBar',
        shape: short ? 'arrowDown' : 'arrowUp', color: short ? downColor : marketColor, size: 1 });
      if (exit) marks.set(`${exit.time}:exit:${short}`, { time: exit.time, position: short ? 'belowBar' : 'aboveBar',
        shape: 'circle', color: short ? marketColor : downColor, size: .8 });
    }
    return [...marks.values()].sort((a, b) => a.time - b.time);
  }

  if (candles.length) {
    chart = createChart(plot, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#ffffff' }, textColor: '#526870', attributionLogo: false },
      grid: { vertLines: { color: '#e8efee' }, horzLines: { color: '#e8efee' } },
      rightPriceScale: { borderColor: '#dce6e5', minimumWidth: 75 },
      timeScale: { borderColor: '#dce6e5', timeVisible: dataset.interval < 86_400, secondsVisible: dataset.interval < 60, lockVisibleTimeRangeOnResize: true },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#738d89' }, horzLine: { color: '#738d89' } },
    });
    price = addPrices(chart);
    price.setData(candles);
    createSeriesMarkers(price, markers());
    if (primaryEquity.length || secondaryEquity.length || benchmark.length) {
      if (primaryEquity.length) primaryLine = addEquityLine(chart, marketColor, LineStyle.Solid);
      if (secondaryEquity.length) verificationLine = addEquityLine(chart, secondColor, LineStyle.Dashed);
      if (benchmark.length) benchmarkLine = addEquityLine(chart, benchmarkColor, LineStyle.Dashed);
      equityModeControl.options[1].disabled = !canChangeUnits;
      equityModeControl.options[2].disabled = !closeDrawdown.length;
      find('.report-equity-mode').hidden = !canChangeUnits && !closeDrawdown.length;
      benchmarkToggle.hidden = !benchmarkLine;
      paintEquityMode();
      const [pricePane, equityPane] = chart.panes();
      pricePane.setStretchFactor(2.8);
      equityPane?.setStretchFactor(1.2);
    }
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove((event) => {
      if (!event.sourceEvent) return;
      const displayed = typeof event.time === 'number' && event.point ? event.time : activeTime;
      chartReadout(displayed);
    });
    plot.addEventListener('pointerleave', () => chartReadout(activeTime));
  } else {
    plot.hidden = find('.report-chart-legend').hidden = find('#report-chart-values').hidden = true;
    find('#report-chart-empty').hidden = false;
    button('fit').disabled = button('recent').disabled = true;
  }
  find('#report-benchmark').hidden = !benchmarkLine;
  const focus = chart && createBacktestTradeFocus(chart, () => price, () => ({ entry: marketColor, exit: downColor, line: secondColor }));
  const tradeTable = createBacktestTradeTable(find('#report-trade-table'), {
    pageSize,
    canNavigate: (target) => Boolean(focus) && canFocusBacktestTrade(target, frozenBars),
    navigate: navigateTrade,
    clear: clearTradeFocus,
  });
  tradeTable.set({ result: tradeResult, interval: dataset.interval, identity: run.run_id });
  const periodsHost = find('#report-period-table');
  const periodsView = createBacktestPeriodsView(periodsHost, { locale: () => locale, navigate: navigatePeriod });
  periodsView.set(dataset, performance);
  find('a[href="#report-periods"]').addEventListener('click', () => {
    const disclosure = periodsHost.querySelector('details');
    if (disclosure) disclosure.open = true;
  });

  function chartReadout(value?: number) {
    const key = `${locale}:${equityMode}:${showBenchmark}:${value ?? ''}`;
    if (key === currentReadout) return;
    currentReadout = key;
    const candle = value === undefined ? undefined : byTime.get(value);
    const rows = candle ? [field(say('bar'), time(candle.time)), field(say('open'), precise(candle.open)),
      field(say('high'), precise(candle.high)), field(say('low'), precise(candle.low)), field(say('close'), precise(candle.close))] : [];
    if (value !== undefined && equityMode === 'drawdown') {
      if (drawdownByTime.has(value)) rows.push(field(say('closeDrawdown'), percent(drawdownByTime.get(value))));
    } else if (value !== undefined) {
      const relative = equityMode === 'return';
      const formatted = (point: number | undefined) => relative ? percent(returnPercent(point)) : currency(point);
      if (equityByTime.has(value)) rows.push(field(say(relative ? 'primaryReturn' : 'equity'), formatted(equityByTime.get(value))));
      if (referenceByTime.has(value)) rows.push(field(say(relative ? 'verificationReturn' : 'secondaryEquity'), formatted(referenceByTime.get(value))));
      if (showBenchmark && benchmarkByTime.has(value)) rows.push(field(say(relative ? 'benchmarkReturn' : 'benchmark'), formatted(benchmarkByTime.get(value))));
    }
    find('#report-chart-values').replaceChildren(...rows);
  }

  function paintChartSelection() {
    const selection = find('#report-chart-selection');
    if (activeTrade) {
      const number = count(activeTrade.tradeNumber);
      const detail = activeTrade.kind === 'range'
        ? say('tradeRangeSelection', { number, from: time(activeTrade.from), to: time(activeTrade.through) })
        : say(activeTrade.kind === 'entry' ? 'tradeEntrySelection' : 'tradeExitSelection', { number, time: time(activeTime) });
      selection.textContent = [run.engine, detail].filter(Boolean).join(' · ');
    } else if (activePeriod) {
      selection.textContent = say('periodSelection', { from: time(activePeriod.from), through: time(activePeriod.through) });
    } else {
      selection.textContent = hasJumped && activeTime !== undefined ? say('chartSelection', { time: time(activeTime) }) : '';
    }
  }

  function clearTradeFocus() {
    if (!activeTrade) return;
    activeTrade = undefined;
    focus?.clear();
    paintChartSelection();
  }

  function tradeMarkerLabels() {
    return { entry: say('tradeEntryMarker'), exit: say('tradeExitMarker') };
  }

  function focusChartHost() {
    find('#report-chart').scrollIntoView({ block: 'start' });
    plot.focus({ preventScroll: true });
  }

  function navigateTrade(target: BacktestTradeTarget) {
    const selected = target.kind === 'entry' ? target.entry.time : target.exit?.time ?? target.entry.time;
    const bar = byTime.get(selected);
    if (!bar || !chart || !price || !focus?.show(target, frozenBars, tradeMarkerLabels())) return false;
    activePeriod = undefined;
    periodsView.clearSelection();
    activeTrade = target;
    activeTime = bar.time;
    hasJumped = true;
    chart.setCrosshairPosition(bar.close, bar.time, price);
    chartReadout(bar.time);
    paintChartSelection();
    focusChartHost();
    return true;
  }

  function navigatePeriod({ from, through }: BacktestPeriod) {
    const first = byTime.get(from);
    const last = byTime.get(through);
    if (!first || !last || !chart || !price || from > through) return false;
    const scale = chart.timeScale();
    const left = scale.timeToIndex(first.time, false);
    const right = scale.timeToIndex(last.time, false);
    if (left === null || right === null) return false;
    tradeTable.clearSelection();
    activePeriod = { from, through };
    activeTime = last.time;
    hasJumped = true;
    scale.setVisibleLogicalRange(left === right ? { from: left - 0.5, to: right + 0.5 } : { from: left, to: right });
    chart.setCrosshairPosition(last.close, last.time, price);
    chartReadout(last.time);
    paintChartSelection();
    focusChartHost();
    return true;
  }

  function jump(target: number, focusChart = false) {
    if (!chart || !price || !barTimes.length) return;
    const next = lowerBound(barTimes, target);
    const previous = barTimes[next - 1];
    const candidate = barTimes[next];
    const selected = candidate === undefined || (previous !== undefined && target - previous < candidate - target) ? previous : candidate;
    const bar = byTime.get(selected);
    if (!bar) return;
    activePeriod = undefined;
    periodsView.clearSelection();
    tradeTable.clearSelection();
    activeTime = bar.time;
    hasJumped = true;
    const timeScale = chart.timeScale();
    const index = lowerBound(times, bar.time);
    const visible = timeScale.getVisibleLogicalRange();
    if (!visible || index < visible.from || index > visible.to) {
      const width = Math.min(100, Math.max(24, visible ? visible.to - visible.from : 65));
      const start = Math.min(Math.max(0, index - width / 2), Math.max(0, times.length - width));
      timeScale.setVisibleLogicalRange({ from: start, to: start + width });
    }
    chart.setCrosshairPosition(bar.close, bar.time, price);
    chartReadout(bar.time);
    paintChartSelection();
    if (focusChart) focusChartHost();
  }

  function jumpButton(stamp: number) {
    const control = element('button', time(stamp), 'report-jump');
    control.type = 'button';
    control.dataset.time = String(stamp);
    control.setAttribute('aria-label', say('jump', { time: time(stamp) }));
    control.addEventListener('click', () => jump(stamp, true));
    return control;
  }

  function clearRangeFocus() {
    activePeriod = undefined;
    hasJumped = false;
    periodsView.clearSelection();
    tradeTable.clearSelection();
    paintChartSelection();
  }

  button('fit').addEventListener('click', () => { clearRangeFocus(); chart?.timeScale().fitContent(); });
  button('recent').addEventListener('click', () => {
    clearRangeFocus();
    chart?.timeScale().setVisibleLogicalRange({ from: Math.max(0, times.length - 120), to: times.length });
  });
  equityModeControl.addEventListener('change', () => {
    const requested = equityModeControl.value;
    equityMode = requested === 'drawdown' && closeDrawdown.length ? 'drawdown'
      : requested === 'return' && canChangeUnits ? 'return' : 'equity';
    equityModeControl.value = equityMode;
    paintEquityMode();
    chartReadout(activeTime);
  });
  benchmarkToggle.addEventListener('click', () => {
    if (!benchmarkLine || equityMode === 'drawdown') return;
    showBenchmark = !showBenchmark;
    paintEquityVisibility();
    chartReadout(activeTime);
  });
  plot.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const index = lowerBound(barTimes, activeTime ?? 0) + (event.key === 'ArrowRight' ? 1 : -1);
    const target = barTimes[index];
    if (target === undefined) return;
    event.preventDefault();
    jump(target);
  });

  function paintMetadata() {
    const summary = run.symbol || (dataset.demo ? say('demo') : dataset.name);
    const timeframe = run.period || dataset.pineTimeframe || dataset.cadenceLabel || '—';
    find('#report-name').textContent = run.name;
    const stock = dataset.stockData;
    const stockSource = stock && (stock.source === 'tencent' ? say('tencent') : 'Yahoo Finance');
    const priceBasis = stock ? say(stock.priceBasis === 'splitAdjusted' ? 'splitAdjusted' : 'stockUnadjusted')
      : run.price_basis === 'forward' ? say('forwardPrices') : undefined;
    find('.report-hero-detail').replaceChildren(...[summary, timeframe, priceBasis, run.engine, isoTime(run.created_at)].filter(Boolean)
      .map((value) => element('span', value)));
    find('#report-footer-id').textContent = `${say('runId')} · ${run.run_id}`;

    const first = barTimes[0];
    const last = barTimes.at(-1);
    find('#report-range').textContent = [summary, timeframe, first === undefined ? '' : `${time(first)} → ${time(last)}`,
      `${say('bars')} ${count(candles.length)}`].filter(Boolean).join(' · ');
    const totalReturn = finite(strategy.initialCapital) && strategy.initialCapital > 0 && finite(strategy.finalEquity)
      ? (strategy.finalEquity / strategy.initialCapital - 1) * 100 : null;
    renderBacktestAudit(find('#report-audit'), strategy, performance, dataset.interval, locale, pair => pair[locale === 'en' ? 1 : 0]);
    const riskPercent = (value?: number) => finite(value) ? new Intl.NumberFormat(locale, { maximumFractionDigits: 5 }).format(value) + '%' : '—';
    find('#report-metrics').replaceChildren(field(say('initial'), currency(strategy.initialCapital)), field(say('final'), currency(strategy.finalEquity)),
      field(say('yield'), percent(totalReturn), { tone: signed(totalReturn) }),
      field(say(strategy.pineVersion || strategy.marginLong !== undefined ? 'intrabar' : 'drawdown'), riskPercent(Math.abs(strategy.maxDrawdownPercent))),
      field(say('worstClose'), riskPercent(performance.maxCloseDrawdown)),
      field(say('profit'), currency(strategy.netProfit), { tone: signed(strategy.netProfit) }),
      field(say('closed'), count(strategy.closedTrades?.length ?? 0)));
    if (benchmarkLine) {
      const excess = performance.excessReturn;
      find('.report-benchmark-metrics').replaceChildren(
        field(say('benchmarkReturn'), percent(performance.benchmarkReturn), { tone: signed(performance.benchmarkReturn) }),
        field(say('excessReturn'), finite(excess) ? say('percentagePoints', { value: amount(excess) }) : '—', { tone: signed(excess) }),
      );
    }

    const coverage = run.coverage ?? {};
    const details = [field(say('runId'), run.run_id, { code: true }),
      field(say('snapshotId'), run.snapshot_id, { code: true }), field(say('generated'), isoTime(run.created_at)),
      field(say('engine'), run.engine || '—'), field(say('symbol'), summary), field(say('period'), timeframe),
      field(say('source'), stockSource ?? mapped(knownSources, run.source)), field(say('timeBasis'), mapped(knownTimeBasis, run.time_basis)),
      field(say('bars'), count(coverage.bars ?? candles.length))];
    if (priceBasis) details.push(field(say('priceBasis'), priceBasis));
    if (stock) {
      details.push(field(say('stockTicker'), stock.ticker), field(say('stockCurrency'), stock.currency));
      if (stock.batchId) details.push(field(say('stockBatch'), stock.batchId, { code: true }));
    }
    if (run.csv) {
      const csv = run.csv;
      details.push(field(say('csvFile'), csv.file_name), field(say('csvHash'), csv.sha256, { code: true }),
        field(say('csvExcluded'), count(csv.excluded_rows)));
      if (csv.time_zone) details.push(field(say('csvTimeZone'), csv.time_zone));
      if (csv.price_basis) details.push(field(say('csvPriceBasis'),
        csv.price_basis === 'split_adjusted' ? say('splitAdjusted') : mapped(knownCsvPriceBasis, csv.price_basis)));
      if (csv.data_source) details.push(field(say('csvSource'), csv.data_source));
      if (csv.currency) details.push(field(say('csvCurrency'), csv.currency));
    }
    if (finite(run.price_basis_as_of)) details.push(field(say('forwardRetrieved'), time(run.price_basis_as_of / 1000, true)));
    if (run.draft_id) details.push(field(say('draftId'), run.draft_id, { code: true }),
      field(say('draftRevision'), count(run.draft_revision)));
    if (run.base_run_id) details.push(field(say('baseRunId'), run.base_run_id, { code: true }));
    if (run.strategy_kind) details.push(field(say('strategyKind'), run.strategy_kind === 'python' ? 'Python' : run.strategy_kind === 'pine' ? 'Pine' : run.strategy_kind));
    if (dataset.marketTradeSessions) details.push(field(say('marketSessions'), say(dataset.marketTradeSessions === 'all' ? 'allSessions' : 'regular')));
    const evaluation = run.evaluation;
    if (evaluation) {
      const window = ({ from, through, bars }: ResearchEvaluation['scoring']) =>
        `${time(from, true)} → ${time(through, true)} · ${say('bars')} ${count(bars)}`;
      details.push(field(say('scoringWindow'), window(evaluation.scoring)));
      if (evaluation.warmup) details.push(field(say('warmupWindow'), window(evaluation.warmup)));
      if (evaluation.requested.training_from && evaluation.requested.training_to) {
        details.push(field(say('trainingWindow'), `${isoTime(evaluation.requested.training_from)} → ${isoTime(evaluation.requested.training_to)}`));
      }
    }
    if (coverage.requested_from) details.push(field(say('requestedFrom'), isoTime(coverage.requested_from)));
    if (coverage.requested_to) details.push(field(say('requestedTo'), isoTime(coverage.requested_to)));
    if (first !== undefined) details.push(field(say('first'), time(first)), field(say('last'), time(last)));
    if (coverage.calendar_status) details.push(field(say('calendar'), mapped(knownCalendars, coverage.calendar_status)));
    if (coverage.calendar_from_date && coverage.calendar_to_date) details.push(field(say('calendarDates'),
      [`${coverage.calendar_from_date} → ${coverage.calendar_to_date}`, coverage.market_timezone].filter(Boolean).join(' · ')));
    if (coverage.missing_trading_days != null) details.push(field(say('missingDays'), count(coverage.missing_trading_days)));
    if (coverage.unknown_calendar_days != null) details.push(field(say('unknownDays'), count(coverage.unknown_calendar_days)));
    const intraday = coverage.intraday_coverage;
    if (intraday) {
      const state = intraday.status === 'checked' ? 'calendarVerified'
        : intraday.status === 'partial' ? 'calendarPartial' : 'calendarUnknown';
      details.push(field(say('intradayCoverage'), say(state)));
      if (intraday.suspected_gap_count != null) details.push(field(say('intradayGaps'), count(intraday.suspected_gap_count)));
      if (intraday.incomplete_window_count != null) details.push(field(say('intradayEdges'), count(intraday.incomplete_window_count)));
    }
    if (run.data_hash) details.push(field(say('dataHash'), run.data_hash, { code: true }));
    find('#report-run-meta').replaceChildren(...details);

    const feeUnit = strategy.commissionType === 'percent' ? '%'
      : [strategy.currency, say(strategy.commissionType === 'cash_per_order' ? 'perOrder' : 'perUnit')].filter(Boolean).join(' ');
    const parameters = [];
    if (strategy.defaultQtyType && finite(strategy.defaultQtyValue)) {
      const unit = strategy.defaultQtyType === 'percent_of_equity' ? say('percentOfEquity')
        : strategy.defaultQtyType === 'cash' ? strategy.currency : say('fixedQty');
      parameters.push(field(say('defaultQty'), [precise(strategy.defaultQtyValue), unit].filter(Boolean).join(' ')));
    }
    if (typeof strategy.processOrdersOnClose === 'boolean') parameters.push(field(say('orderFill'), say(strategy.processOrdersOnClose ? 'fillClose' : 'fillNext')));
    if (finite(strategy.commissionValue)) parameters.push(field(say('commission'), `${precise(strategy.commissionValue)} ${feeUnit}`.trim()));
    if (finite(strategy.slippage)) parameters.push(field(say('slip'), count(strategy.slippage)));
    if (finite(strategy.tickSize)) parameters.push(field(say('simulationTick'), precise(strategy.tickSize)));
    if (typeof strategy.calcOnOrderFills === 'boolean') parameters.push(field(say('recalculate'), say(strategy.calcOnOrderFills ? 'yes' : 'no')));
    const effectiveInputs = data.inputs?.length ? data.inputs : Object.entries(run.parameters ?? {})
      .map(([key, value]) => ({ title: mapped(knownParameters, key), value }));
    for (const { title, value } of effectiveInputs) parameters.push(field(title, inputValue(value)));
    find('#report-parameters').hidden = !parameters.length;
    find('#report-parameters dl').replaceChildren(...parameters);
  }

  function notesList(notes: readonly string[]) {
    const list = element('ul', '', 'report-copy-list');
    for (const note of notes) {
      const value = locale === 'en' && Object.hasOwn(englishVerificationNotes, note) ? englishVerificationNotes[note] : note;
      list.append(element('li', value));
    }
    return list;
  }

  function verificationRows(entries: readonly Comparison[]) {
    return entries.map(({ field: fieldName, status, checked, first_difference: difference }) => {
      const row = element('tr');
      row.insertCell().textContent = fieldName.startsWith('plot:') ? fieldName.slice(5) : mapped(knownComparisons, fieldName);
      const state = row.insertCell();
      state.textContent = mapped(knownVerification, status);
      state.dataset.tone = status === 'matched' ? 'positive' : status === 'difference' ? 'warning' : '';
      row.insertCell().textContent = count(checked);
      const detail = row.insertCell();
      if (!difference) { detail.textContent = '—'; return row; }
      const body = element('div', '', 'report-difference');
      const descriptor = [finite(difference.index) ? say('rowIndex', { row: count(difference.index + 1) }) : '',
        difference.key ? mapped(knownComparisons, difference.key) : ''].filter(Boolean).join(' · ');
      if (descriptor) body.append(element('span', descriptor));
      if (validTime(difference.time)) body.append(chart ? jumpButton(difference.time) : element('span', time(difference.time)));
      const values = element('dl');
      const format = (value: unknown) => ['entryTime', 'exitTime', 'time'].includes(difference.key ?? '') && validTime(value)
        ? time(value) : inputValue(value);
      values.append(element('dt', say('primaryValue')), element('dd', format(difference.primary)),
        element('dt', say('secondaryValue')), element('dd', format(difference.secondary)));
      body.append(values);
      detail.append(body);
      return row;
    });
  }

  function paintVerification() {
    const details = find('#report-verification-notes');
    const status = find('#report-verification-status');
    const matches = verification?.comparisons ?? [];
    find('#report-verification .report-table-wrap').hidden = matches.length === 0;
    find('#report-verification tbody').replaceChildren(...verificationRows(matches));
    status.hidden = !verification;
    if (!verification) {
      details.replaceChildren(element('p', say('noVerification'), 'report-note'));
      return;
    }
    status.textContent = mapped(knownVerification, verification.status);
    status.dataset.tone = verification.status === 'matched' ? 'positive' : verification.status === 'difference' ? 'warning' : '';
    find('#report-verification-meta').textContent = [verification.engine,
      verification.verification_id && `${say('verificationId')} ${verification.verification_id}`].filter(Boolean).join(' · ');
    const texts = [];
    if (verification.reason) texts.push(element('p', locale === 'en' && Object.hasOwn(englishVerificationNotes, verification.reason)
      ? englishVerificationNotes[verification.reason] : verification.reason, 'report-note'));
    if (verification.coverage?.length) {
      const scope = verification.coverage.map((entry) => locale === 'en' && Object.hasOwn(englishVerificationNotes, entry)
        ? englishVerificationNotes[entry] : entry);
      texts.push(element('p', [say('verificationCoverage'), ...scope].join(' · '), 'report-note'));
    }
    if (verification.notes?.length) texts.push(notesList(verification.notes));
    details.replaceChildren(...texts);
    details.hidden = !texts.length;
  }

  const language = find<HTMLSelectElement>('#report-locale');
  function applyLanguage() {
    document.documentElement.lang = locale;
    document.title = `${run.name} · ${say('report')}`;
    language.value = locale;
    for (const label of root.querySelectorAll<HTMLElement>('[data-copy]')) label.textContent = say(label.dataset.copy as Copy);
    chart?.applyOptions({ localization: { locale, dateFormat: 'yyyy-MM-dd', timeFormatter: (stamp: unknown) => time(stamp) } });
    paintEquityVisibility();
    if (activeTrade) focus?.show(activeTrade, frozenBars, tradeMarkerLabels(), false);
    chartReadout(activeTime);
    paintChartSelection();
    paintMetadata();
    tradeTable.setLocale(locale);
    periodsView.refresh();
    paintVerification();
    const warnings = [...new Set([...(run.warnings ?? []), ...(strategy.warnings ?? [])])].filter(Boolean)
      .map((warning) => warning === copy.forwardCaveat[0] ? say('forwardCaveat')
        : locale === 'en' && Object.hasOwn(englishPineAuditWarnings, warning) ? englishPineAuditWarnings[warning] : warning);
    find('#report-warnings').hidden = !warnings.length;
    if (warnings.length) find('#report-warnings .report-section-body').replaceChildren(notesList(warnings));
  }

  language.addEventListener('change', () => { locale = language.value === 'en' ? 'en' : 'zh-CN'; applyLanguage(); });
  applyLanguage();
}

const root = document.getElementById('report');
if (root) {
  const data = readData();
  if (data && 'kind' in data) showComparison(root, data);
  else if (data) showReport(root, data);
  else root.replaceChildren(element('p', copy.invalid[document.documentElement.lang === 'en' ? 1 : 0], 'report-error'));
}
