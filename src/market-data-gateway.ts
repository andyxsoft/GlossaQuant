import type { WorkbenchHost } from './workbench-host';
import type { StockDataProvenance } from './data';

export type MarketDataSource = 'longbridge' | StockDataProvenance['source'] | 'csv';

const marketFeatures = {
  warm_market_stream: '实时 K 线',
  read_market_cache: '历史缓存',
  sync_market: '实时 K 线',
  sync_comparison_market: '对比行情',
  set_secondary_chart_subscriptions: '实时 K 线',
  load_market_history_before: '扩展历史区间',
  load_market_history_window: '扩展历史区间',
  prepare_market_history: '历史区间补齐',
  load_forward_history: '前复权历史',
  read_stock_daily_history: '历史日线',
  refresh_market_calendar: '交易日历',
  read_market_exchange_statuses: '交易所状态',
  read_market_exchange_hours: '交易时段',
  search_market_symbols: '在线标的搜索',
  verify_watchlist_symbols: '证券代码核验',
  read_market_quotes: '实时报价',
  set_market_quote_symbols: '实时报价',
  read_market_profile: '证券资料与估值',
  read_market_microstructure: '盘口和逐笔成交',
  read_market_symbol_news: '证券新闻',
  read_market_company_events: '公司事件',
  read_chart_company_events: '公司事件',
  screen_market_stocks: '市场选股',
  read_pine_screener_sample: 'Pine 筛选样本',
  read_script_alert_sample: '脚本提醒样本',
  create_alert: '价格提醒',
  create_watchlist_alert: '自选提醒',
  create_script_alert: '脚本提醒',
  create_draft_observation: '策略观察',
} as const;

type MarketCommand = keyof typeof marketFeatures;

interface MarketDataAdapter {
  label: string;
  command(operation: MarketCommand): string | undefined;
  arguments?(args: Record<string, unknown>): Record<string, unknown>;
}

function onlineDailyAdapter(source: StockDataProvenance['source'], label: string): MarketDataAdapter {
  return {
    label,
    command: operation => operation === 'read_stock_daily_history' ? operation : undefined,
    arguments: args => ({ ...args, request: { ...args.request as object, source } }),
  };
}

const sources: Record<MarketDataSource, MarketDataAdapter> = {
  longbridge: {
    label: '长桥',
    command: operation => operation === 'read_stock_daily_history' ? undefined : operation,
  },
  tencent: onlineDailyAdapter('tencent', '腾讯行情'),
  yahoo: onlineDailyAdapter('yahoo', 'Yahoo Finance'),
  csv: { label: '本地 CSV', command: () => undefined },
};

const changes = new EventTarget();
const unavailable = new Set<string>();
let current: MarketDataSource = 'longbridge';

export function marketDataSourceState() {
  return { source: current, label: sources[current].label, unavailable: [...unavailable] };
}

export function onMarketDataSourceChange(listener: () => void) {
  changes.addEventListener('change', listener);
}

export function selectMarketDataSource(source: MarketDataSource) {
  if (source === current) return;
  current = source;
  unavailable.clear();
  changes.dispatchEvent(new Event('change'));
}

export function supportsMarketData(command: MarketCommand, source = current) {
  return Boolean(sources[source].command(command));
}

export function isMarketDataCommand(command: string): command is MarketCommand {
  return Object.hasOwn(marketFeatures, command);
}

export class MarketDataUnavailable extends Error {
  readonly source: MarketDataSource;
  readonly label: string;
  readonly feature: string;

  constructor(source: MarketDataSource, label: string, feature: string) {
    super(`${label}暂未提供${feature}。可切换到长桥重试。`);
    this.source = source;
    this.label = label;
    this.feature = feature;
  }
}

export function requireMarketData(command: MarketCommand, source = current) {
  const native = sources[source].command(command);
  if (native) return native;
  const feature = marketFeatures[command];
  if (source === current && !unavailable.has(feature)) {
    unavailable.add(feature);
    changes.dispatchEvent(new Event('change'));
  }
  throw new MarketDataUnavailable(source, sources[source].label, feature);
}

function cleanupRequest(command: MarketCommand, args: Record<string, unknown>) {
  const ids = command === 'set_market_quote_symbols' ? args.symbols
    : command === 'set_secondary_chart_subscriptions' ? args.selections : undefined;
  return Array.isArray(ids) && ids.length === 0;
}

const marketEvents: Record<string, MarketCommand> = {
  'market-candle': 'sync_market',
  'market-stream-recovered': 'sync_market',
  'market-stream-interrupted': 'sync_market',
  'market-cache-error': 'read_market_cache',
  'market-history-ready': 'read_market_cache',
  'market-quote': 'set_market_quote_symbols',
  'market-quote-subscription': 'set_market_quote_symbols',
  'stock-screener-scan-progress': 'screen_market_stocks',
};

export function withMarketDataGateway(host: WorkbenchHost): WorkbenchHost {
  return {
    event: {
      listen<T>(name: string, callback: (event: { payload: T }) => void) {
        const operation = marketEvents[name];
        return host.event.listen<T>(name, event => {
          if (!operation || supportsMarketData(operation)) callback(event);
        });
      },
    },
    core: {
      async invoke<T>(command: string, args: Record<string, unknown>, source = current) {
        if (!isMarketDataCommand(command) || cleanupRequest(command, args)) return host.core.invoke<T>(command, args);
        const native = requireMarketData(command, source);
        return host.core.invoke<T>(native, sources[source].arguments?.(args) ?? args);
      },
    },
  };
}
