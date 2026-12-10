import type { Locale } from './i18n';
import type { ClosedStrategyTrade, StrategyResult, StrategyTrade } from './pine';
import type { BacktestTradeTarget } from './backtest-trade-focus';

type TradeFilter = 'all' | 'closed' | 'open';
type Result = Pick<StrategyResult, 'closedTrades' | 'openTrades' | 'currency'>;

interface BacktestTradeData { result: Result; interval: number; identity?: string }

interface TradeTableOptions {
  navigate: (target: BacktestTradeTarget) => boolean | void;
  canNavigate?: (target: BacktestTradeTarget) => boolean;
  clear?: () => void;
  pageSize?: number;
}

interface TradeRow { trade: StrategyTrade; close?: ClosedStrategyTrade; number: number; cumulative?: number }

const text = {
  'zh-CN': {
    filter: '状态', all: '全部', closed: '已平仓', open: '持仓中', order: '排列', newest: '最新在前', oldest: '最早在前',
    trade: '交易', entry: '入场', exit: '出场', size: '数量', fees: '手续费', profit: '已实现盈亏', cumulative: '累计已实现盈亏',
    long: '做多', short: '做空', flat: '零仓位', range: '查看交易区间', signal: '订单',
    empty: '样本内没有模拟成交。', noFilterMatch: '当前状态筛选下没有记录。',
    previous: '上一页', next: '下一页', summary: '模拟成交明细', clear: '清除交易定位',
    count: (closed: string, open: string) => `${closed} 笔平仓 · ${open} 笔持仓 · UTC`,
    jump: (n: string, action: string, stamp?: string) => `第 ${n} 笔交易 · ${action}${stamp ? ` · ${stamp} UTC` : ''}`,
  },
  en: {
    filter: 'Status', all: 'All trades', closed: 'Closed', open: 'Open', order: 'Order', newest: 'Newest first', oldest: 'Oldest first',
    trade: 'Trade', entry: 'Entry', exit: 'Exit', size: 'Size', fees: 'Commission', profit: 'Realized P&L', cumulative: 'Cumulative realized P&L',
    long: 'Long', short: 'Short', flat: 'Flat', range: 'View trade range', signal: 'Order',
    empty: 'There are no simulated trades in this sample.', noFilterMatch: 'No trades match the selected status.',
    previous: 'Previous', next: 'Next', summary: 'Simulated trade details', clear: 'Clear trade focus',
    count: (closed: string, open: string) => `${closed} closed · ${open} open · UTC`,
    jump: (n: string, action: string, stamp?: string) => `Trade ${n} · ${action}${stamp ? ` · ${stamp} UTC` : ''}`,
  },
  ja: {
    filter: '状態', all: 'すべての取引', closed: '決済済み', open: '保有中', order: '並び順', newest: '新しい順', oldest: '古い順',
    trade: '取引', entry: 'エントリー', exit: '決済', size: '数量', fees: '手数料', profit: '実現損益', cumulative: '累積実現損益',
    long: 'ロング', short: 'ショート', flat: 'ポジションなし', range: '取引区間を表示', signal: '注文',
    empty: 'サンプル期間にシミュレーション約定がありません。', noFilterMatch: '指定した状態の取引がありません。',
    previous: '前のページ', next: '次のページ', summary: 'シミュレーション約定明細', clear: '取引の選択を解除',
    count: (closed: string, open: string) => `決済済み ${closed} 件 · 保有中 ${open} 件 · UTC`,
    jump: (n: string, action: string, stamp?: string) => `取引 ${n} · ${action}${stamp ? ` · ${stamp} UTC` : ''}`,
  },
};

