import './market-exchange-status-view.css';
import { getLocale, onLocaleChange, translateLabel } from './i18n';

export type MarketExchangePhase = 'pre-market' | 'auction' | 'regular' | 'midday' | 'post-market'
  | 'overnight' | 'halted' | 'closed' | 'unknown';

export interface MarketExchangeStatusState {
  symbol?: string;
  market?: string;
  zone?: string;
  phase?: MarketExchangePhase;
  asOf?: number;
  checkedAt?: number;
  freshness?: 'live' | 'delayed' | 'stale';
  next?: { at: number; phase: MarketExchangePhase };
  schedule?: {
    day: string;
    kind: 'full' | 'half' | 'closed' | 'unknown';
    sessions: readonly { phase: MarketExchangePhase; start: number; end: number }[];
  };
  loadingSchedule?: boolean;
}

interface MarketExchangeStatusOptions {
  compact?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
}

const phaseNames = {
  'pre-market': ['盘前', 'Pre-market'],
  auction: ['竞价', 'Auction'],
  regular: ['交易中', 'Market open'],
  midday: ['午休', 'Midday break'],
  'post-market': ['盘后', 'After-hours'],
  overnight: ['夜盘', 'Overnight'],
  halted: ['暂停交易', 'Trading halted'],
  closed: ['已闭市', 'Market closed'],
  unknown: ['状态未知', 'Status unavailable'],
} satisfies Record<MarketExchangePhase, readonly [string, string]>;

const copy = {
  title: ['市场状态', 'Market status'],
  close: ['关闭', 'Close'],
  symbol: ['当前标的', 'Chart symbol'],
  phase: ['交易阶段', 'Trading phase'],
  previousPhase: ['最近已知阶段', 'Last known phase'],
  marketTime: ['状态时间', 'Status as of'],
  checkedAt: ['检查时间', 'Checked at'],
  next: ['下一已知阶段', 'Next known phase'],
  schedule: ['交易所当地时段', 'Trading hours (exchange time)'],
  scheduleLoading: ['正在获取交易时段…', 'Loading trading hours…'],
  full: ['正常交易日', 'Regular trading day'],
  half: ['半日市', 'Half day'],
  closed: ['休市', 'Non-trading day'],
  unknown: ['暂无已确认时段', 'Confirmed hours unavailable'],
  delayed: ['延迟', 'Delayed'],
  stale: ['状态过期', 'Status outdated'],
  delayedHelp: ['市场状态有延迟。', 'The market status is delayed.'],
  staleHelp: ['显示最后取得的市场状态。', 'Showing the last available market status.'],
  unavailableHelp: ['当前市场状态暂无。', 'The current market status is unavailable.'],
  help: ['此状态按市场显示，个别标的的交易时段可能不同。', 'These are market-wide hours. Trading sessions may vary by symbol.'],
} as const;

const marketNames: Readonly<Record<string, readonly [string, string]>> = {
  US: ['美股', 'U.S. market'], HK: ['港股', 'Hong Kong market'], CN: ['A 股', 'China A-shares'],
  SH: ['沪市', 'Shanghai market'], SZ: ['深市', 'Shenzhen market'], SG: ['新加坡', 'Singapore market'],
};

const text = (pair: readonly [string, string]) => translateLabel(pair);
let nextPopupId = 0;

function localTime(seconds: number | undefined, zone: string | undefined, options: Intl.DateTimeFormatOptions) {
  if (seconds === undefined || seconds <= 0 || !zone) return undefined;
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return undefined;
  try { return new Intl.DateTimeFormat(getLocale(), { ...options, timeZone: zone }).format(date); }
  catch (error) { if (!(error instanceof RangeError)) throw error; }
}

const dateOptions: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' };
const timeOptions: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
const timestampOptions: Intl.DateTimeFormatOptions = { ...dateOptions, ...timeOptions, timeZoneName: 'short' };

function sessionRange(start: number, end: number, zone?: string) {
  if (end <= start) return undefined;
  const from = localTime(start, zone, dateOptions);
  const to = localTime(end, zone, dateOptions);
  if (!from || !to) return undefined;
  const options = from === to ? timeOptions : { ...timeOptions, month: 'short', day: 'numeric' } as const;
  return `${localTime(start, zone, options)} – ${localTime(end, zone, options)}`;
}

