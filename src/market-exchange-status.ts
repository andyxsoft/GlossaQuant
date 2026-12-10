import { chartTimeValue, marketClock } from './exchange-time';
import { createMarketExchangeStatusView, type MarketExchangePhase, type MarketExchangeStatusState } from './market-exchange-status-view';

type Exchange = 'US' | 'HK' | 'CN' | 'SH' | 'SZ' | 'SG';
type ListingExchange = Exclude<Exchange, 'CN'>;

const phases = {
  pre: 'pre-market', regular: 'regular', break: 'midday', post: 'post-market', overnight: 'overnight',
  auction: 'auction', halted: 'halted', closed: 'closed', unknown: 'unknown',
} as const satisfies Record<string, MarketExchangePhase>;
type ProviderPhase = keyof typeof phases;

interface ProviderPhaseStatus { phase: ProviderPhase; timestamp?: number }
interface ExchangeRow extends ProviderPhaseStatus { market: Exchange; delayed?: ProviderPhaseStatus }
interface StatusSnapshot {
  status: 'available' | 'unavailable' | 'error';
  fetchedAt?: number;
  statuses: readonly ExchangeRow[];
}

interface ProviderHours {
  day: string;
  kind: 'full' | 'half' | 'closed' | 'unknown';
  sessions: readonly { phase: ProviderPhase; start: number; end: number }[];
}

type Schedule = NonNullable<MarketExchangeStatusState['schedule']>;
interface ScheduleRecord { day: string; started: number; pending?: boolean; value?: Schedule }
interface Observer {
  symbol?: string;
  hours: boolean;
  update: (state?: MarketExchangeStatusState) => void;
}

const statusInterval = 30_000;
const staleAfter = 90_000;
const retryHoursAfter = 90_000;
const allowedSchedulePhases = new Set<ProviderPhase>(['pre', 'regular', 'post', 'overnight', 'auction']);

function listingExchange(symbol?: string): ListingExchange | undefined {
  return /\.(US|HK|SH|SZ|SG)$/.exec(symbol?.toUpperCase() ?? '')?.[1] as ListingExchange | undefined;
}

function scheduleExchange(market: ListingExchange): Exchange {
  return market === 'SH' || market === 'SZ' ? 'CN' : market;
}

function phaseStatus(status?: ProviderPhaseStatus, checkedAt?: number) {
  if (!status || !Object.hasOwn(phases, status.phase) || status.phase === 'unknown') return;
  const timestamp = status.timestamp;
  const asOf = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0
    && (checkedAt === undefined || timestamp <= checkedAt + 60) ? timestamp : undefined;
  return { phase: phases[status.phase], asOf };
}

