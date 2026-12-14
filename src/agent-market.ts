import { AgentOperationError, type AgentRequest } from './agent-workspace';
import { backtestDefaults } from './backtest-defaults';
import { backtestSampleDates, defaultBacktestSampleRange } from './backtest-sample-range';
import { marketDataSourceState } from './market-data-gateway';
import { invokeResearch } from './research-client';
import { marketSelection, searchMarketSymbols, type MarketPeriod } from './market-feed';
import { prepareResearchHistory, researchMarketArgs } from './research-coverage';
import { sampleBounds, sampleDate } from './research-sample';
import type { LibraryEntry } from './script-library';
import { readStockHistory, stockSourceCapabilities } from './stock-history';
import { listingDirectory, readRecentSymbols, relatedListings, resolveSymbolQuery, searchSymbols, symbolMarket, symbolSearchExactMatch,
  type SymbolItem } from './symbols';

type Args<M extends 'prepare_market_sample' | 'resolve_market_symbol'> = Extract<AgentRequest, { method: M }>['args'];

const aliases = new Map<string, string[]>([
  ['preset:supertrend', ['超级趋势', '超級趨勢']],
  ['preset:supertrend-strategy', ['超级趋势', '超級趨勢', '超级趋势策略', 'Supertrend', 'Supertrend Backtest']],
  ['preset:ema-strategy', ['均线交叉', 'EMA 交叉', 'EMA Cross', 'EMA Cross Backtest']],
  ['preset:sma-validation', ['SMA 交叉', 'SMA Crossover']],
  ['preset:donchian-channel-rafaelpiccolo', ['唐奇安通道', 'Donchian Channel']],
  ['preset:rsi-2-tomazetti', ['RSI-2', 'RSI2']],
]);

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

export function agentScriptMatch(entry: LibraryEntry, query: string): 'id' | 'exact' | 'partial' | undefined {
  const term = normalize(query);
  if (entry.id === query) return 'id';
  const names = [entry.name, ...(aliases.get(entry.id) ?? [])].map(normalize);
  if (term && names.includes(term)) return 'exact';
  if ([...names, normalize(entry.id), normalize(entry.author ?? '')].some(field => field.includes(term))) return 'partial';
}

export async function resolveAgentSymbol({ query, market }: Args<'resolve_market_symbol'>, extra: readonly SymbolItem[],
  online = searchMarketSymbols) {
  const { exact, term, issue } = resolveSymbolQuery(query);
  const describe = (item: SymbolItem) => ({symbol:item.symbol, name:item.name, market:symbolMarket(item.symbol),
    asset_kind:item.assetKind, ...listingDirectory.describe(item.symbol)});
  const region = market ?? 'all';
  if (issue) throw new AgentOperationError('invalid_market_symbol', '无法识别交易所或证券代码。');
  if (exact && region !== 'all' && symbolMarket(exact) !== region) {
    const peers = relatedListings(exact, region);
    if (peers.length === 1) {
      return { status: 'resolved', ...describe(peers[0]), previous_symbol: exact, match: 'same_issuer', match_reason: 'same_issuer' };
    }
    return { status: peers.length ? 'needs_selection' : 'not_found', field: 'symbol', query, market,
      ...listingDirectory.describe(exact), previous_symbol: exact, candidates: peers.map(describe), match_reason: 'no_unique_relation',
      next_action: '无法唯一确定同一发行人在目标市场的证券。请结合公司名称和市场查找并核对，不要直接替换代码后缀。' };
  }
  const local = [...extra, ...readRecentSymbols()];
  let items = searchSymbols(term, region, local);
  // An explicit qualified code identifies an instrument even outside the small built-in catalog.
  // Availability is checked separately by the history provider.
  if (exact) {
    const item = items.find(item => item.symbol === exact);
    const info=describe(item ?? {symbol:exact,name:exact});
    return { status:'resolved', ...info, match_reason:'explicit_code',
      warning: info.listing_status==='retired' ? '已退市，仅可查询可用的历史数据。' : undefined };
  }
  let warning: string | undefined;
  if (!items.some(item => symbolSearchExactMatch(item, term)) && marketDataSourceState().source === 'longbridge') {
    try {
      items = searchSymbols(term, region, [...local, ...await online(term, region)]);
    } catch { warning = '长桥在线搜索暂不可用，仅列出本地候选。'; }
  }
  const tickers = items.filter(item => symbolSearchExactMatch(item, term) === 'ticker');
  const matches = tickers.length ? tickers : items.filter(item => symbolSearchExactMatch(item, term) === 'name');
  if (matches.length === 1) {
    const info=describe(matches[0]);
    if (info.listing_status !== 'retired' && info.listing_status !== 'unverified') {
      return { status: 'resolved', ...info, match_reason: tickers.length ? 'ticker' : 'name_or_alias' };
    }
    warning = '证券记录已失效或需要复核，请确认完整代码。';
  }
  const candidates = (matches.length ? matches : items).slice(0, 12)
    .map(describe);
  return { status: candidates.length ? 'needs_selection' : 'not_found', field: 'symbol', query, candidates, warning,
    catalog_version:listingDirectory.version, match_reason:matches.length ? 'ambiguous' : 'partial',
    next_action: '请按用户指定的市场或完整代码消歧。无法确定时请用户选择，勿默认选第一项。' };
}

