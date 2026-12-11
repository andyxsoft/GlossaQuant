import type { Context, Indicator, PineTS } from 'pinets';
import type { Candle } from './data';
import type { ClosedStrategyTrade, StrategyResult, StrategyTrade } from './pine';

type BrokerState = NonNullable<Context['strategy']>;
type BrokerTrade = BrokerState['closedtrades'][number];

function timeOfBar(candles: readonly Candle[], index?: number, fallback?: number): number {
  const time = index === undefined ? undefined : candles[index]?.time;
  if (time !== undefined) return time;
  if (fallback !== undefined && Number.isFinite(fallback)) return Math.floor(fallback / 1000);
  throw new Error('策略成交缺少有效的 K 线时间');
}

function readTrade(trade: BrokerTrade, candles: readonly Candle[]): StrategyTrade {
  return {
    id: trade.id,
    entryId: trade.entry_id,
    entryTime: timeOfBar(candles, trade.entry_bar_index, trade.entry_time),
    entryPrice: trade.entry_price,
    size: trade.size,
    commission: trade.commission ?? 0,
  };
}

function readClosedTrade(trade: BrokerTrade, candles: readonly Candle[]): ClosedStrategyTrade {
  const { exit_price: exitPrice, profit } = trade;
  if (exitPrice === undefined || profit === undefined) throw new Error('策略平仓缺少成交价或盈亏');
  return {
    ...readTrade(trade, candles),
    exitId: trade.exit_id ?? '',
    exitTime: timeOfBar(candles, trade.exit_bar_index, trade.exit_time),
    exitPrice,
    profit,
  };
}

function strategyWarnings(context: Context, state: BrokerState, syntax: string, confirmedMarketRequests: boolean): string[] {
  const warnings = new Set<string>();
  if (state.config.calc_on_every_tick) warnings.add('当前仅回放历史 K 线，不模拟实时逐笔计算。');
  if (state.config.slippage && !context.pine.syminfo?.mintick) {
    warnings.add('CSV 未提供标的最小变动价位，PineTS 按 0.01 计算每 tick 滑点。');
  }
  if (!confirmedMarketRequests && /\b(?:session\s*\.|time(?:_close)?\s*\(|syminfo\s*\.\s*(?:session|timezone))/.test(syntax)) {
    warnings.add('本地行情未提供交易所时区或交易日历，脚本未指定时区时默认使用 UTC。');
  }
  if (/\b(?:oca_name|oca_type)\s*=|\bstrategy\s*\.\s*oca\s*\./.test(syntax)) {
    warnings.add('PineTS 对 OCA 联动订单的行为与 TradingView 可能有差异。');
  }
  for (const warning of context.warnings) {
    if (warnings.size >= 6) break;
    warnings.add(warning.message.slice(0, 240));
  }
  return [...warnings];
}

export function prepareStrategyWarmup(script: Indicator, warmupBars: number) {
  if (!warmupBars) return;
  const prepared = script.prepare();
  const { fn } = prepared;
  const initialized = new WeakSet<Context>();
  prepared.fn = Object.assign((context: Context) => {
    if (!context.isSecondaryContext && !initialized.has(context)) {
      initialized.add(context);
      const strategy = context.pine.strategy;
      // The current PineTS namespace binds these commands on the primary context.
      // Keep indicator and strategy configuration evaluation during warm-up.
      for (const name of ['order', 'entry', 'exit', 'close', 'close_all', 'cancel', 'cancel_all']) {
        const original = strategy[name];
        if (typeof original !== 'function') throw new Error('当前 Pine 引擎无法隔离预热阶段的模拟委托。');
        strategy[name] = (...args: unknown[]) => {
          if (context.idx >= warmupBars) return original.apply(strategy, args);
        };
      }
    }
    return fn(context);
  }, fn);
}

export async function runStrategy(engine: PineTS, script: Indicator, candles: readonly Candle[], syntax: string,
  confirmedMarketRequests = false, csvRequiresTick = false, warmupBars = 0) {
  const equity: StrategyResult['equity'] = [];
  let context: Context | undefined;

  // The paginated PineTS API exposes broker state after each bar, including
  // fills processed after the script. A Pine plot of strategy.equity can miss those fills.
  for await (const page of engine.run(script, undefined, 1)) {
    context = page.fullContext;
    const state = context.strategy;
    if (!state) throw new Error('策略没有初始化');
    if (!equity.length) {
      const { config } = state;
      if (csvRequiresTick && config.slippage) throw new Error('CSV 回测使用非零滑点时，须明确填写模拟最小变动价位。');
      if (confirmedMarketRequests && (config.calc_on_every_tick || config.calc_on_order_fills)) {
        throw new Error('跨周期策略按 K 线收盘计算，请关闭逐笔计算和成交后重算。');
      }
      if (config.use_bar_magnifier) {
        throw new Error('本地回测只有单周期历史 K 线，请关闭 use_bar_magnifier');
      }
      if ('calc_on_every_history_tick' in config && config.calc_on_every_history_tick) {
        throw new Error('本地回测没有历史逐笔行情，请关闭 calc_on_every_history_tick');
      }
    }
    if (page.idx < warmupBars && (state.pending_orders.length || state.opentrades.length || state.closedtrades.length
      || state.equity !== state.initial_capital)) throw new Error('预热阶段产生了模拟委托或账户变化。');
    if (!Number.isFinite(state.equity)) throw new Error('策略返回了无效净值，请检查行情或策略参数');
    equity.push({ time: timeOfBar(candles, page.idx), value: state.equity });
  }

  const state = context?.strategy;
  if (!context || !state) throw new Error('策略没有运行结果');
  const closedTrades = state.closedtrades.map((trade) => readClosedTrade(trade, candles));
  const openTrades = state.opentrades.map((trade) => readTrade(trade, candles));
  const netProfit = closedTrades.reduce((sum, trade) => sum + trade.profit, 0);
  const strategy: StrategyResult = {
    initialCapital: state.initial_capital,
    finalEquity: state.equity,
    netProfit,
    // The broker books entry commission immediately, including on still-open lots.
    openProfit: openTrades.length ? state.openprofit + (state.netprofit - netProfit) : 0,
    maxDrawdown: state.max_drawdown,
    maxDrawdownPercent: state.max_drawdown_percent_value,
    currency: state.account_currency,
    defaultQtyType: state.config.default_qty_type,
    defaultQtyValue: state.config.default_qty_value,
    wins: closedTrades.filter((trade) => trade.profit > 0).length,
    positionSize: state.position_size,
    processOrdersOnClose: Boolean(state.config.process_orders_on_close),
    calcOnOrderFills: Boolean(state.config.calc_on_order_fills),
    slippage: state.config.slippage ?? 0,
    commissionType: state.config.commission_type ?? 'percent',
    commissionValue: state.config.commission_value ?? 0,
    equity,
    closedTrades,
    openTrades,
    warnings: strategyWarnings(context, state, syntax, confirmedMarketRequests),
  };
  return { context, strategy };
}
