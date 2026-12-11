import { type Dataset } from './data';
import { t } from './i18n';
import { loadMarketHistoryBefore, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, marketSelection, type MarketSelection } from './market-feed';
import type { ResearchCoverageQuery, ResearchFreezeSample } from './research-coverage';

export interface ResearchSample {
  period: string;
  from: string;
  through: string;
  observed?: ObservedResearchRange | null;
}

export interface ChartObservation {
  from: number;
  to: number;
}

interface ObservedResearchRange {
  start: number;
  last: number;
  end: number;
}

export function observedResearchRange(data: Dataset, viewport?: ChartObservation): ObservedResearchRange | null {
  const candles = data.candles;
  const boundary = (time: number, inclusive: boolean) => {
    let start = 0;
    let end = candles.length;
    while (start < end) {
      const mid = start + Math.floor((end - start) / 2);
      const candidate = candles[mid].time;
      if (candidate < time || (inclusive && candidate === time)) start = mid + 1;
      else end = mid;
    }
    return start;
  };
  const firstIndex = viewport ? boundary(viewport.from, false) : 0;
  const lastIndex = viewport ? boundary(viewport.to, true) - 1 : candles.length - 1;
  if (firstIndex > lastIndex) return null;
  const first = candles[firstIndex];
  const last = candles[lastIndex];
  return { start: first.time, last: last.time, end: Math.max(last.time + 1, last.periodEnd ?? last.time) };
}

export function observedResearchDates(range: ObservedResearchRange | null) {
  return { from: range ? sampleDate(range.start) : '', through: range ? sampleDate(range.last) : '' };
}

export function chartResearchSample(dataset: Dataset, market: MarketSelection | undefined, csvDatasetId: string | undefined,
  observed: ObservedResearchRange | null): ResearchFreezeSample {
  const candles = observed ? dataset.candles.filter(({ time }) => time >= observed.start && time <= observed.last) : [];
  if (!observed || candles.length < 2) throw new Error(t('样本至少需要两根已收盘 K 线。'));
  if (market && (market.symbol !== dataset.name || marketPeriodSeconds(market.period) !== dataset.interval
    || (market.tradeSessions ?? 'intraday') !== (dataset.marketTradeSessions ?? 'intraday'))) {
    throw new Error(t('当前图表与所选行情不一致，请刷新后重试。'));
  }
  const iso = (time: number) => new Date(time * 1000).toISOString();
  return {
    dataset: { ...dataset, candles }, csvDatasetId, from: iso(observed.start), to: iso(observed.end),
    market: market && { symbol: market.symbol, period: market.period, trade_sessions: market.tradeSessions },
    origin: dataset.priceBasis === 'forward' ? 'forward' : undefined,
  };
}

export function sampleDate(time: number) {
  return new Date(time * 1000).toISOString().slice(0, 10);
}

function dateBounds(sample: Pick<ResearchSample, 'from' | 'through'>) {
  const start = sample.from ? Date.parse(sample.from) / 1000 : undefined;
  const end = sample.through ? Date.parse(sample.through) / 1000 + 86400 : undefined;
  if ((start !== undefined && !Number.isFinite(start)) || (end !== undefined && !Number.isFinite(end))) {
    throw new Error(t('请选择有效的样本日期。'));
  }
  if (start !== undefined && end !== undefined && start >= end) throw new Error(t('起始日期必须早于或等于结束日期。'));
  return { start, end };
}

export function sampleBounds(sample: Pick<ResearchSample, 'from' | 'through'>) {
  const { start, end } = dateBounds(sample);
  return { from: start === undefined ? undefined : sampleDate(start), to: end === undefined ? undefined : sampleDate(end) };
}

function filterSample(data: Dataset, { start, end }: ReturnType<typeof dateBounds>) {
  return data.candles.filter((candle) => (start === undefined || candle.time >= start)
    && (end === undefined || (candle.time < end && (candle.periodEnd === undefined || candle.periodEnd <= end))));
}

