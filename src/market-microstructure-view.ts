import './market-microstructure-view.css';
import { chartTimeLabel, chartTimeValue, marketClock, type ChartClock } from './exchange-time';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import type { MicrostructureViewState } from './market-microstructure';

const messages = {
  title: ['盘口与逐笔成交', 'Order book & trades'],
  view: ['盘口与逐笔视图', 'Order book and trades view'],
  book: ['盘口', 'Book'],
  trades: ['逐笔', 'Trades'],
  refresh: ['刷新', 'Refresh'],
  snapshot: ['长桥快照', 'Longbridge snapshot'],
  received: ['收到', 'Received'],
  waiting: ['等待长桥行情快照。', 'Waiting for a Longbridge snapshot.'],
  loading: ['正在读取长桥快照…', 'Loading Longbridge snapshot…'],
  refreshing: ['正在刷新，暂显示上次快照。', 'Refreshing. Showing the previous snapshot.'],
  noBook: ['当前快照没有可显示的盘口档位。', 'This snapshot contains no order book levels.'],
  noTrades: ['当前快照没有可显示的逐笔成交。', 'This snapshot contains no recent trades.'],
  unavailableBook: ['当前无法读取长桥盘口数据。', 'Longbridge order book data is currently unavailable.'],
  unavailableTrades: ['当前无法读取长桥逐笔成交数据。', 'Longbridge recent trade data is currently unavailable.'],
  unavailableStale: ['当前数据不可用，显示上次快照。', 'Current data is unavailable. Showing the previous snapshot.'],
  error: ['获取行情失败，可点击刷新重试。', 'Could not load market data. Refresh to retry.'],
  stale: ['刷新失败，显示上次快照。', 'Refresh failed. Showing the previous snapshot.'],
  depthCaption: ['买卖盘口档位', 'Bid and ask levels'],
  tradeCaption: ['最近逐笔成交', 'Recent trades'],
  level: ['档', 'Lvl'],
  bidPrice: ['买价', 'Bid'],
  bidSize: ['买量', 'Bid size'],
  askPrice: ['卖价', 'Ask'],
  askSize: ['卖量', 'Ask size'],
  spread: ['买卖价差', 'Bid–ask spread'],
  missing: ['暂无数据', 'Data unavailable'],
  orders: ['委托笔数', 'Order count'],
  time: ['时间', 'Time'],
  price: ['价格', 'Price'],
  volume: ['数量', 'Size'],
  direction: ['跳动', 'Tick'],
  up: ['上跳', 'Uptick'],
  down: ['下跳', 'Downtick'],
  neutral: ['中性', 'Neutral tick'],
  regular: ['常规时段', 'Regular session'],
  pre: ['盘前', 'Pre-market'],
  post: ['盘后', 'After hours'],
  overnight: ['夜盘', 'Overnight'],
  tradeType: ['成交类型', 'Trade type'],
} as const;

type Message = keyof typeof messages;
type View = 'book' | 'trades';
type Book = NonNullable<MicrostructureViewState['depth']['data']>;
type Trade = NonNullable<MicrostructureViewState['trades']['data']>[number];
type Level = Book['bids'][number];
const label = (key: Message) => translateLabel(messages[key]);

interface ViewOptions {
  onVisibilityChange(open: boolean): void;
  onRefresh(): void;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function formats() {
  const locale = getLocale();
  return {
    price: new Intl.NumberFormat(locale, { maximumSignificantDigits: 10 }),
    size: new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 }),
    whole: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
  };
}

function tableWithHead(caption: Message, headings: string[], className: string) {
  const table = element('table', `market-microstructure-table ${className}`);
  table.append(element('caption', 'sr-only', label(caption)));
  const head = table.createTHead().insertRow();
  for (const text of headings) {
    const col = element('th', '', text);
    col.scope = 'col';
    head.append(col);
  }
  return table;
}

function numberCell(row: HTMLTableRowElement, value: number | null | undefined, format: Intl.NumberFormat) {
  const cell = row.insertCell();
  cell.className = 'market-microstructure-number';
  if (value != null && Number.isFinite(value)) cell.textContent = format.format(value);
  else {
    cell.textContent = '—';
    cell.setAttribute('aria-label', label('missing'));
  }
  return cell;
}

