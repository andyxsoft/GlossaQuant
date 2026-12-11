import './research-coverage-view.css';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import { researchRangeKey, type ResearchCoverage, type ResearchCoverageQuery, type ResearchHistoryPreparation } from './research-coverage';

const messages = {
  title: ['样本覆盖', 'Sample coverage'],
  savedTitle: ['已保存样本覆盖', 'Saved sample coverage'],
  requested: ['请求日期（UTC）', 'Requested dates (UTC)'],
  startOpen: ['不限起始', 'Open start'],
  endOpen: ['不限结束', 'Open end'],
  exclusiveEnd: ['不含此时刻', 'exclusive'],
  latest: ['最近数据', 'Latest data'],
  cacheBars: ['本地缓存 K 线', 'Cached bars'],
  chartBars: ['图表快照 K 线', 'Chart snapshot bars'],
  firstBar: ['首根 K 线', 'First bar'],
  lastBar: ['末根 K 线', 'Last bar'],
  lastConfirmed: ['末根已确认 K 线', 'Last confirmed bar'],
  latestConfirmed: ['最新已确认 K 线', 'Latest confirmed bar'],
  cacheLatest: ['缓存最新 K 线', 'Latest cached bar'],
  cacheChecked: ['缓存检查时间', 'Cache checked at'],
  verified: ['交易日历已核对', 'Trading calendar checked'],
  partial: ['交易日历部分已知', 'Trading calendar partially known'],
  unavailable: ['交易日历未知', 'Trading calendar unknown'],
  not_applicable: ['此样本无法按交易日核对', 'Trading-day checks are unavailable for this sample'],
  tradingDays: ['已知交易日', 'Known trading days'],
  halfDays: ['半日交易', 'Half trading days'],
  closedDays: ['已知休市日', 'Known closed days'],
  missingDays: ['无样本 K 线的交易日', 'Trading days without sample bars'],
  unknownDays: ['日历未知的日期', 'Dates with unknown calendar'],
  missingExamples: ['缺少 K 线的日期示例', 'Example dates without bars'],
  unknownExamples: ['日历未知的日期示例', 'Example dates with unknown calendar'],
  expectedDate: ['最近应纳入的交易日', 'Latest expected trading date'],
  checkDetail: ['缺失天数按请求区间内已结束的完整交易时段核对。盘中缺口为疑似缺失，也可能由无成交造成。',
    'Missing dates count completed sessions wholly within the sample range. Suspected intraday gaps can include periods without trades.'],
  intradayGaps: ['盘中疑似缺口', 'Suspected intraday gaps'],
  intradayBoundary: ['时段边界覆盖不足', 'Incomplete session coverage'],
  intradayUnknown: ['盘中覆盖尚无法核实。', 'Intraday coverage is unverified.'],
  intradayPartial: ['只核对了可确认的时段，其他时段的覆盖未知。', 'Only verified sessions were inspected. Other coverage is unknown.'],
  missingStart: ['样本缺少起始边界附近的交易日。', 'The sample is missing trading dates near its start.'],
  missingEnd: ['样本缺少结束边界附近的交易日。', 'The sample is missing trading dates near its end.'],
  missingBounds: ['样本缺少起止边界附近的交易日。', 'The sample is missing trading dates near both boundaries.'],
  empty: ['请求范围内没有可用的样本 K 线。', 'No sample bars are available in the requested range.'],
  cacheUnavailable: ['暂时无法读取本地行情缓存。', 'The local market cache could not be read.'],
  truncated: ['此范围超过缓存预览上限。缩短日期范围可核对缺失交易日。', 'The range exceeds the cache preview limit. Shorten the range to check missing trading dates.'],
  sync: ['同步交易日历', 'Sync trading calendar'],
  retry: ['重试核对', 'Retry coverage check'],
  reading: ['正在核对样本覆盖…', 'Checking sample coverage…'],
  syncing: ['正在同步交易日历…', 'Syncing the trading calendar…'],
  synced: ['已重新核对交易日历。', 'Trading-calendar coverage rechecked.'],
  readFailed: ['暂时无法核对样本覆盖。', 'Could not check sample coverage.'],
  reloadFailed: ['重新核对失败，当前显示上次的核对结果。', 'Recheck failed. Showing the previous coverage result.'],
  syncFailed: ['交易日历同步失败，可重试。', 'Could not sync the trading calendar. Try again.'],
  prepare: ['补齐历史行情', 'Fill historical data'],
  prepareDates: ['选择起止日期后可补齐长桥历史行情。', 'Choose both dates to fill historical data from Longbridge.'],
  prepareOrder: ['起始日期须早于或等于结束日期。', 'The start date must be on or before the end date.'],
  preparing: ['正在从长桥补齐历史行情…', 'Filling historical data from Longbridge…'],
  preparingOther: ['正在补齐另一组样本的历史行情…', 'Filling historical data for another sample…'],
  prepared: ['已按长桥返回的历史范围补齐。', 'Historical coverage was filled as verified by Longbridge.'],
  preparedFromCache: ['本机缓存已覆盖所选范围。', 'The local cache covers the selected range.'],
  preparedEmpty: ['长桥已核实所选范围内没有可用 K 线。', 'Longbridge verified that this range contains no available bars.'],
  preparedPartial: ['所选范围仍有历史行情待补齐。', 'Some historical coverage remains unresolved.'],
  preparedUnavailable: ['本次无法补齐历史行情。', 'History could not be filled this time.'],
  prepareFailed: ['历史行情补齐请求失败，可重试。', 'The history request failed. Try again.'],
  historyCached: ['复用缓存原始 K 线', 'Cached source bars reused'],
  historyFetched: ['新取回原始 K 线', 'Source bars fetched'],
  historyRequests: ['长桥请求', 'Longbridge requests'],
  historyPrevious: ['上次补齐结果', 'Previous preparation result'],
  historyOffline: ['连接长桥后可继续补齐。', 'Connect to Longbridge to continue.'],
  historyProviderError: ['长桥历史行情请求未完成，可重试。', 'The Longbridge request did not finish. Try again.'],
  historyProviderEmpty: ['长桥返回的 K 线不足以核对所选范围。', 'Longbridge returned too few bars to verify the range.'],
  historyUnconfirmed: ['所选范围含尚未确认的时段。', 'The selected range includes time that has yet to confirm.'],
  historyLimit: ['已达到单次补齐限额，可再次补齐继续。', 'The per-request limit was reached. Run again to continue.'],
} as const;

