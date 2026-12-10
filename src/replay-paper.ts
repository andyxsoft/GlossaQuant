import type { Candle } from './data';

export type PaperSide = 'buy' | 'sell';
export interface PaperOrder {
  side: PaperSide;
  quantity: number;
  submittedAt: number;
}

export type PaperEvent = PaperOrder & ({ status: 'filled'; time: number; price: number; fee: number }
  | { status: 'rejected'; time: number; reason: 'cash' | 'price' } | { status: 'canceled'; time: number });

export const defaultPaperCapital = 10_000;
export const defaultPaperCommission = 0;
export const maxPaperCapital = 1_000_000_000_000;
export const maxPaperCommission = 10;
export const maxPaperQuantity = 1_000_000;

export function validPaperSettings(capital: number, commission: number) {
  return Number.isFinite(capital) && capital > 0 && capital <= maxPaperCapital
    && Number.isFinite(commission) && commission >= 0 && commission <= maxPaperCommission;
}

export function validPaperQuantity(quantity: number) {
  return Number.isSafeInteger(quantity) && quantity > 0 && quantity <= maxPaperQuantity;
}

export function createReplayPaperAccount(capital: number, commission: number) {
  if (!validPaperSettings(capital, commission)) throw new Error('无效的模拟账户设置');
  let cash = capital;
  let shares = 0;
  let pending: PaperOrder | undefined;
  const events: PaperEvent[] = [];

  function submit(order: PaperOrder) {
    if (pending || !validPaperQuantity(order.quantity) || !Number.isSafeInteger(order.submittedAt)
      || (order.side === 'sell' && order.quantity > shares)) return false;
    pending = { ...order };
    return true;
  }

  function advance(bar: Pick<Candle, 'open' | 'time'>) {
    if (!pending || bar.time <= pending.submittedAt) return;
    const order = pending;
    pending = undefined;
    const notional = bar.open * order.quantity;
    const fee = notional * (commission / 100);
    if (!Number.isFinite(notional + fee) || bar.open <= 0) {
      events.push({ ...order, status: 'rejected', time: bar.time, reason: 'price' });
    } else if (order.side === 'buy' && notional + fee > cash) {
      events.push({ ...order, status: 'rejected', time: bar.time, reason: 'cash' });
    } else {
      const direction = order.side === 'buy' ? 1 : -1;
      shares += order.quantity * direction;
      cash -= notional * direction + fee;
      events.push({ ...order, status: 'filled', time: bar.time, price: bar.open, fee });
    }
  }

  function cancel(time: number) {
    if (!pending) return;
    events.push({ ...pending, status: 'canceled', time });
    pending = undefined;
  }

  return {
    submit, advance, cancel,
    hasActivity: () => Boolean(pending || events.length),
    snapshot(close: number) {
      return { cash, shares, equity: cash + shares * close, pending, events: events.slice() };
    },
  };
}
