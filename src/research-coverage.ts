import { workbenchHost as desktopBridge } from './workbench-host';
import { invokeResearch } from './research-client';
import { sourceMarketSelection, type MarketSelection } from './market-feed';
import type { Dataset } from './data';
import { isCustomMarketPeriod, marketPeriodSeconds } from './market-periods';
import { sampleBounds } from './research-sample';

export interface ResearchCoverageQuery {
  selection: MarketSelection;
  from?: string;
  through?: string;
  barTimes?: number[];
  observed?: boolean;
}

export interface ResearchCoverage {
  scope: 'cache' | 'chart' | 'csv';
  symbol?: string;
  period?: string;
  bars: number;
  first_bar: string | null;
  last_bar: string | null;
  requested_from: string | null;
  requested_to: string | null;
  calendar_verified: boolean;
  market_timezone: string | null;
  first_date: string | null;
  last_date: string | null;
  latest_confirmed_bar: string | null;
  latest_confirmed_date: string | null;
  latest_expected_trading_date?: string | null;
  calendar_status: 'verified' | 'partial' | 'unavailable' | 'not_applicable';
  intraday_coverage?: {
    status: 'checked' | 'partial' | 'unavailable';
    suspected_gap_count?: number;
    suspected_missing_bars?: number;
    incomplete_window_count?: number;
    extended_boundaries_unverified?: boolean;
    examples?: { day: string; kind: 'start' | 'end' | 'internal' | 'empty_session'; from: string; to: string; expected_bars: number }[];
  };
  calendar_from_date: string | null;
  calendar_to_date: string | null;
  full_trading_days: number | null;
  half_trading_days: number | null;
  closed_days: number | null;
  unknown_calendar_days: number | null;
  unknown_calendar_examples: string[];
  missing_trading_days: number | null;
  missing_trading_examples: string[];
  incomplete_explicit_start: boolean | null;
  incomplete_explicit_end: boolean | null;
  cache_latest_bar?: string | null;
  cache_checked_at?: string | null;
  cache_unavailable?: boolean;
  sample_truncated?: boolean;
}

export interface ResearchFreezeSample {
  dataset: Dataset;
  from?: string;
  to?: string;
  market?: ReturnType<typeof researchMarketArgs>;
  origin?: 'cache' | 'forward';
  csvDatasetId?: string;
}

export function freezeResearchSample({ csvDatasetId, ...sample }: ResearchFreezeSample) {
  return csvDatasetId ? invokeResearch<{ snapshot_id: string }>('freeze_csv_dataset', {
    dataset_id: csvDatasetId, from: sample.from, to: sample.to,
  }) : invokeResearch<{ snapshot_id: string }>('freeze_current', sample);
}

export interface ResearchHistoryPreparation {
  symbol: string;
  period: string;
  tradeSessions: 'intraday' | 'all';
  from: number;
  to: number;
  status: 'complete' | 'partial' | 'unavailable';
  cached: number;
  fetched: number;
  requests: number;
  warning?: string;
  reason?: 'offline' | 'providerError' | 'providerEmpty' | 'unconfirmed' | 'limit';
}

export function researchMarketArgs(selection: MarketSelection) {
  return { symbol: selection.symbol, period: selection.period, trade_sessions: selection.tradeSessions };
}

export function researchRangeKey({ selection, from, through }: ResearchCoverageQuery) {
  return [selection.symbol, selection.period, selection.tradeSessions ?? 'intraday', from ?? '', through ?? ''].join('|');
}

function queryBounds({ from, through }: ResearchCoverageQuery) {
  return sampleBounds({ from: from ?? '', through: through ?? '' });
}

export function readResearchCoverage(query: ResearchCoverageQuery) {
  const { selection, barTimes } = query;
  const bounds = queryBounds(query);
  const scope = barTimes === undefined ? 'inspect_market_coverage' : 'inspect_current_coverage';
  return invokeResearch<ResearchCoverage>(scope, { ...researchMarketArgs(selection), ...bounds,
    ...(barTimes === undefined ? {} : { bar_times: barTimes }),
  });
}

export async function prepareResearchHistory(query: ResearchCoverageQuery) {
  const bridge = desktopBridge;
  if (!bridge) throw new Error('Historical preparation requires the desktop workbench');
  const bounds = queryBounds(query);
  if (!bounds.from || !bounds.to) throw new Error('Historical preparation requires both dates');
  const source = sourceMarketSelection(query.selection);
  // The cache reader uses one target interval of source bars for the leading custom bucket.
  const padding = isCustomMarketPeriod(query.selection.period) ? marketPeriodSeconds(query.selection.period) : 0;
  const from = Date.parse(bounds.from) / 1000 - padding;
  const to = Date.parse(bounds.to) / 1000;
  return bridge.core.invoke<ResearchHistoryPreparation>('prepare_market_history', { ...source, from, to }, 'longbridge');
}

export async function readPreparedResearchSample(query: ResearchCoverageQuery): Promise<ResearchFreezeSample> {
  const bounds = queryBounds(query);
  const market = researchMarketArgs(query.selection);
  const dataset = await invokeResearch<Dataset>('read_cached_research_sample', { ...market, ...bounds });
  return { dataset, ...bounds, market, origin: 'cache' };
}

export async function refreshResearchCalendar({ selection }: ResearchCoverageQuery, coverage: ResearchCoverage) {
  const { calendar_from_date: from, calendar_to_date: to } = coverage;
  if (!desktopBridge || !from || !to) return;
  const result = await desktopBridge.core.invoke<{ status: 'available' | 'partial' | 'unavailable' | 'error' }>(
    'refresh_market_calendar', { symbol: selection.symbol, from, to },
  );
  if (result.status === 'error' || result.status === 'unavailable') throw new Error('Trading calendar update unavailable');
}