function drawBook(book: Book) {
  const format = formats();
  const byPosition = new Map<number, { bid?: Level; ask?: Level }>();
  for (const [side, levels] of [['bid', book.bids], ['ask', book.asks]] as const) {
    for (const level of levels) {
      const row = byPosition.get(level.position) ?? {};
      row[side] = level;
      byPosition.set(level.position, row);
    }
  }
  const table = tableWithHead('depthCaption', [
    label('level'), label('bidPrice'), label('bidSize'), label('askPrice'), label('askSize'),
  ], 'market-microstructure-book');
  const body = table.createTBody();
  const positions = [...byPosition].sort(([first], [second]) => first - second).slice(0, 10);
  const maxVolume = Math.max(1, ...positions.flatMap(([, row]) => [row.bid?.volume ?? 0, row.ask?.volume ?? 0]));
  for (const [position, pair] of positions) {
    const row = body.insertRow();
    const rank = element('th', '', format.whole.format(position));
    rank.scope = 'row';
    row.append(rank);
    for (const side of ['bid', 'ask'] as const) {
      const level = pair[side];
      const price = numberCell(row, level?.price, format.price);
      const size = numberCell(row, level?.volume, format.size);
      if (!level) continue;
      price.dataset.side = size.dataset.side = side;
      if (level.volume != null && Number.isFinite(level.volume)) {
        const quantities = [format.whole.format(level.volume),
          level.orderCount != null ? `${label('orders')} ${format.whole.format(level.orderCount)}` : ''].filter(Boolean).join(' · ');
        size.title = quantities;
        size.setAttribute('aria-label', quantities);
        size.style.setProperty('--market-depth-fill', `${Math.min(100, Math.max(0, level.volume / maxVolume * 100))}%`);
        size.classList.add('market-microstructure-depth-size');
      }
    }
  }
  const { bid: best, ask: offer } = byPosition.get(1) ?? {};
  const spread = best && offer ? offer.price - best.price : undefined;
  if (spread === undefined || !Number.isFinite(spread) || spread < 0) return [table];
  const normalized = Number(spread.toFixed(10));
  const summary = element('p', 'market-microstructure-spread', `${label('spread')} `);
  summary.append(element('strong', '', format.price.format(normalized || spread)));
  return [summary, table];
}

function drawTrades(trades: readonly Trade[], clock: ChartClock) {
  const format = formats();
  const table = tableWithHead('tradeCaption', [
    `${label('time')} · ${clock.short}`, label('price'), label('volume'), label('direction'),
  ], 'market-microstructure-trades');
  const body = table.createTBody();
  let previousDate = '';
  for (const trade of [...trades].sort((first, second) => second.timestamp - first.timestamp).slice(0, 25)) {
    const row = body.insertRow();
    const time = row.insertCell();
    time.className = 'market-microstructure-time';
    const date = new Date(trade.timestamp * 1000);
    if (Number.isFinite(date.getTime())) {
      const local = chartTimeValue(trade.timestamp, clock);
      const localDate = local.slice(0, 10);
      if (localDate !== previousDate) {
        const dateLabel = element('small', 'market-microstructure-trade-meta', localDate);
        dateLabel.setAttribute('aria-hidden', 'true');
        time.append(dateLabel);
        previousDate = localDate;
      }
      const stamp = element('time', '', local.slice(11, 19));
      stamp.dateTime = date.toISOString();
      stamp.title = [chartTimeLabel(trade.timestamp, clock, true), label(trade.tradeSession),
        trade.tradeType ? `${label('tradeType')} ${trade.tradeType}` : ''].filter(Boolean).join(' · ');
      stamp.setAttribute('aria-label', stamp.title);
      time.append(stamp);
      if (trade.tradeSession !== 'regular') {
        const session = element('small', 'market-microstructure-trade-meta', label(trade.tradeSession));
        session.setAttribute('aria-hidden', 'true');
        time.append(session);
      }
    } else time.textContent = '—';
    numberCell(row, trade.price, format.price);
    const quantity = numberCell(row, trade.volume, format.size);
    if (trade.volume != null && Number.isFinite(trade.volume)) {
      quantity.title = format.whole.format(trade.volume);
      quantity.setAttribute('aria-label', quantity.title);
    }
    const tick = row.insertCell();
    tick.dataset.tick = trade.direction;
    tick.title = label(trade.direction);
    tick.setAttribute('aria-label', tick.title);
    tick.textContent = trade.direction === 'up' ? '↑' : trade.direction === 'down' ? '↓' : '·';
  }
  return table;
}