function tradeCopy(locale: Locale) {
  return text[locale === 'en' || locale === 'ja' ? locale : 'zh-CN'];
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function button(className: string) {
  const node = element('button', className);
  node.type = 'button';
  return node;
}

function selectField() {
  const label = element('label');
  const caption = element('span');
  const field = element('select');
  label.append(caption, field);
  return { label, caption, field };
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validTime(time: number) {
  return isNumber(time) && Math.abs(time) <= 8.64e12;
}

function timestamp(time: number, interval: number) {
  return validTime(time)
    ? new Date(time * 1000).toISOString().slice(0, interval >= 86_400 ? 10 : interval < 60 ? 19 : 16).replace('T', ' ')
    : '—';
}

function orderedTime(time: number) {
  return validTime(time) ? time : Number.POSITIVE_INFINITY;
}

function eventTime({ trade, close }: TradeRow) {
  return orderedTime(close?.exitTime ?? trade.entryTime);
}

function anchor(time: number, price: number) {
  return validTime(time) && isNumber(price) ? { time, price } : undefined;
}

function targetFor(row: TradeRow, kind: BacktestTradeTarget['kind']): BacktestTradeTarget | undefined {
  const entry = anchor(row.trade.entryTime, row.trade.entryPrice);
  const exit = row.close && anchor(row.close.exitTime, row.close.exitPrice);
  if (!entry) return undefined;
  const from = kind === 'exit' ? exit?.time : entry.time;
  const through = kind === 'range' ? exit?.time : from;
  if (from === undefined || through === undefined || from > through) return undefined;
  return { kind, tradeNumber: row.number, tradeId: row.trade.id, from, through, entry, exit };
}

function prepareRows(result: Result) {
  const closed: TradeRow[] = result.closedTrades.map((trade) => ({ trade, close: trade, number: 0 }));
  const open: TradeRow[] = result.openTrades.map((trade) => ({ trade, number: 0 }));
  const rows = [...closed, ...open].sort((a, b) => orderedTime(a.trade.entryTime) - orderedTime(b.trade.entryTime));
  rows.forEach((row, index) => { row.number = index + 1; });
  closed.sort((a, b) => eventTime(a) - eventTime(b));
  let realized: number | undefined = 0;
  for (const row of closed) {
    const profit = row.close?.profit;
    const next: number | undefined = realized !== undefined && isNumber(profit) ? realized + profit : undefined;
    realized = isNumber(next) ? next : undefined;
    row.cumulative = realized;
  }
  return rows.sort((a, b) => eventTime(a) - eventTime(b) || a.number - b.number);
}

const columns = ['trade', 'entry', 'exit', 'size', 'fees', 'profit', 'cumulative'] as const;

export function createBacktestTradeTable(host: HTMLElement, options: TradeTableOptions) {
  const root = element('div', 'backtest-trade-table');
  root.dataset.i18nIgnore = '';
  const controls = element('div', 'backtest-trade-controls');
  const totals = element('p', 'backtest-trade-totals');
  const filter = selectField();
  filter.field.dataset.tradeFilter = '';
  const statuses: TradeFilter[] = ['all', 'closed', 'open'];
  filter.field.append(...statuses.map((status) => new Option('', status)));
  const sort = selectField();
  sort.field.dataset.tradeSort = '';
  sort.field.append(new Option('', 'newest'), new Option('', 'oldest'));
  const clear = button('backtest-trade-page-button');
  clear.dataset.tradeClear = '';
  clear.hidden = true;
  controls.append(totals, filter.label, sort.label, clear);

  const empty = element('p', 'backtest-trade-empty');
  empty.setAttribute('role', 'status');
  const wrap = element('div', 'backtest-trade-scroll');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  const table = element('table');
  const headerRow = table.createTHead().insertRow();
  const heads = columns.map(() => {
    const th = element('th');
    th.scope = 'col';
    headerRow.append(th);
    return th;
  });
  const body = table.createTBody();
  wrap.append(table);

  const pager = element('div', 'backtest-trade-pager');
  const previous = button('backtest-trade-page-button');
  previous.dataset.tradePage = 'previous';
  const next = button('backtest-trade-page-button');
  next.dataset.tradePage = 'next';
  const pagination = element('span', 'backtest-trade-page-status');
  pagination.setAttribute('aria-live', 'polite');
  pager.append(previous, pagination, next);
  root.append(controls, empty, wrap, pager);
  host.append(root);

  const pageSize = isNumber(options.pageSize) ? Math.max(1, Math.floor(options.pageSize)) : 15;
  let data: BacktestTradeData | undefined;
  let locale: Locale = 'zh-CN';
  let page = 0;
  let rows: TradeRow[] = [];
  let active: BacktestTradeTarget | undefined;

  function paintSelection() {
    clear.hidden = !active;
    let action: HTMLButtonElement | undefined;
    for (const row of body.rows) {
      const selected = row.dataset.tradeNumber === String(active?.tradeNumber);
      if (selected) row.dataset.tradeSelected = '';
      else delete row.dataset.tradeSelected;
      for (const link of row.querySelectorAll<HTMLButtonElement>('[data-trade-action]')) {
        const pressed = selected && link.dataset.tradeAction === active?.kind;
        link.setAttribute('aria-pressed', String(pressed));
        if (pressed) action = link;
      }
    }
    return action;
  }

  function clearSelection() {
    if (!active) return;
    const restore = document.activeElement === clear ? paintSelection() : undefined;
    const clearFocused = document.activeElement === clear;
    active = undefined;
    paintSelection();
    if (clearFocused) (restore ?? (wrap.hidden ? filter.field : wrap)).focus({ preventScroll: true });
    options.clear?.();
  }

  function action(row: TradeRow, kind: BacktestTradeTarget['kind'], label: string, description: string) {
    const target = targetFor(row, kind);
    if (!target || options.canNavigate?.(target) === false) return undefined;
    const link = button('backtest-trade-jump');
    link.dataset.tradeAction = kind;
    link.textContent = label;
    link.setAttribute('aria-label', description);
    link.title = description;
    link.addEventListener('click', () => {
      if (options.navigate(target) === false) return;
      active = target;
      paintSelection();
    });
    return link;
  }

  function render() {
    root.hidden = !data;
    if (!data) return;
    const { result, interval } = data;
    const copy = tradeCopy(locale);
    const counts = new Intl.NumberFormat(locale);
    const prices = new Intl.NumberFormat(locale, { maximumSignificantDigits: 10 });
    const amounts = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const selection = filter.field.value as TradeFilter;
    const selected = rows.filter(({ close }) => selection === 'all' || Boolean(close) === (selection === 'closed'));
    const count = selected.length;
    page = Math.min(page, Math.max(0, Math.ceil(count / pageSize) - 1));
    const start = page * pageSize;
    const end = Math.min(start + pageSize, count);
    const formatted = (formatter: Intl.NumberFormat, value?: number) => isNumber(value) ? formatter.format(value) : '—';

    controls.hidden = !rows.length;
    empty.hidden = count > 0;
    empty.textContent = rows.length ? copy.noFilterMatch : copy.empty;
    wrap.hidden = !count;
    wrap.setAttribute('aria-label', copy.summary);
    totals.textContent = copy.count(counts.format(result.closedTrades.length), counts.format(result.openTrades.length));
    pager.hidden = count <= pageSize;
    previous.disabled = page === 0;
    next.disabled = end >= count;
    const status = count ? `${counts.format(start + 1)}–${counts.format(end)} / ${counts.format(count)}` : '';
    if (pagination.textContent !== status) pagination.textContent = status;
    for (const [index, key] of columns.entries()) {
      const unit = result.currency && (key === 'fees' || key === 'profit' || key === 'cumulative') ? ` (${result.currency})` : '';
      heads[index].textContent = copy[key] + unit;
    }

    const focused = document.activeElement instanceof HTMLButtonElement && body.contains(document.activeElement)
      ? document.activeElement : undefined;
    const focusIndex = focused?.closest('tr')?.dataset.tradeNumber;
    const focusAction = focused?.dataset.tradeAction;
    const recentFirst = sort.field.value === 'newest';
    const visible = recentFirst ? selected.slice(count - end, count - start).reverse() : selected.slice(start, end);
    const tableRows = visible.map((row) => {
      const { trade, close, number, cumulative } = row;
      const tr = element('tr');
      tr.dataset.tradeNumber = String(number);
      const header = element('th');
      header.scope = 'row';
      const formattedNumber = counts.format(number);
      const identity = element('strong', 'backtest-trade-identity');
      const direction = isNumber(trade.size) ? copy[trade.size > 0 ? 'long' : trade.size < 0 ? 'short' : 'flat'] : '—';
      identity.textContent = `#${formattedNumber} ${direction}`;
      const state = element('span', 'backtest-trade-state');
      state.textContent = close ? copy.closed : copy.open;
      header.append(identity, state);
      if (close) {
        const range = action(row, 'range', copy.range, copy.jump(formattedNumber, copy.range));
        if (range) header.append(range);
      }
      tr.append(header);

      function fill(kind: 'entry' | 'exit', time: number, price: number, id: string) {
        const td = tr.insertCell();
        const stamp = timestamp(time, interval);
        td.append(action(row, kind, stamp, copy.jump(formattedNumber, copy[kind], stamp)) ?? document.createTextNode(stamp));
        const detail = element('strong', 'backtest-trade-fill-price');
        detail.textContent = formatted(prices, price);
        td.append(detail);
        if (typeof id === 'string' && id) {
          const signal = element('span', 'backtest-trade-signal');
          signal.textContent = `${copy.signal} · ${id}`;
          td.append(signal);
        }
      }

      fill('entry', trade.entryTime, trade.entryPrice, trade.entryId);
      if (close) fill('exit', close.exitTime, close.exitPrice, close.exitId);
      else tr.insertCell().textContent = '—';
      tr.insertCell().textContent = formatted(prices, isNumber(trade.size) ? Math.abs(trade.size) : undefined);
      tr.insertCell().textContent = formatted(prices, trade.commission);
      for (const value of [close?.profit, cumulative]) {
        const pnl = tr.insertCell();
        pnl.textContent = formatted(amounts, value);
        if (isNumber(value) && value !== 0) pnl.dataset.pnl = value > 0 ? 'positive' : 'negative';
      }
      return tr;
    });
    body.replaceChildren(...tableRows);
    paintSelection();
    if (focusIndex && focusAction) {
      const restored = body.querySelector<HTMLButtonElement>(`[data-trade-number="${focusIndex}"] [data-trade-action="${focusAction}"]`);
      (restored ?? (wrap.hidden ? filter.field : wrap)).focus({ preventScroll: true });
    }
  }

  function setLocale(nextLocale: Locale) {
    locale = nextLocale;
    const copy = tradeCopy(locale);
    filter.caption.textContent = copy.filter;
    statuses.forEach((key, index) => { filter.field.options[index].textContent = copy[key]; });
    sort.caption.textContent = copy.order;
    sort.field.options[0].textContent = copy.newest;
    sort.field.options[1].textContent = copy.oldest;
    previous.textContent = copy.previous;
    next.textContent = copy.next;
    clear.textContent = copy.clear;
    render();
  }

  function set(nextData?: BacktestTradeData) {
    const sameReport = data && nextData && (data.identity !== undefined || nextData.identity !== undefined
      ? data.identity === nextData.identity : data.result === nextData.result);
    if (!sameReport) {
      clearSelection();
      page = 0;
      filter.field.value = 'all';
      sort.field.value = 'newest';
      wrap.scrollLeft = 0;
    }
    if (data?.result !== nextData?.result) rows = nextData ? prepareRows(nextData.result) : [];
    data = nextData;
    if (active) {
      const selected = active;
      const matching = rows.flatMap((row) => {
        if (row.trade.id !== selected.tradeId) return [];
        const target = targetFor(row, selected.kind);
        if (!target || target.entry.time !== selected.entry.time || target.entry.price !== selected.entry.price) return [];
        const matchingExit = target.exit?.time === selected.exit?.time && target.exit?.price === selected.exit?.price;
        return selected.kind === 'entry' || matchingExit ? [target] : [];
      });
      const current = matching.find(({ tradeNumber }) => tradeNumber === selected.tradeNumber) ?? matching[0];
      if (current && options.canNavigate?.(current) !== false) active = current;
      else clearSelection();
    }
    render();
  }

  function repage(change: number) {
    page += change;
    render();
    if (document.activeElement === previous && previous.disabled) next.focus();
    else if (document.activeElement === next && next.disabled) previous.focus();
  }

  previous.addEventListener('click', () => repage(-1));
  next.addEventListener('click', () => repage(1));
  clear.addEventListener('click', clearSelection);
  for (const field of [filter.field, sort.field]) field.addEventListener('change', () => {
    page = 0;
    render();
  });
  setLocale(locale);
  return { set, setLocale, clearSelection };
}