export function createMarketExchangeStatusView(host: HTMLElement, { compact = false, onOpen, onClose }: MarketExchangeStatusOptions = {}) {
  const popupId = `market-exchange-status-${++nextPopupId}`;
  host.hidden = true;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'market-exchange-badge';
  trigger.classList.toggle('market-exchange-badge-compact', compact);
  trigger.dataset.i18nIgnore = '';
  trigger.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', popupId);
  host.append(trigger);

  const popup = document.createElement('section');
  popup.id = popupId;
  popup.className = 'market-exchange-popup';
  popup.dataset.i18nIgnore = '';
  popup.hidden = true;
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-labelledby', `${popupId}-title`);
  popup.innerHTML = `<header><h2 id="${popupId}-title"></h2><button type="button" class="button subtle"></button></header>
    <dl></dl>
    <section class="market-exchange-schedule" aria-labelledby="${popupId}-schedule">
      <h3 id="${popupId}-schedule"></h3>
      <p class="market-exchange-schedule-note" role="status"></p>
      <div class="market-exchange-timeline" aria-hidden="true" hidden></div>
      <ul></ul>
    </section>
    <p class="market-exchange-help"></p>`;
  const nativePopover = typeof popup.showPopover === 'function';
  if (nativePopover) popup.setAttribute('popover', 'manual');
  document.body.append(popup);

  const title = popup.querySelector('h2')!;
  const dismiss = popup.querySelector('button')!;
  const details = popup.querySelector('dl')!;
  const hours = popup.querySelector<HTMLElement>('.market-exchange-schedule')!;
  const hoursTitle = hours.querySelector('h3')!;
  const hoursNote = hours.querySelector('p')!;
  const timeline = hours.querySelector<HTMLElement>('.market-exchange-timeline')!;
  const sessions = hours.querySelector('ul')!;
  const help = popup.querySelector<HTMLElement>('.market-exchange-help')!;
  let state: MarketExchangeStatusState | undefined;
  let openListeners: AbortController | undefined;

  function appendDetail(label: string, value: string) {
    const name = document.createElement('dt');
    name.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    details.append(name, description);
  }

  function positionPopup() {
    const anchor = trigger.getBoundingClientRect();
    if (!anchor.width || anchor.bottom <= 0 || anchor.top >= innerHeight) { close(); return; }
    const inset = 8;
    const gap = 5;
    const width = popup.offsetWidth;
    const height = popup.offsetHeight;
    const below = anchor.bottom + gap;
    const above = anchor.top - gap - height;
    const top = below + height <= innerHeight - inset || above < inset ? below : above;
    popup.style.left = `${Math.max(inset, Math.min(anchor.left, innerWidth - width - inset))}px`;
    popup.style.top = `${Math.max(inset, Math.min(top, innerHeight - height - inset))}px`;
  }

  function renderTimeline(schedule?: MarketExchangeStatusState['schedule'], checkedAt?: number) {
    timeline.replaceChildren();
    timeline.hidden = !schedule?.sessions.length;
    if (!schedule?.sessions.length) return;
    const start = Math.min(...schedule.sessions.map((session) => session.start));
    const end = Math.max(...schedule.sessions.map((session) => session.end));
    const duration = end - start;
    if (!Number.isFinite(duration) || duration <= 0) { timeline.hidden = true; return; }
    const offset = (instant: number) => `${(instant - start) / duration * 100}%`;
    for (const session of schedule.sessions) {
      const stripe = document.createElement('span');
      stripe.dataset.phase = session.phase;
      stripe.style.left = offset(session.start);
      stripe.style.right = `${(end - session.end) / duration * 100}%`;
      timeline.append(stripe);
    }
    if (checkedAt !== undefined && checkedAt >= start && checkedAt <= end) {
      const marker = document.createElement('i');
      marker.style.left = offset(checkedAt);
      timeline.append(marker);
    }
  }

  function render() {
    host.hidden = trigger.hidden = !state;
    if (!state) { close(); return; }
    const { phase = 'unknown', symbol, market, zone, asOf, checkedAt, next, freshness, schedule, loadingSchedule } = state;
    const phaseText = text(phaseNames[phase]);
    const stale = freshness === 'stale';
    const delayed = freshness === 'delayed';
    const badgeText = stale ? text(copy.stale) : delayed ? `${phaseText} · ${text(copy.delayed)}` : phaseText;
    trigger.textContent = badgeText;
    trigger.dataset.tone = delayed || stale ? 'warning' : phase === 'regular' ? 'open' : 'neutral';
    trigger.setAttribute('aria-label', [text(copy.title), symbol, badgeText].filter(Boolean).join(' · '));
    if (popup.hidden) return;

    const marketName = market && marketNames[market];
    title.textContent = [text(copy.title), marketName ? text(marketName) : market].filter(Boolean).join(' · ');
    dismiss.textContent = text(copy.close);
    details.replaceChildren();
    if (symbol) appendDetail(text(copy.symbol), symbol);
    appendDetail(text(stale ? copy.previousPhase : copy.phase), phaseText);
    const stamp = localTime(asOf, zone, timestampOptions);
    if (stamp) appendDetail(text(copy.marketTime), stamp);
    const checked = checkedAt === asOf ? undefined : localTime(checkedAt, zone, timestampOptions);
    if (checked) appendDetail(text(copy.checkedAt), checked);
    const nextTime = localTime(next?.at, zone, timestampOptions);
    if (next && nextTime) appendDetail(text(copy.next), `${text(phaseNames[next.phase])} · ${nextTime}`);
    help.textContent = `${stale ? `${text(copy.staleHelp)} ` : delayed ? `${text(copy.delayedHelp)} `
      : phase === 'unknown' ? `${text(copy.unavailableHelp)} ` : ''}${text(copy.help)}`;

    hours.hidden = !onOpen && !schedule && !loadingSchedule;
    hoursTitle.textContent = [text(copy.schedule), schedule?.day].filter(Boolean).join(' · ');
    const note = text(loadingSchedule ? copy.scheduleLoading : copy[schedule?.kind ?? 'unknown']);
    if (hoursNote.textContent !== note) hoursNote.textContent = note;
    renderTimeline(schedule, freshness === 'live' ? checkedAt : undefined);
    sessions.replaceChildren();
    for (const session of schedule?.sessions ?? []) {
      const range = sessionRange(session.start, session.end, zone);
      if (!range) continue;
      const row = document.createElement('li');
      const phase = document.createElement('span');
      phase.textContent = text(phaseNames[session.phase]);
      const time = document.createElement('span');
      time.textContent = range;
      row.append(phase, time);
      sessions.append(row);
    }
    positionPopup();
  }

  function close(restoreFocus = false) {
    if (popup.hidden) return;
    openListeners?.abort();
    openListeners = undefined;
    if (nativePopover) popup.hidePopover();
    popup.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && !trigger.hidden && trigger.isConnected) trigger.focus({ preventScroll: true });
    onClose?.();
  }

  function open() {
    if (!state || !popup.hidden) return;
    popup.hidden = false;
    if (nativePopover) popup.showPopover();
    trigger.setAttribute('aria-expanded', 'true');
    render();
    if (popup.hidden) return;
    dismiss.focus({ preventScroll: true });
    openListeners = new AbortController();
    const { signal } = openListeners;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !popup.contains(event.target) && !trigger.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', outside, { capture: true, signal });
    document.addEventListener('focusin', outside, { signal });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }, { capture: true, signal });
    document.addEventListener('scroll', positionPopup, { capture: true, passive: true, signal });
    window.addEventListener('resize', positionPopup, { signal });
    onOpen?.();
  }

  trigger.onclick = () => { if (popup.hidden) open(); else close(true); };
  dismiss.onclick = () => close(true);
  const unsubscribeLocale = onLocaleChange(render);

  return {
    update(next?: MarketExchangeStatusState) { state = next; render(); },
    destroy() {
      close();
      unsubscribeLocale();
      popup.remove();
      trigger.remove();
      host.hidden = true;
    },
  };
}