export function createMarketMicrostructureView({ onVisibilityChange, onRefresh }: ViewOptions) {
  const details = element('details', 'market-microstructure');
  details.dataset.i18nIgnore = '';
  details.hidden = true;
  const summary = element('summary', 'market-microstructure-title');
  const content = element('div', 'market-microstructure-content');
  const controls = element('div', 'market-microstructure-controls');
  const selector = element('fieldset', 'market-microstructure-selector');
  const legend = element('legend', 'sr-only');
  selector.append(legend);
  const choiceText = new Map<View, HTMLElement>();
  for (const value of ['book', 'trades'] as const) {
    const choice = element('label');
    const radio = element('input', 'sr-only');
    radio.type = 'radio';
    radio.name = 'market-microstructure-view';
    radio.value = value;
    radio.checked = value === 'book';
    radio.onchange = () => {
      if (!radio.checked) return;
      view = value;
      paint();
    };
    const text = element('span');
    choiceText.set(value, text);
    choice.append(radio, text);
    selector.append(choice);
  }
  const refresh = element('button', 'button subtle market-microstructure-refresh');
  refresh.type = 'button';
  const source = element('p', 'market-microstructure-source');
  const status = element('p', 'market-microstructure-status');
  status.setAttribute('role', 'status');
  const output = element('div', 'market-microstructure-output');
  controls.append(selector, refresh);
  content.append(controls, source, status, output);
  details.append(summary, content);

  let data: MicrostructureViewState | undefined;
  let view: View = 'book';
  let lastVisibility = false;

  const isOpen = () => details.open;
  const isBusy = () => Boolean(data?.refreshing || data?.depth.phase === 'loading' || data?.trades.phase === 'loading');
  refresh.addEventListener('click', () => { if (data?.symbol && isOpen() && !isBusy()) onRefresh(); });

  function notifyVisibility() {
    const visible = isOpen();
    if (visible === lastVisibility) return;
    lastVisibility = visible;
    onVisibilityChange(visible);
  }

  function paint() {
    summary.textContent = label('title');
    legend.textContent = label('view');
    for (const [key, text] of choiceText) text.textContent = label(key);
    refresh.textContent = label('refresh');
    refresh.setAttribute('aria-disabled', String(isBusy()));
    if (!data?.symbol || !details.open) return;
    const selected = view === 'book' ? data.depth : data.trades;
    const clock = marketClock(data.symbol);
    const book = view === 'book' ? data.depth.data : undefined;
    const trades = view === 'trades' ? data.trades.data : undefined;
    const rows = (book?.bids.length ?? 0) + (book?.asks.length ?? 0) + (trades?.length ?? 0);
    let message: Message | undefined;
    switch (selected.phase) {
      case 'idle': message = 'waiting'; break;
      case 'loading': message = rows ? 'refreshing' : 'loading'; break;
      case 'error': message = rows ? 'stale' : 'error'; break;
      case 'unavailable': message = rows ? 'unavailableStale' : view === 'book' ? 'unavailableBook' : 'unavailableTrades'; break;
      case 'ready': if (!rows) message = view === 'book' ? 'noBook' : 'noTrades'; break;
    }
    const text = message ? label(message) : '';
    if (status.textContent !== text) status.textContent = text;
    status.hidden = !message;
    status.dataset.phase = selected.phase;
    output.setAttribute('aria-busy', String(selected.phase === 'loading'));
    output.replaceChildren(...(rows && book ? drawBook(book) : rows && trades ? [drawTrades(trades, clock)] : []));

    const received = typeof selected.updatedAt === 'number' ? chartTimeLabel(selected.updatedAt / 1000, clock, true) : '';
    source.replaceChildren(label('snapshot'));
    if (received && selected.updatedAt !== undefined) {
      const time = element('time', '', received);
      time.dateTime = new Date(selected.updatedAt).toISOString();
      source.append(element('span', '', label('received')), time);
    }
  }

  details.addEventListener('toggle', () => {
    paint();
    notifyVisibility();
  });
  onLocaleChange(paint);
  paint();

  return {
    element: details,
    isOpen,
    update(state: MicrostructureViewState) {
      data = state;
      details.hidden = !state.symbol;
      paint();
      notifyVisibility();
    },
  };
}
