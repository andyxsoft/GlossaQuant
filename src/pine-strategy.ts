import type { Context, Indicator, PineTS } from 'pinets';
import { createPineAudit } from './pine-audit';
import { closingDrawdowns } from './backtest-performance';
import type { Candle } from './data';
import type { EntryGate, BacktestRiskEvent, ClosedStrategyTrade, StrategyResult, StrategyTrade } from './pine';
import type { PineTradeProperties } from './pine-trade-properties';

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

function observeStrategyOrders(script: Indicator, audit: ReturnType<typeof createPineAudit>, warmupBars: number, halted: () => boolean,
  gate?:EntryGate, signals:NonNullable<StrategyResult['eventSignals']>=[]) {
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
        if (!warmupBars && name !== 'entry' && name !== 'order') continue;
        const original = strategy[name];
        if (typeof original !== 'function') throw new Error('当前 Pine 引擎无法隔离预热阶段的模拟委托。');
        strategy[name] = (...args: unknown[]) => {
          if (context.idx < warmupBars) return;
          if (name !== 'entry' && name !== 'order') return original.apply(strategy, args);
          if (halted()) return audit.record(context, name, undefined, 'halted');
          if (gate && name !== 'entry') throw new Error('事件窗口仅支持 strategy.entry 市价开仓。');
          const bar = gate?.bars[context.idx];
          if (gate && (!bar || bar.inside === null)) throw new Error('该收盘缺少有效事件输入。');
          const state = context.strategy!;
          // PineTS appends new orders, replacing any pending order with the same ID.
          const before = state.pending_orders;
          const previous = before.at(-1);
          const result = original.apply(strategy, args);
          const last = state.pending_orders.at(-1);
          const order = last !== previous && last?.category !== 'exit' ? last : undefined;
          if (!gate || !order || !bar || bar.inside === null) {
            audit.record(context, name, order);
            return result;
          }
          if (order.type !== 'market' || before.some(o => o.category === 'entry') ||
              signals.at(-1)?.time === bar.time) throw new Error('事件窗口仅支持每根一次市价开仓。');
          const allowed = gate.mode === 'off' || bar.inside === (gate.mode === 'inside');
          const exitOnly = !allowed && order.direction * state.position_size < 0;
          signals.push({time:bar.time,direction:order.direction,inside:bar.inside,allowed,exitOnly});
          audit.record(context, name, order, allowed ? undefined : 'filtered');
          if (!allowed) {
            state.pending_orders = before;
            if (exitOnly) strategy.close_all();
          }
          return result;
        };
      }
    }
    return fn(context);
  }, fn);
}

const riskExitComments = {
  stop_loss: 'Workbench stop loss',
  take_profit: 'Workbench take profit',
  max_drawdown: 'Workbench maximum drawdown',
};

function createRiskMonitor(settings: PineTradeProperties) {
  const { stop_loss_pct: stop = 0, take_profit_pct: target = 0, max_drawdown_pct: drawdown = 0,
    margin_warning_pct: marginWarning = 10 } = settings;
  const events: BacktestRiskEvent[] = [];
  let peak: number | undefined;
  let lastCloseCount = 0;
  let belowMarginWarning = false;
  let insolvent = false;
  let halted = false;

  function afterBar(context: Context, state: BrokerState, time: number, close: number) {
    const { position_size: size, position_avg_price: average, equity } = state;
    const broker = context.pine.strategy;
    if (state.closedtrades.slice(lastCloseCount).some((trade) => trade.exit_comment === 'Margin call')) {
      events.push({ time, kind: 'margin_call' });
    }
    lastCloseCount = state.closedtrades.length;
    if (equity <= 0 && !insolvent) events.push({ time, kind: 'insolvency' });
    insolvent = equity <= 0;

    const liquidationPrice = size && marginWarning ? Number(broker.margin_liquidation_price?.()) : NaN;
    const distance = close > 0 && liquidationPrice > 0 ? Math.sign(size) * (close - liquidationPrice) / close * 100 : Infinity;
    const nearMargin = Number.isFinite(distance) && distance <= marginWarning;
    if (nearMargin && !belowMarginWarning) events.push({ time, kind: 'margin_warning', distancePercent: distance, liquidationPrice });
    belowMarginWarning = nearMargin;

    peak = Math.max(peak ?? state.initial_capital, equity);
    if (halted) return;
    const returnPercent = size && average > 0 ? Math.sign(size) * (close / average - 1) * 100 : undefined;
    let reason: keyof typeof riskExitComments | undefined;
    if (drawdown && peak > 0 && (1 - equity / peak) * 100 >= drawdown - 1e-9) {
      halted = true;
      reason = 'max_drawdown';
    } else if (returnPercent !== undefined) {
      if (stop && returnPercent <= -stop + 1e-9) reason = 'stop_loss';
      else if (target && returnPercent >= target - 1e-9) reason = 'take_profit';
    }
    if (reason) {
      events.push({ time, kind: reason });
      broker.cancel_all();
      if (size) broker.close_all(riskExitComments[reason]);
    }
  }

  return { afterBar, events, halted: () => halted };
}

export async function runStrategy(engine: PineTS, script: Indicator, candles: readonly Candle[], syntax: string,
  confirmedMarketRequests = false, csvRequiresTick = false, warmupBars = 0, settings: PineTradeProperties = {}, gate?: EntryGate) {
  const equity: StrategyResult['equity'] = [];
  let context: Context | undefined;
  const risk = createRiskMonitor(settings);
  const signals:NonNullable<StrategyResult['eventSignals']> = [];
  const audit = createPineAudit(candles, warmupBars);
  observeStrategyOrders(script, audit, warmupBars, risk.halted, gate, signals);

  // The paginated PineTS API exposes broker state after each bar, including
  // fills processed after the script. A Pine plot of strategy.equity can miss those fills.
  for await (const page of engine.run(script, undefined, 1)) {
    context = page.fullContext;
    const state = context.strategy;
    if (!state) throw new Error('策略没有初始化');
    if (!equity.length) {
      const { config } = state;
      if (gate && (config.process_orders_on_close || config.calc_on_order_fills || config.calc_on_every_tick)) {
        throw new Error('事件实验要求收盘判定、下一开盘成交，不支持成交后重算。');
      }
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
    const time = timeOfBar(candles, page.idx);
    equity.push({ time, value: state.equity });
    if (page.idx >= warmupBars) {
      risk.afterBar(context, state, time, candles[page.idx].close);
      audit.afterBar(context, page.idx);
    }
  }

  const state = context?.strategy;
  if (!context || !state) throw new Error('策略没有运行结果');
  const closedTrades = state.closedtrades.map((trade) => readClosedTrade(trade, candles));
  const openTrades = state.opentrades.map((trade) => readTrade(trade, candles));
  const netProfit = closedTrades.reduce((sum, trade) => sum + trade.profit, 0);
  const { closeDrawdown, maxCloseDrawdown } = closingDrawdowns(equity.slice(warmupBars), state.initial_capital);
  const strategy: StrategyResult = {
    pineVersion: context.pineVersion ?? undefined,
    maxCloseDrawdownPercent: maxCloseDrawdown,
    closeDrawdown,
    ...(gate && { eventSignals: signals }),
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
    marginLong: state.config.margin_long,
    marginShort: state.config.margin_short,
    riskEvents: risk.events,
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
    ...audit.result(strategyWarnings(context, state, syntax, confirmedMarketRequests)),
  };
  return { context, strategy };
}
