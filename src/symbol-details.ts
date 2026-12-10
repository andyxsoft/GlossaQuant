import { workspaceStorage } from './workspace-storage';
import './symbol-details.css';
import { chartTimeLabel, marketClock } from './exchange-time';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import type { MarketQuote } from './market-feed';

const detailsKey = 'local-indicator-workbench.symbol-details-open.v1';
const messages = {
  title: ['标的详情', 'Symbol details'],
  profile: ['资料与估值', 'Profile & valuation'],
  notes: ['笔记', 'Notes'],
  unavailable: ['暂无长桥报价', 'No Longbridge quote available'],
  regular: ['常规时段', 'Regular session'],
  previousClose: ['昨收', 'Previous close'],
  open: ['开盘', 'Open'],
  high: ['最高', 'High'],
  low: ['最低', 'Low'],
  volume: ['成交量', 'Volume'],
  turnover: ['成交额', 'Turnover'],
  range: ['日内价格区间', 'Session price range'],
  source: ['长桥报价', 'Longbridge quotes'],
  pre: ['盘前', 'Pre-market'],
  post: ['盘后', 'After hours'],
  overnight: ['夜盘', 'Overnight'],
} as const;

type Message = keyof typeof messages;
const label = (message: Message) => translateLabel(messages[message]);

const securityStatus: Partial<Record<number, readonly [string, string]>> = {
  1: ['停牌', 'Halted'],
  2: ['已退市', 'Delisted'],
  3: ['熔断', 'Circuit breaker'],
  4: ['待上市', 'Pending listing'],
  5: ['代码迁移', 'Symbol changed'],
  6: ['待开盘', 'Awaiting open'],
  7: ['拆股停牌', 'Halted for stock split'],
  8: ['已到期', 'Expired'],
  9: ['权证待上市', 'Warrant pending listing'],
  10: ['暂停交易', 'Trading suspended'],
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', content = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = content;
  return element;
}

function direction(change?: number | null) {
  return !change ? 'flat' : change > 0 ? 'rise' : 'fall';
}

interface SymbolDetailsActions {
  onProfile?: (symbol: string, opener: HTMLElement) => void;
  onNotes?: (symbol: string, opener: HTMLElement) => void;
}