type Message = keyof typeof messages;
type Phase = 'idle' | 'ready' | 'reading' | 'retrying' | 'syncing' | 'synced' | 'readFailed' | 'reloadFailed' | 'syncFailed';

interface ResearchCoverageViewOptions {
  read?(query: ResearchCoverageQuery): Promise<ResearchCoverage>;
  refreshCalendar?(query: ResearchCoverageQuery, coverage: ResearchCoverage): Promise<unknown>;
  prepareHistory?(query: ResearchCoverageQuery): Promise<ResearchHistoryPreparation>;
  onPrepared?(query: ResearchCoverageQuery, result: ResearchHistoryPreparation): void;
}

const label = (key: Message) => translateLabel(messages[key]);

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const result = document.createElement(tag);
  result.textContent = text;
  result.className = className;
  return result;
}

function field(title: Message, value: string, warning = false) {
  const group = node('div');
  const text = node('dd', value);
  if (warning) text.dataset.tone = 'warning';
  group.append(node('dt', label(title)), text);
  return group;
}

function count(value: number | undefined | null) {
  return value == null ? '—' : new Intl.NumberFormat(getLocale()).format(value);
}

function stamp(value: string | undefined | null) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? `${parsed.toISOString().slice(0, 19).replace('T', ' ')} UTC` : '—';
}

function utcBound(value?: string | null, exclusive = false) {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return undefined;
  if (parsed % 86_400_000 === 0) return new Date(parsed - Number(exclusive)).toISOString().slice(0, 10);
  return exclusive ? `${stamp(value)} (${label('exclusiveEnd')})` : stamp(value);
}

function range(from?: string | null, through?: string | null) {
  if (!from && !through) return label('latest');
  if (from && from === through) return from;
  return `${from || label('startOpen')} → ${through || label('endOpen')}`;
}

function sameScope(left: ResearchCoverageQuery | undefined, right: ResearchCoverageQuery | undefined) {
  return Boolean(left && right && researchRangeKey(left) === researchRangeKey(right));
}