function needsHistory(base: Dataset, market: MarketSelection, sample: ResearchSample) {
  const first = base.candles[0]?.time;
  return first === undefined || Boolean((sample.period && sample.period !== market.period)
    || (sample.from && sample.from < sampleDate(first)) || (sample.through && sample.through < sampleDate(first)));
}

export function researchSampleMarket(base: Dataset, market: MarketSelection | undefined, sample: ResearchSample) {
  return market && !base.demo && !base.priceBasis && base.name === market.symbol && base.interval === marketPeriodSeconds(market.period)
    && (base.marketTradeSessions ?? 'intraday') === (market.tradeSessions ?? 'intraday')
    ? marketSelection(market.symbol, sample.period || market.period, market.tradeSessions) : undefined;
}

export function researchCoverageQuery(base: Dataset, market: MarketSelection | undefined, sample: ResearchSample): ResearchCoverageQuery | undefined {
  const selection = researchSampleMarket(base, market, sample);
  if (!selection || !market) return;
  const query = { selection, from: sample.from || undefined, through: sample.through || undefined };
  if (sample.observed !== undefined) {
    const range = sample.observed;
    return { ...query, observed: true, barTimes: range
      ? base.candles.filter(({ time }) => time >= range.start && time <= range.last).map(({ time }) => time)
      : [] };
  }
  // Invalid input is reported by the view's request path. Keep its descriptor so it can render the error.
  if (needsHistory(base, market, sample) || (sample.from && sample.through && sample.from > sample.through)) return query;
  return { ...query, barTimes: filterSample(base, dateBounds(sample)).map(({ time }) => time) };
}

export async function loadResearchSample(base: Dataset, market: MarketSelection | undefined, sample: ResearchSample): Promise<Dataset> {
  const bounds = dateBounds(sample);
  const { start, end } = bounds;

  const first = base.candles[0]?.time;
  const last = base.candles.at(-1)?.time;
  if (first === undefined || last === undefined) throw new Error(t('请先打开有已收盘 K 线的标的。'));
  if (base.priceBasis === 'forward' && ((sample.from && sample.from < sampleDate(first))
    || (sample.through && sample.through > sampleDate(last)))) {
    throw new Error(t('请选择当前前复权快照内的样本日期。'));
  }

  let source = base;
  if (!base.priceBasis && market && needsHistory(base, market, sample)) {
    const selected = marketSelection(market.symbol, sample.period || market.period, market.tradeSessions);
    let anchor = Math.min(end ?? Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000));
    const pages: Dataset['candles'][] = [];
    const pageLimit = start === undefined ? 1 : 8;
    let exhausted = false;
    for (let page = 0; page < pageLimit; page++) {
      const batch = await loadMarketHistoryBefore(selected, anchor, 996);
      if (batch.candles.length === 0) {
        if (batch.warning) throw new Error(batch.warning);
        break;
      }
      pages.push(batch.candles);
      const boundary = batch.candles[0].time;
      if (start === undefined || start >= boundary || batch.exhausted) break;
      if (batch.warning) throw new Error(batch.warning);
      if (boundary >= anchor) break;
      anchor = boundary;
      exhausted = page + 1 === pageLimit;
    }
    if (exhausted) throw new Error(t('样本范围太长。请选择更粗的周期或缩短日期范围。'));
    source = {
      name: selected.symbol, hasVolume: true, candles: pages.reverse().flat(), interval: marketPeriodSeconds(selected.period),
      pineTimeframe: marketPeriodTimeframe(selected.period), cadenceLabel: marketPeriodLabel(selected.period),
      marketTradeSessions: selected.tradeSessions,
    };
  } else if (!market && (start !== undefined && sample.from < sampleDate(first))) {
    throw new Error(t('起始日期早于已加载的数据。'));
  }
  const candles = filterSample(source, bounds);
  if (candles.length < 2) throw new Error(t('样本至少需要两根已收盘 K 线。'));
  return { ...source, candles };
}