export function checkListing(args: {symbol:string; selection?:{catalog_version:string;symbol:string;previous_symbol?:string}}) {
  const chosen = args.selection;
  if (!chosen) return;
  const market = symbolMarket(args.symbol);
  if (chosen.catalog_version !== listingDirectory.version || chosen.symbol !== args.symbol ||
    (chosen.previous_symbol && (market==='all' || !listingDirectory.peers(chosen.previous_symbol,market).includes(args.symbol)))) {
    throw new AgentOperationError('selection_changed','候选证券或上市关系已改变，请重新解析并核实目标。');
  }
}

export function agentMarketDefaults(chartPeriod?: MarketPeriod) {
  const { samplePeriod, sampleRange } = backtestDefaults();
  return { provider: marketDataSourceState().source, period: samplePeriod || chartPeriod || '1D',
    range: sampleRange === 'all' ? defaultBacktestSampleRange : sampleRange };
}

export function agentSamplePlan(args: Args<'prepare_market_sample'>, defaults = agentMarketDefaults(),
  today = sampleDate(Date.now() / 1000)) {
  const provider = args.provider ?? defaults.provider;
  if (provider === 'csv') throw new AgentOperationError('saved_source_required',
    '当前为本地 CSV。请用 list_history_datasets 和 freeze_history_dataset 选择本地批次，或明确指定在线行情源。');
  const fixed = stockSourceCapabilities(provider).fixedPeriod;
  const selection = marketSelection(args.symbol, args.period ?? fixed ?? defaults.period, args.trade_sessions ?? 'intraday');
  if ((fixed && selection.period !== fixed) || (args.trade_sessions === 'all' && selection.tradeSessions !== 'all')) {
    throw new AgentOperationError('invalid_market_session', '所选行情源、周期或交易时段不兼容。');
  }
  const range = args.from ? null : args.range ?? defaults.range;
  const dates = range ? backtestSampleDates(range, undefined, today) : { from: args.from!, through: args.through! };
  for (const date of [dates.from, dates.through]) {
    if (!date || !Number.isFinite(Date.parse(date)) || sampleDate(Date.parse(date) / 1000) !== date) {
      throw new AgentOperationError('invalid_dates', '请提供有效的 YYYY-MM-DD 起止日期。');
    }
  }
  sampleBounds(dates);
  return { provider, selection, range, ...dates };
}

export async function prepareAgentSample(args: Args<'prepare_market_sample'>, check: () => Promise<void>,
  defaults: ReturnType<typeof agentMarketDefaults>) {
  checkListing(args);
  const { provider, selection, range, from, through } = agentSamplePlan(args, defaults);
  const requested = { provider, symbol: selection.symbol, period:selection.period,
    trade_sessions:selection.tradeSessions ?? 'intraday', range, from, through };
  if (args.preparation === 'plan') return {requested};
  const notices: string[] = [];
  try {
    const query = { selection, from, through };
    // Freeze by provider reference so prices never round-trip through a browser or the Rust JSON bridge.
    let ref;
    if (provider === 'longbridge') {
      const preparation = await prepareResearchHistory(query);
      if (preparation.warning) notices.push(preparation.warning);
      ref = { source: provider, kind: 'cache', ...researchMarketArgs(selection) };
    } else {
      const { sample } = await readStockHistory({ ...query, source: provider }, note => notices.push(note));
      const id = sample.dataset.stockData?.batchId;
      if (!id) throw new Error('无法定位已保存的在线行情批次。');
      ref = { source: provider, kind: 'online', id };
    }
    await check();
    checkListing(args);
    if (args.preparation === 'reference') return {requested, provider_notices:notices, freeze:{ref,...sampleBounds(query)}};
    const snapshot = await invokeResearch<{ snapshot_id: string }>('freeze_history_dataset', { ref, ...sampleBounds(query) });
    await check();
    return { ...snapshot, requested: { provider, symbol: selection.symbol, period: selection.period,
      trade_sessions: selection.tradeSessions ?? 'intraday', range, from, through }, provider_notices: notices };
  } catch (error) {
    if (error instanceof AgentOperationError) throw error;
    const reason = error instanceof Error ? error.message : typeof error === 'string' ? error : '请检查行情连接和区间。';
    throw new AgentOperationError('sample_unavailable', ['已识别 '+selection.symbol+'，无法从指定来源准备行情。', ...notices, reason].join(' '));
  }
}