function sameQuery(left: ResearchCoverageQuery | undefined, right: ResearchCoverageQuery) {
  if (!sameScope(left, right) || left?.observed !== right.observed) return false;
  const earlier = left?.barTimes;
  const next = right.barTimes;
  return earlier === next || (earlier !== undefined && next !== undefined
    && earlier.length === next.length && earlier.every((time, index) => time === next[index]));
}

function examples(title: Message, dates?: readonly string[] | null) {
  return dates?.length ? node('p', `${label(title)} · ${dates.join(', ')}`, 'research-coverage-note') : undefined;
}

function calendarRows(coverage: ResearchCoverage) {
  const calendarState = coverage.calendar_status;
  const summary = node('p', label(calendarState), 'research-coverage-note');
  if (calendarState === 'not_applicable' || !coverage.calendar_from_date || !coverage.calendar_to_date) return [summary];
  const window = range(coverage.calendar_from_date, coverage.calendar_to_date);
  summary.textContent += ` · ${window}${coverage.market_timezone ? ` · ${coverage.market_timezone}` : ''}`;
  const metrics = node('dl', '', 'research-coverage-grid');
  const full = coverage.full_trading_days;
  const half = coverage.half_trading_days;
  const canMeasureAbsence = !coverage.sample_truncated && !coverage.cache_unavailable;
  const missing = canMeasureAbsence ? coverage.missing_trading_days : null;
  const unknown = coverage.unknown_calendar_days;
  const known = full != null && half != null ? count(full + half) : '—';
  metrics.append(field('tradingDays', known));
  if (half != null && half > 0) metrics.append(field('halfDays', count(half)));
  if (coverage.closed_days != null) metrics.append(field('closedDays', count(coverage.closed_days)));
  metrics.append(field('missingDays', count(missing), (missing ?? 0) > 0),
    field('unknownDays', count(unknown), (unknown ?? 0) > 0));
  if (coverage.latest_expected_trading_date) metrics.append(field('expectedDate', coverage.latest_expected_trading_date));
  const detail = [examples('missingExamples', canMeasureAbsence ? coverage.missing_trading_examples : undefined),
    examples('unknownExamples', coverage.unknown_calendar_examples)].filter((row) => row !== undefined);
  if (missing != null) detail.push(node('p', label('checkDetail'), 'research-coverage-note'));
  const intraday = coverage.intraday_coverage;
  if (intraday?.status === 'unavailable') detail.push(node('p', label('intradayUnknown'), 'research-coverage-note'));
  else if (intraday) {
    metrics.append(field('intradayGaps', count(intraday.suspected_gap_count), Boolean(intraday.suspected_gap_count)),
      field('intradayBoundary', count(intraday.incomplete_window_count), Boolean(intraday.incomplete_window_count)));
    if (intraday.status === 'partial') detail.push(node('p', label('intradayPartial'), 'research-coverage-note'));
    for (const gap of intraday.examples ?? []) {
      const name = gap.kind === 'internal' ? 'intradayGaps' : 'intradayBoundary';
      detail.push(node('p', `${label(name)} · ${range(gap.from, gap.to)}`, 'research-coverage-note'));
    }
  }
  return [summary, metrics, ...detail];
}

function sampleWarning(coverage?: ResearchCoverage): Message | undefined {
  if (!coverage) return;
  if (coverage.cache_unavailable) return 'cacheUnavailable';
  if (coverage.sample_truncated) return 'truncated';
  if (coverage.bars === 0) return 'empty';
  if (coverage.incomplete_explicit_start && coverage.incomplete_explicit_end) return 'missingBounds';
  if (coverage.incomplete_explicit_start) return 'missingStart';
  if (coverage.incomplete_explicit_end) return 'missingEnd';
}

const historyReasons: Record<NonNullable<ResearchHistoryPreparation['reason']>, Message> = {
  offline: 'historyOffline', providerError: 'historyProviderError', providerEmpty: 'historyProviderEmpty',
  unconfirmed: 'historyUnconfirmed', limit: 'historyLimit',
};

function historyOutcome(result: ResearchHistoryPreparation): Message {
  if (result.status === 'partial') return 'preparedPartial';
  if (result.status === 'unavailable') return 'preparedUnavailable';
  if (result.cached + result.fetched === 0) return 'preparedEmpty';
  return result.requests === 0 ? 'preparedFromCache' : 'prepared';
}

