import type { Dataset, StockDataProvenance } from './data';
import { t } from './i18n';
import { workbenchHost as desktopBridge } from './workbench-host';
import { invokeResearch } from './research-client';
import { marketError, type MarketSelection } from './market-feed';
import { freezeResearchSample, prepareResearchHistory, readPreparedResearchSample, type ResearchFreezeSample } from './research-coverage';
import { sampleBounds, sampleDate } from './research-sample';

interface DateRange { from: string; through: string }
interface MarketHistoryQuery extends DateRange { selection: MarketSelection }
type SampleBounds = { from: string; to: string };
type StockHistoryWarning = (message: string) => void;

interface StockSourceCapabilities {
  chartFeed: 'live' | 'history';
  fixedPeriod?: MarketSelection['period'];
  extendedSessions: boolean;
}

interface OnlineStockAdapter {
  label: string;
  markets: string;
  examples: string;
  capabilities: StockSourceCapabilities;
  description: Record<'chart' | 'backtest', readonly string[]>;
  read(query: MarketHistoryQuery, bounds: SampleBounds, onWarning?: StockHistoryWarning): Promise<ResearchFreezeSample>;
}

function publicDailySource(
  source: StockDataProvenance['source'],
  config: Pick<OnlineStockAdapter, 'label' | 'markets' | 'examples'> & { summary: string },
): OnlineStockAdapter {
  const { summary, ...info } = config;
  return {
    ...info,
    capabilities: { chartFeed: 'history', fixedPeriod: '1D', extendedSessions: false },
    description: {
      chart: [summary, '主图请求近一年，最晚取到当地上一交易日。实际范围按标的。'],
      backtest: [summary, '单次可请求约十年，最晚取到当地上一交易日。实际范围按标的。'],
    },
    read: (query, bounds, onWarning) => readPublicDailyHistory(source, query, bounds, onWarning),
  };
}

const longbridgeAccess = '需联网并授权 OpenAPI。实时、延迟和可用历史取决于市场及账户权限。';
const onlineSources = {
  longbridge: {
    label: '长桥', markets: '沪深 A 股、港股、美股', examples: 'AAPL.US / 700.HK / 600519.SH',
    capabilities: { chartFeed: 'live', extendedSessions: true },
    description: {
      chart: ['多周期 K 线和盘中行情。主图默认不复权，部分周期支持前复权。', longbridgeAccess],
      backtest: ['多周期历史 K 线。在线历史回测使用不复权价格。', longbridgeAccess],
    },
    async read(query, _bounds, onWarning) {
      const coverage = await prepareResearchHistory(query);
      if (coverage.warning) onWarning?.(coverage.warning);
      return readPreparedResearchSample(query);
    },
  },
  tencent: publicDailySource('tencent', {
    label: '腾讯行情', markets: '沪深 A 股、常见港股', examples: '700.HK / 600519.SH',
    summary: '联网按需读取，仅提供不复权历史日线。',
  }),
  yahoo: publicDailySource('yahoo', {
    label: 'Yahoo Finance', markets: '沪深 A 股、常见港股、美股', examples: 'AAPL.US / 700.HK / 600519.SH',
    summary: '联网按需读取，仅提供按拆股调整的历史日线。',
  }),
} satisfies Record<string, OnlineStockAdapter>;

export type OnlineStockSource = keyof typeof onlineSources;
export type StockHistoryQuery = (MarketHistoryQuery & { source: OnlineStockSource })
  | (DateRange & { source: 'csv'; datasetId: string });

export interface StockHistoryResult {
  source: StockHistoryQuery['source'];
  sample: ResearchFreezeSample;
}

export function stockSourceCapabilities(source: OnlineStockSource): Readonly<StockSourceCapabilities> {
  return onlineSources[source].capabilities;
}

export function stockSourceLabel(source: OnlineStockSource) {
  return t(onlineSources[source].label);
}

export function stockPriceBasisLabel(basis: StockDataProvenance['priceBasis']) {
  return t(basis === 'splitAdjusted' ? '拆股调整' : '不复权');
}

export function fillStockSourceOptions(select: HTMLSelectElement) {
  const current = select.value;
  select.replaceChildren(...Object.keys(onlineSources).filter(isOnlineStockSource).map(id => new Option(stockSourceLabel(id), id)));
  if (isOnlineStockSource(current)) select.value = current;
}

export function isOnlineStockSource(value: string): value is OnlineStockSource {
  return Object.hasOwn(onlineSources, value);
}

export function showStockSourceCoverage(
  value: string, surface: 'chart' | 'backtest', details: HTMLElement, symbol: HTMLInputElement,
) {
  if (!isOnlineStockSource(value)) return;
  const source = onlineSources[value];
  const markets = document.createElement('strong');
  markets.textContent = t(source.markets);
  details.replaceChildren(markets, ...source.description[surface].map(text => {
    const line = document.createElement('p');
    line.textContent = t(text);
    return line;
  }));
  symbol.placeholder = source.examples;
}