function validSchedule(value: ProviderHours, day: string, exchange: Exchange): Schedule | undefined {
  if (value?.day !== day || !['full', 'half', 'closed', 'unknown'].includes(value.kind) || !Array.isArray(value.sessions)) return;
  const seen = new Set<string>();
  const sessions: Schedule['sessions'][number][] = [];
  if (value.kind === 'full') for (const session of value.sessions as ProviderHours['sessions']) {
    if (!session || !allowedSchedulePhases.has(session.phase) || !Number.isFinite(session.start) || !Number.isFinite(session.end)
      || session.start <= 0 || session.end <= session.start || session.end - session.start > 86_400) continue;
    const { start, end } = session;
    const key = `${session.phase}:${start}:${end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sessions.push({ phase: phases[session.phase], start, end });
  }
  sessions.sort((left, right) => left.start - right.start || left.end - right.end);
  const withBreaks = exchange === 'US' ? sessions : sessions.flatMap((session, index) => {
    const next = sessions[index + 1];
    if (session.phase === 'regular' && next?.phase === 'regular' && session.end < next.start) {
      // These exchanges report morning and afternoon as separate regular sessions.
      return [session, { phase: 'midday' as const, start: session.end, end: next.start }];
    }
    return [session];
  });
  return { day, kind: value.kind, sessions: withBreaks };
}

export function createMarketExchangeStatusSource(loadStatuses: () => Promise<StatusSnapshot>,
  loadHours: (symbol: string) => Promise<ProviderHours>, scope: Document = document) {
  const observers = new Set<Observer>();
  const schedules = new Map<Exchange, ScheduleRecord>();
  let rows: readonly ExchangeRow[] = [];
  let checkedAt: number | undefined;
  let lastAttempt = -Infinity;
  let failed = false;
  let inFlight = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function read(symbol: string | undefined, now: number): MarketExchangeStatusState | undefined {
    const market = listingExchange(symbol);
    if (!symbol || !market) return;
    const clock = marketClock(symbol);
    const grouped = scheduleExchange(market);
    const exact = rows.find((row) => row?.market === market);
    const shared = grouped !== market ? rows.find((row) => row?.market === grouped) : undefined;
    const current = phaseStatus(exact, checkedAt) ?? phaseStatus(shared, checkedAt);
    const delayed = current ? undefined : phaseStatus(exact?.delayed, checkedAt) ?? phaseStatus(shared?.delayed, checkedAt);
    const freshness = current || delayed ? (failed || checkedAt === undefined || now - checkedAt * 1000 >= staleAfter
      ? 'stale' : current ? 'live' : 'delayed') : undefined;
    const today = chartTimeValue(now / 1000, clock).slice(0, 10);
    const hours = schedules.get(grouped);
    const sameDay = hours?.day === today ? hours : undefined;
    const schedule = sameDay?.value;
    const upcoming = freshness === 'live' && current?.phase !== 'halted'
      ? schedule?.sessions.find(({ start }) => start > now / 1000) : undefined;
    return { symbol, market, zone: clock.zone, phase: current?.phase ?? delayed?.phase ?? 'unknown',
      asOf: current?.asOf ?? delayed?.asOf, checkedAt, freshness, schedule,
      loadingSchedule: sameDay?.pending === true,
      next: upcoming && { at: upcoming.start, phase: upcoming.phase } };
  }

  function publish() {
    const now = Date.now();
    for (const observer of observers) observer.update(read(observer.symbol, now));
  }

  async function poll() {
    if (inFlight || scope.hidden || ![...observers].some(({ symbol }) => symbol)) return;
    inFlight = true;
    lastAttempt = Date.now();
    const requestGeneration = generation;
    try {
      const result = await loadStatuses();
      if (generation !== requestGeneration) return;
      if (result?.status === 'available' && Array.isArray(result.statuses)) {
        rows = result.statuses;
        const received = Date.now();
        const nativeTime = result.fetchedAt;
        checkedAt = (typeof nativeTime === 'number' && Number.isFinite(nativeTime) && nativeTime > 0
          ? Math.min(nativeTime, received) : received) / 1000;
        failed = false;
      } else {
        failed = true;
        if (result?.status === 'unavailable') {
          rows = [];
          checkedAt = undefined;
        }
      }
    } catch {
      if (generation === requestGeneration) failed = true;
    } finally {
      inFlight = false;
      publish();
      for (const observer of observers) void refreshHours(observer);
      reconcile();
    }
  }

  function reconcile() {
    clearTimeout(timer);
    if (inFlight || scope.hidden || ![...observers].some(({ symbol }) => symbol)) return;
    const delay = Math.max(0, statusInterval - (Date.now() - lastAttempt));
    timer = setTimeout(() => { void poll(); }, delay);
  }

  async function refreshHours({ hours, symbol }: Observer) {
    const market = listingExchange(symbol);
    if (!hours || !symbol || !market || scope.hidden) return;
    const now = Date.now();
    const exchange = scheduleExchange(market);
    const day = chartTimeValue(now / 1000, marketClock(symbol)).slice(0, 10);
    const previous = schedules.get(exchange);
    if (previous?.day === day && (previous.pending || (previous.value?.kind && previous.value.kind !== 'unknown')
      || now - previous.started < retryHoursAfter)) return;
    const request: ScheduleRecord = { day, started: now, pending: true };
    schedules.set(exchange, request);
    publish();
    try { request.value = validSchedule(await loadHours(symbol), day, exchange); }
    catch { /* A failed schedule cannot provide session times. */ }
    finally {
      request.pending = false;
      if (schedules.get(exchange) === request) publish();
    }
  }

  function visibilityChanged() {
    publish();
    for (const observer of observers) void refreshHours(observer);
    reconcile();
  }
  scope.addEventListener('visibilitychange', visibilityChanged);

  return {
    subscribe(update: Observer['update']) {
      const observer: Observer = { update, hours: false };
      observers.add(observer);
      return {
        setSymbol(symbol?: string) {
          if (!listingExchange(symbol)) symbol = undefined;
          if (symbol === observer.symbol) return;
          if (observer.symbol) observer.update(undefined);
          observer.symbol = symbol;
          observer.hours = false;
          observer.update(read(symbol, Date.now()));
          reconcile();
        },
        showHours(show: boolean) {
          observer.hours = show;
          if (show) void refreshHours(observer);
        },
        destroy() { observers.delete(observer); reconcile(); },
      };
    },
    invalidate() {
      generation += 1;
      rows = [];
      schedules.clear();
      checkedAt = undefined;
      lastAttempt = -Infinity;
      failed = false;
      visibilityChanged();
    },
  };
}

export type MarketExchangeStatusSource = ReturnType<typeof createMarketExchangeStatusSource>;

export function bindMarketExchangeStatus(host: HTMLElement, source: MarketExchangeStatusSource, compact = false) {
  const view = createMarketExchangeStatusView(host, {
    compact,
    onOpen: () => observer.showHours(true),
    onClose: () => observer.showHours(false),
  });
  const observer = source.subscribe(view.update);
  return {
    setSymbol: observer.setSymbol,
    destroy() { view.destroy(); observer.destroy(); },
  };
}