export function createResearchCoverageView(options: ResearchCoverageViewOptions = {}) {
  const element = node('section', '', 'research-coverage');
  element.dataset.i18nIgnore = '';
  const header = node('header', '', 'research-coverage-header');
  const title = node('h3');
  const actions = node('div', '', 'research-coverage-actions');
  const refresh = node('button', '', 'button subtle');
  refresh.type = 'button';
  refresh.dataset.action = 'sync-research-calendar';
  const prepare = node('button', '', 'button subtle');
  prepare.type = 'button';
  prepare.dataset.action = 'prepare-research-history';
  const metrics = node('dl', '', 'research-coverage-grid research-coverage-observed');
  const warning = node('p', '', 'research-coverage-note research-coverage-warning');
  warning.dataset.tone = 'warning';
  const calendar = node('div', '', 'research-coverage-calendar');
  const status = node('p', '', 'research-coverage-status');
  status.setAttribute('role', 'status');
  const history = node('div', '', 'research-coverage-history');
  const historyStatus = node('p', '', 'research-coverage-status');
  historyStatus.setAttribute('role', 'status');
  const historyPrevious = node('p', '', 'research-coverage-note');
  const historyMetrics = node('dl', '', 'research-coverage-grid');
  const historyDetail = node('p', '', 'research-coverage-note');
  actions.append(refresh, prepare);
  header.append(title, actions);
  history.append(historyStatus, historyPrevious, historyMetrics, historyDetail);
  element.append(header, metrics, warning, calendar, status, history);

  let query: ResearchCoverageQuery | undefined;
  let coverage: ResearchCoverage | undefined;
  let saved = false;
  let request = 0;
  let phase: Phase = 'idle';
  let manual: { kind: 'calendar' | 'history'; selection: ResearchCoverageQuery } | undefined;
  let lastPreparation: { selection: ResearchCoverageQuery; result: ResearchHistoryPreparation } | undefined;
  let failedPreparation: ResearchCoverageQuery | undefined;

  function renderHistory(busy: boolean) {
    const enabled = Boolean(query && !query.observed && options.prepareHistory);
    const { from, through } = query ?? {};
    const hasDates = Boolean(from && through);
    const reversed = Boolean(from && through && from > through);
    prepare.hidden = !enabled || !hasDates;
    prepare.setAttribute('aria-disabled', String(busy || reversed));
    prepare.textContent = label('prepare');
    const pending = manual?.kind === 'history';
    const result = sameScope(lastPreparation?.selection, query) ? lastPreparation?.result : undefined;
    const failed = sameScope(failedPreparation, query);
    const message = pending ? sameScope(manual?.selection, query) ? 'preparing' : 'preparingOther'
      : failed ? 'prepareFailed' : result ? historyOutcome(result)
      : !hasDates ? 'prepareDates' : reversed ? 'prepareOrder' : undefined;
    history.hidden = !enabled || !message;
    const feedback = message ? label(message) : '';
    if (historyStatus.textContent !== feedback) historyStatus.textContent = feedback;
    historyStatus.dataset.tone = failed ? 'error' : result && result.status !== 'complete' ? 'warning' : '';
    historyPrevious.hidden = !(result && (pending || failed));
    historyPrevious.textContent = label('historyPrevious');
    historyMetrics.hidden = !result;
    historyMetrics.replaceChildren(...(result ? [field('historyCached', count(result.cached)),
      field('historyFetched', count(result.fetched)), field('historyRequests', count(result.requests))] : []));
    const detail = result?.reason ? historyReasons[result.reason] : undefined;
    historyDetail.hidden = !detail;
    historyDetail.textContent = detail ? label(detail) : '';
  }

  function render() {
    element.hidden = !query && !coverage;
    element.dataset.phase = phase;
    title.textContent = label(saved ? 'savedTitle' : 'title');

    const retriable = phase === 'readFailed' || phase === 'reloadFailed' || phase === 'retrying';
    const busy = Boolean(manual) || phase === 'reading' || phase === 'retrying' || phase === 'syncing';
    const canSync = Boolean(options.refreshCalendar && coverage?.calendar_from_date && coverage.calendar_to_date
      && coverage.calendar_status !== 'not_applicable');
    refresh.hidden = !query || (!canSync && !retriable);
    refresh.setAttribute('aria-disabled', String(busy));
    refresh.textContent = label(retriable ? 'retry' : 'sync');
    renderHistory(busy);

    const requestedDates = query ? range(query.from, query.through)
      : range(utcBound(coverage?.requested_from), utcBound(coverage?.requested_to, true));
    const fields = [field('requested', requestedDates)];
    if (coverage) {
      const confirmedLast = coverage.last_bar && coverage.latest_confirmed_bar === coverage.last_bar;
      fields.push(field(coverage.scope === 'chart' ? 'chartBars' : 'cacheBars', count(coverage.cache_unavailable ? null : coverage.bars)),
        field('firstBar', stamp(coverage.first_bar)), field(confirmedLast ? 'lastConfirmed' : 'lastBar', stamp(coverage.last_bar)));
      if (coverage.latest_confirmed_bar && !confirmedLast) {
        fields.push(field('latestConfirmed', stamp(coverage.latest_confirmed_bar)));
      }
      if (coverage.cache_latest_bar && coverage.cache_latest_bar !== coverage.latest_confirmed_bar
        && (coverage.scope === 'chart' || coverage.cache_latest_bar !== coverage.last_bar)) {
        fields.push(field('cacheLatest', stamp(coverage.cache_latest_bar)));
      }
      if (coverage.cache_checked_at) fields.push(field('cacheChecked', stamp(coverage.cache_checked_at)));
    }
    metrics.replaceChildren(...fields);

    const warningKey = sampleWarning(coverage);
    warning.hidden = !warningKey;
    warning.textContent = warningKey ? label(warningKey) : '';
    calendar.hidden = !coverage;
    calendar.replaceChildren(...(coverage ? calendarRows(coverage) : []));

    const text = phase === 'idle' || phase === 'ready' ? '' : label(phase === 'retrying' ? 'reading' : phase);
    if (status.textContent !== text) status.textContent = text;
    status.dataset.tone = phase.endsWith('Failed') ? 'error' : '';
  }

  async function read(selection: ResearchCoverageQuery, current: number, followingSync = false) {
    if (!options.read) return;
    try {
      const result = await options.read(selection);
      if (request !== current) return;
      coverage = result;
      phase = followingSync ? 'synced' : 'ready';
    } catch {
      if (request !== current) return;
      phase = coverage ? 'reloadFailed' : 'readFailed';
    }
    render();
  }

  refresh.onclick = async () => {
    if (!query || refresh.hidden || refresh.getAttribute('aria-disabled') === 'true') return;
    const selection = query;
    const current = ++request;
    if (phase === 'readFailed' || phase === 'reloadFailed') {
      phase = 'retrying';
      render();
      await read(selection, current);
    } else if (coverage && options.refreshCalendar) {
      phase = 'syncing';
      manual = { kind: 'calendar', selection };
      render();
      try {
        await options.refreshCalendar(selection, coverage);
        if (request === current) await read(selection, current, true);
      } catch {
        if (request === current) phase = 'syncFailed';
      } finally {
        manual = undefined;
        render();
      }
    }
  };

  prepare.onclick = async () => {
    if (!query || !options.prepareHistory || prepare.hidden || prepare.getAttribute('aria-disabled') === 'true') return;
    const selection = query;
    manual = { kind: 'history', selection };
    failedPreparation = undefined;
    render();
    let result: ResearchHistoryPreparation;
    try {
      result = await options.prepareHistory(selection);
    } catch {
      failedPreparation = selection;
      manual = undefined;
      render();
      return;
    }
    manual = undefined;
    lastPreparation = { selection, result };
    const active = query;
    options.onPrepared?.(selection, result);
    if (active && query === active && sameScope(active, selection)) {
      phase = 'reading';
      const current = ++request;
      render();
      await read(active, current);
    } else {
      render();
    }
  };

  onLocaleChange(render);
  render();
  return {
    element,
    update(next?: ResearchCoverageQuery) {
      if (!options.read) next = undefined;
      if (!next && phase === 'idle' && !saved) return;
      if (next && sameQuery(query, next)) return;
      if (!sameScope(query, next)) coverage = undefined;
      query = next;
      saved = false;
      phase = next ? 'reading' : 'idle';
      const current = ++request;
      render();
      if (next) void read(next, current);
    },
    showSaved(result?: ResearchCoverage) {
      if (saved && coverage === result) return;
      request++;
      query = undefined;
      coverage = result;
      saved = true;
      phase = result ? 'ready' : 'idle';
      render();
    },
  };
}