export function createSymbolDetails(before: HTMLElement, onToggle: () => void,
  { onProfile, onNotes }: SymbolDetailsActions, ...supplemental: (HTMLElement | undefined)[]) {
  const details = node('details', 'symbol-details');
  details.id = 'watchlist-symbol-details';
  details.dataset.i18nIgnore = '';
  details.hidden = true;
  const summary = node('summary');
  const title = node('span');
  const code = node('span', 'symbol-details-code');
  summary.append(title, code);
  const actions = node('div', 'symbol-details-actions');
  const showProfile = makeAction('profile', 'symbol-profile-panel', onProfile);
  const showNotes = makeAction('notes', 'symbol-notes-dialog', onNotes);
  function makeAction(key: 'profile' | 'notes', target: string, activate?: (symbol: string, opener: HTMLElement) => void) {
    if (!activate) return;
    const button = node('button', `button subtle symbol-details-${key}`);
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', target);
    button.onclick = () => { if (selected) activate(selected.symbol, button); };
    actions.append(button);
    return button;
  }
  const scroller = node('div', 'symbol-details-body');
  const body = node('div', 'symbol-details-quotes');
  for (const section of supplemental) if (section) scroller.append(section);
  scroller.append(body);
  details.append(summary);
  if (actions.childElementCount) details.append(actions);
  details.append(scroller);
  before.before(details);
  try { details.open = workspaceStorage.getItem(detailsKey) === 'true'; }
  catch { /* The selected symbol's details can still open for this session. */ }

  let selected: { symbol: string; name: string; quote?: MarketQuote } | undefined;

  function paint() {
    title.textContent = label('title');
    if (showProfile) showProfile.textContent = label('profile');
    if (showNotes) showNotes.textContent = label('notes');
    if (!selected || !details.open) return;
    const { symbol, name, quote } = selected;
    const locale = getLocale();
    const price = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2,
      minimumFractionDigits: 2, signDisplay: 'exceptZero' });
    const changeFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 4, signDisplay: 'exceptZero' });
    const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 });
    const fullNumber = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
    const format = (value: number | null | undefined, formatter = price) =>
      value != null && Number.isFinite(value) ? formatter.format(value) : '—';
    const formatPercent = (value: number | null | undefined) =>
      format(value == null ? value : value / 100, percent);
    const time = (timestamp: number) => chartTimeLabel(timestamp, marketClock(symbol), true);

    body.replaceChildren();
    if (name !== symbol) {
      const nameLabel = node('strong', 'symbol-details-name', name);
      nameLabel.title = name;
      body.append(nameLabel);
    }
    if (!quote) {
      body.append(node('p', 'symbol-details-meta', label('unavailable')));
      return;
    }

    const priceRow = node('div', 'symbol-details-price');
    const change = node('small');
    change.dataset.direction = direction(quote.change);
    change.textContent = [quote.change == null ? '' : format(quote.change, changeFormat),
      quote.changePercent == null ? '' : formatPercent(quote.changePercent)].filter(Boolean).join(' · ');
    priceRow.append(node('strong', '', format(quote.last)));
    if (change.textContent) priceRow.append(change);
    body.append(priceRow, node('p', 'symbol-details-meta', `${label('regular')} · ${time(quote.timestamp)}`));
    const status = quote.tradeStatus && securityStatus[quote.tradeStatus];
    if (status) body.append(node('p', 'symbol-details-status', translateLabel(status)));

    if (quote.low != null && quote.high != null && quote.high >= quote.low) {
      const range = node('div', 'symbol-details-range');
      range.setAttribute('role', 'group');
      range.setAttribute('aria-label', `${label('range')} ${format(quote.low)}–${format(quote.high)}`);
      const line = node('span', 'symbol-details-range-bar');
      const marker = node('span');
      marker.style.left = `${quote.high === quote.low ? 50
        : Math.max(0, Math.min(100, (quote.last - quote.low) / (quote.high - quote.low) * 100))}%`;
      line.setAttribute('aria-hidden', 'true');
      line.append(marker);
      range.append(node('span', '', format(quote.low)), line, node('span', '', format(quote.high)));
      body.append(range);
    }

    const statistics = node('dl', 'symbol-details-stats');
    const statistic = (key: Message, value: number | null | undefined, formatter = price) => {
      const item = node('div');
      const display = node('dd', '', format(value, formatter));
      if (value != null && formatter === compact) display.title = format(value, fullNumber);
      item.append(node('dt', '', label(key)), display);
      statistics.append(item);
    };
    statistic('open', quote.open);
    statistic('previousClose', quote.previousClose);
    statistic('high', quote.high);
    statistic('low', quote.low);
    statistic('volume', quote.volume, compact);
    statistic('turnover', quote.turnover, compact);
    body.append(statistics);

    if (quote.sessions?.length) {
      const sessions = node('ul', 'symbol-details-sessions');
      for (const session of quote.sessions) {
        const row = node('li');
        const timeLabel = node('small', 'symbol-details-meta', time(session.timestamp));
        const change = node('span', 'symbol-details-session-change', formatPercent(session.changePercent));
        change.dataset.direction = direction(session.changePercent);
        row.append(node('strong', '', label(session.session)), node('span', '', format(session.last)), change, timeLabel);
        sessions.append(row);
      }
      body.append(sessions);
    }
    body.append(node('p', 'symbol-details-meta symbol-details-source', label('source')));
  }

  details.addEventListener('toggle', () => {
    try { workspaceStorage.setItem(detailsKey, String(details.open)); }
    catch { /* Keep the current disclosure state for this session. */ }
    paint();
    onToggle();
  });
  onLocaleChange(paint);
  paint();
  return {
    isOpen: () => details.open && !details.hidden,
    update(symbol?: string, name?: string, quote?: MarketQuote) {
      if (symbol === selected?.symbol && (name ?? symbol) === selected?.name && quote === selected?.quote) return;
      selected = symbol ? { symbol, name: name ?? symbol, quote: quote?.symbol === symbol ? quote : undefined } : undefined;
      details.hidden = !selected;
      code.textContent = symbol ?? '';
      code.title = symbol ?? '';
      paint();
    },
  };
}
