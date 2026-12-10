import type { Candle } from './data';
import { getLocale, onLocaleChange, t } from './i18n';
import {
  createReplayPaperAccount, defaultPaperCapital, defaultPaperCommission, maxPaperCapital, maxPaperCommission,
  maxPaperQuantity, validPaperQuantity, validPaperSettings, type PaperSide,
} from './replay-paper';

interface PaperFrame {
  bar: Candle;
  hasNext: boolean;
  locked: boolean;
  timeLabel: (time: number) => string;
}

export function createReplayPaperView(onActivity: () => void) {
  const panel = document.createElement('details');
  panel.className = 'replay-paper';
  panel.hidden = true;
  panel.innerHTML = `
    <summary>回放模拟交易</summary>
    <div class="replay-paper-body">
      <p class="replay-paper-hint">市价单在下一根回放 K 线开盘模拟成交，仅本次回放有效。</p>
      <div class="replay-paper-order">
        <label>初始资金<input data-paper="capital" type="number" min="0.000001" max="${maxPaperCapital}" step="any" value="${defaultPaperCapital}"></label>
        <label>手续费 (%)<input data-paper="commission" type="number" min="0" max="${maxPaperCommission}" step="any" value="${defaultPaperCommission}"></label>
        <label>数量<input data-paper="quantity" type="number" min="1" max="${maxPaperQuantity}" step="1" value="1"></label>
        <button class="button" type="button" data-paper="buy">模拟买入</button>
        <button class="button" type="button" data-paper="sell">模拟卖出</button>
        <button class="button subtle" type="button" data-paper="cancel" hidden>撤销待成交单</button>
        <button class="button subtle" type="button" data-paper="reset" hidden>清空模拟账户</button>
      </div>
      <div class="replay-paper-summary" aria-live="polite"></div>
      <p class="replay-paper-status" role="status" hidden></p>
      <div class="replay-paper-ledger" hidden tabindex="0" aria-label="模拟委托记录">
        <table>
          <thead><tr><th>时间</th><th>方向</th><th>数量</th><th>成交价</th><th>手续费</th><th>状态</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </div>`;
  const field = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-paper="${name}"]`)!;
  const capital = field<HTMLInputElement>('capital');
  const commission = field<HTMLInputElement>('commission');
  const quantity = field<HTMLInputElement>('quantity');
  const buy = field<HTMLButtonElement>('buy');
  const sell = field<HTMLButtonElement>('sell');
  const cancel = field<HTMLButtonElement>('cancel');
  const reset = field<HTMLButtonElement>('reset');
  const summary = panel.querySelector<HTMLDivElement>('.replay-paper-summary')!;
  const status = panel.querySelector<HTMLParagraphElement>('.replay-paper-status')!;
  const ledger = panel.querySelector<HTMLDivElement>('.replay-paper-ledger')!;
  const rows = ledger.querySelector<HTMLTableSectionElement>('tbody')!;
  let frame: PaperFrame | undefined;
  let account: ReturnType<typeof createReplayPaperAccount> | undefined;

  const canAct = () => Boolean(frame && !frame.locked);
  const canOrder = () => canAct() && Boolean(frame?.hasNext) && validPaperQuantity(quantity.valueAsNumber)
    && validPaperSettings(capital.valueAsNumber, commission.valueAsNumber);
  const hasActivity = () => account?.hasActivity() ?? false;
  const sideName = (side: PaperSide) => t(side === 'buy' ? '买入' : '卖出');

  function submit(side: PaperSide) {
    if (!frame || !canOrder()) return;
    account ??= createReplayPaperAccount(capital.valueAsNumber, commission.valueAsNumber);
    if (account.submit({ side, quantity: quantity.valueAsNumber, submittedAt: frame.bar.time })) onActivity();
  }

  buy.addEventListener('click', () => submit('buy'));
  sell.addEventListener('click', () => submit('sell'));
  cancel.addEventListener('click', () => {
    if (!frame || !canAct()) return;
    account?.cancel(frame.bar.time);
    onActivity();
  });
  reset.addEventListener('click', () => {
    if (!canAct()) return;
    account = undefined;
    onActivity();
  });
  for (const input of [capital, commission, quantity]) input.addEventListener('input', render);
  onLocaleChange(() => render());

  function render() {
    panel.hidden = !frame;
    if (!frame) return;
    const format = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 6 });
    const money = (value: number) => Number.isFinite(value) ? format.format(value) : '—';
    const state = account?.snapshot(frame.bar.close) ?? {
      cash: capital.valueAsNumber, shares: 0, equity: capital.valueAsNumber, pending: undefined, events: [],
    };
    capital.disabled = commission.disabled = !canAct() || hasActivity();
    quantity.disabled = !canAct() || Boolean(state.pending) || !frame.hasNext;
    buy.disabled = !canOrder() || Boolean(state.pending);
    sell.disabled = buy.disabled || quantity.valueAsNumber > state.shares;
    cancel.hidden = !state.pending;
    cancel.disabled = !canAct();
    reset.hidden = !hasActivity();
    reset.disabled = !canAct();
    summary.textContent = t('现金 {cash} · 持仓 {shares} · 净值 {equity}', {
      cash: money(state.cash), shares: format.format(state.shares), equity: money(state.equity),
    });
    status.textContent = state.pending ? t('待成交 · {side} {quantity}', {
      side: sideName(state.pending.side), quantity: format.format(state.pending.quantity),
    }) : !frame.hasNext ? t('样本末尾没有下一根 K 线可成交。')
      : hasActivity() ? t('清空模拟账户后可以回退或重选起点。') : '';
    status.hidden = !status.textContent;
    ledger.hidden = state.events.length === 0;
    const timeLabel = frame.timeLabel;
    const items = state.events.slice(-20).reverse().map((event) => {
      const row = document.createElement('tr');
      const outcome = event.status === 'filled' ? t('已成交') : event.status === 'canceled' ? t('已撤销')
        : t(event.reason === 'cash' ? '资金不足' : '开盘价无效');
      const values = [
        timeLabel(event.time), sideName(event.side), format.format(event.quantity),
        event.status === 'filled' ? money(event.price) : '—', event.status === 'filled' ? money(event.fee) : '—', outcome,
      ];
      for (const value of values) row.insertCell().textContent = value;
      return row;
    });
    rows.replaceChildren(...items);
  }

  return {
    panel, hasActivity,
    update(next?: PaperFrame) { frame = next; render(); },
    advance(bar: Candle) { account?.advance(bar); },
    clear() {
      account = undefined;
      panel.open = false;
      capital.value = String(defaultPaperCapital);
      commission.value = String(defaultPaperCommission);
      quantity.value = '1';
    },
  };
}