const longbridgeRetry = '可切换到长桥核对，实际覆盖取决于 OpenAPI 权限。';

function dailyCoverageNotice(candles: Dataset['candles'], from: string, through: string) {
  const first = candles[0].time;
  const last = candles.at(-1)!.time;
  const fortnight = 14 * 86400;
  // A weekday is not necessarily a trading day. Flag long gaps without claiming specific bars are missing.
  if (first - Date.parse(from) / 1000 > fortnight || Date.parse(through) / 1000 - last > fortnight
    || candles.some((bar, index) => index > 0 && bar.time - candles[index - 1].time > fortnight)) {
    return [t('实际返回 {first} 至 {last}，所选范围有较长区段未返回日线。', {
      first: sampleDate(first), last: sampleDate(last),
    }), t(longbridgeRetry)].join(' ');
  }
}

async function readPublicDailyHistory(
  source: StockDataProvenance['source'], query: MarketHistoryQuery, bounds: SampleBounds, onWarning?: StockHistoryWarning,
): Promise<ResearchFreezeSample> {
  if (!desktopBridge) throw new Error(t('请在桌面工作台读取股票行情。'));
  const { candles, hasVolume, provenance, queryThrough, storage, warning } = await desktopBridge.core.invoke<{
    candles: Dataset['candles']; hasVolume: boolean; provenance: StockDataProvenance; queryThrough: string;
    storage: 'cache' | 'download'; warning?: string;
  }>('read_stock_daily_history', {
    request: { symbol: query.selection.symbol, from: query.from, through: query.through },
  }, source).catch((error: unknown) => {
    const reason = typeof error === 'string' || error instanceof Error ? t(marketError(error)) : t('无法读取所选行情。');
    throw new Error([reason, t(longbridgeRetry)].join(' '));
  });
  const notice = dailyCoverageNotice(candles, bounds.from, queryThrough);
  const first = sampleDate(candles[0].time);
  const last = sampleDate(candles.at(-1)!.time);
  const messages = [storage === 'cache' && t('本机历史行情 {first} 至 {last}', { first, last }),
    warning && t(warning), notice].filter(Boolean);
  if (messages.length) onWarning?.(messages.join(' · '));
  return {
    dataset: {
      name: query.selection.symbol, candles, interval: 86400, hasVolume, pineTimeframe: 'D',
      cadenceLabel: '日线', stockData: provenance,
    },
    ...bounds,
  };
}

export async function readStockHistory(query: StockHistoryQuery, onWarning?: StockHistoryWarning): Promise<StockHistoryResult> {
  const bounds = sampleBounds(query);
  if (query.source === 'csv') {
    const { dataset } = await invokeResearch<{ dataset: Dataset }>('read_history_dataset', {
      ref: { source: 'csv', kind: 'csv', id: query.datasetId }, ...bounds,
    });
    if (dataset.candles.length < 2) throw new Error(t('样本至少需要两根已收盘 K 线。'));
    return { source: query.source, sample: { dataset, ...bounds, csvDatasetId: query.datasetId } };
  }
  if (!bounds.from || !bounds.to) throw new Error(t('请选择回测起止日期。'));
  const adapter: OnlineStockAdapter = onlineSources[query.source];
  const { fixedPeriod, extendedSessions } = adapter.capabilities;
  if ((fixedPeriod && query.selection.period !== fixedPeriod) || (!extendedSessions && query.selection.tradeSessions === 'all')) {
    throw new Error([t('所选行情源不支持这个周期或交易时段。'), t(longbridgeRetry)].join(' '));
  }
  const sample = await adapter.read(query, { from: bounds.from, to: bounds.to }, onWarning);
  return { source: query.source, sample };
}

export async function readRecentStockHistory(source: OnlineStockSource, selection: MarketSelection, onWarning?: StockHistoryWarning) {
  const now = Math.floor(Date.now() / 1000);
  const { sample } = await readStockHistory({
    source, selection, from: sampleDate(now - 365 * 86400), through: sampleDate(now),
  }, onWarning);
  return sample.dataset;
}

export function freezeStockHistory(query: StockHistoryQuery, onWarning?: StockHistoryWarning) {
  if (query.source === 'csv') {
    return invokeResearch<{ snapshot_id: string }>('freeze_history_dataset', {
      ref: { source: 'csv', kind: 'csv', id: query.datasetId }, ...sampleBounds(query),
    });
  }
  return readStockHistory(query, onWarning).then(({ source, sample }) => {
    const id = sample.dataset.stockData?.batchId;
    return id ? invokeResearch<{ snapshot_id: string }>('freeze_history_dataset', {
      ref: { source, kind: 'online', id }, from: sample.from, to: sample.to,
    }) : freezeResearchSample(sample);
  });
}
