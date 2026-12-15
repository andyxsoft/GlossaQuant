import type { Context } from 'pinets';
import type { Candle } from './data';
import type { DrawdownEpisode, PineOrderRecord, StrategyResult } from './pine';

type State = NonNullable<Context['strategy']>;
type Order = State['pending_orders'][number];
type Pending = { row: PineOrderRecord; order: Order; isolated: boolean };
const maxRecords = 4096;

// Without an explicit tick the broker uses the unrounded bar price.
function onTick(price: number, tick?: number) {
  return !tick || Math.abs(price / tick - Math.round(price / tick)) <= 1e-7;
}

export function createPineAudit(candles: readonly Candle[], warmup: number) {
  const orders: PineOrderRecord[] = [];
  const pending = new Map<Order, Pending>();
  const orderAudit: NonNullable<StrategyResult['orderAudit']> = {
    calls: 0, omitted: 0, marginCancellations: 0, negativeCashFills: 0, financingInterestMode: 'not_modeled',
  };
  let peak: number | undefined;
  let peakTime = candles[warmup].time;
  let maxPercent = 0;
  let intrabarDrawdown: DrawdownEpisode | undefined;

  function record(context: Context, command: PineOrderRecord['command'], order?: Order, blocked?: 'filtered' | 'halted') {
    if (context.idx < warmup) return;
    orderAudit.calls++;
    if (orders.length >= maxRecords) {
      orderAudit.omitted++;
      return;
    }
    const { time, close } = candles[context.idx];
    const row: PineOrderRecord = { command, time, status: blocked ?? (order ? 'pending' : 'not_submitted') };
    orders.push(row);
    if (blocked) row.reason = blocked === 'filtered' ? 'event_gate' : 'drawdown_halt';
    if (!order) return;
    const { direction, type, qty } = order;
    Object.assign(row, { id: String(order.id).slice(0, 160), direction, type, requestedQty: qty });
    const state = context.strategy!;
    const config = state.config;
    const tick = context.pine.syminfo?.mintick;
    if (type === 'market' && !config.calc_on_order_fills && onTick(close, tick)) {
      row.sizingPrice = close + direction * (config.slippage ?? 0) * (tick ?? 0.01);
    }
    if (blocked) return;
    // PineTS replaces an order of the same ID. Keep its object until after
    // matching, since the broker removes both filled and cancelled orders.
    const isolated = type === 'market' && !order.oca_name && !order._isReversalEntry &&
      state.position_size === 0 && state.pending_orders.length === 1 &&
      !config.calc_on_order_fills && !config.process_orders_on_close && !config.calc_on_every_tick;
    if (isolated) row.availableEquity = state.equity;
    pending.set(order, { row, order, isolated });
  }

  function checkFunding(context: Context, entry: Pending, index: number) {
    const { row, order } = entry;
    const state = context.strategy!;
    const { config } = state;
    const long = order.direction === 1;
    const margin = long ? config.margin_long : config.margin_short;
    const available = row.availableEquity;
    if (!entry.isolated || available === undefined || order.bar + 1 !== index || margin === undefined) return;
    const tick = context.pine.syminfo?.mintick;
    const open = candles[index].open;
    // The broker may snap off-grid prices. Do not infer a cancellation from
    // an ambiguous price or when any Pine risk rule could have intervened.
    if (row.status === 'cancelled' && (Object.keys(state.risk_rules ?? {}).length || !onTick(open, tick))) return;
    const price = order.fill_price ?? open + (config.slippage ?? 0) * (tick ?? 0.01) * order.direction;
    const quantity = order.qty;
    const value = price * quantity * (context.pine.syminfo?.pointvalue ?? 1);
    if (!(value > 0 && Number.isFinite(value))) return;
    const required = value * margin / 100;
    if (row.status === 'cancelled') {
      if (!(margin > 0 && required > available)) return;
      row.reason = 'insufficient_margin';
      row.reasonEvidence = 'reconstructed';
      orderAudit.marginCancellations++;
    }
    row.checkPrice = price;
    row.requiredMargin = required;
    const rate = config.commission_value ?? 0;
    row.commission = config.commission_type === 'cash_per_contract' ? quantity * rate
      : config.commission_type === 'cash_per_order' ? rate : value * rate / 100;
    if (!long) return;
    row.costWithFee = value + row.commission;
    if (row.status !== 'filled') return;
    const balance = available - row.costWithFee;
    row.cashAfterFill = Math.abs(balance) < 1e-8 ? 0 : balance;
    if (row.cashAfterFill < 0) {
      row.borrowed = -balance;
      orderAudit.negativeCashFills++;
    }
  }

  function afterBar(context: Context, index: number) {
    const state = context.strategy!;
    const time = candles[index].time;
    if (pending.size) {
      const remaining = new Set(state.pending_orders);
      for (const [order, entry] of pending) {
        const { row } = entry;
        if (order.status === 'pending' && remaining.has(order)) {
          if (remaining.size !== 1 || state.position_size !== 0) entry.isolated = false;
          continue;
        }
        row.processedTime = time;
        row.status = order.status === 'filled' ? 'filled' : 'cancelled';
        if (row.status === 'filled') {
          row.fillPrice = order.fill_price;
          row.filledQty = order.qty;
        }
        checkFunding(context, entry, index);
        pending.delete(order);
      }
    }
    // Sample the broker's own running maximum, never replace it with an OHLC
    // approximation. A new peak and worst decline on one bar have unknown order.
    peak ??= state.initial_capital;
    const percent = state.max_drawdown_percent_value;
    if (percent > maxPercent) {
      maxPercent = percent;
      intrabarDrawdown = peak === state.equity_peak ? {
        percent, peakTime, peakEquity: peak, peakIsInitial: peak === state.initial_capital,
        troughTime: time, troughEquity: peak * (1 - percent / 100),
      } : undefined;
    }
    if (state.equity_peak > peak) {
      peakTime = time;
      peak = state.equity_peak;
    }
    if (intrabarDrawdown && intrabarDrawdown.recoveredAtClose === undefined && state.equity >= intrabarDrawdown.peakEquity) {
      intrabarDrawdown.recoveredAtClose = time;
    }
  }

  function result(warnings: string[]) {
    if (orderAudit.marginCancellations) warnings.push('有市价开仓委托因保证金不足取消，请查看委托记录。');
    if (orderAudit.negativeCashFills) warnings.push('模拟买入后现金为负，未计融资利息。请核对成交及强平记录。');
    if (orderAudit.omitted) warnings.push('委托明细已截断，资金诊断仅覆盖保留的记录。');
    return { orders, orderAudit, intrabarDrawdown, warnings };
  }
  return { record, afterBar, result };
}
