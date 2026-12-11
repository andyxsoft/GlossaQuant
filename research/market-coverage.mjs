import { marketSessionWindow, regularMarketSessions } from '../src/aggregate-market-period.ts';
import { marketPeriodSeconds } from '../src/market-periods.ts';
import { chartLocalTime, chartTimeValue, marketClock, utcClock } from '../src/exchange-time.ts';

const daySeconds = 86_400;
const exampleLimit = 8;
const calendarPeriods = new Set(['1D', '1W', '1M', '1Q', '1Y']);
const marketKeys = { US: 'US', HK: 'HK', SH: 'CN', SZ: 'CN', SG: 'SG' };

// Regular securities sessions, including the latest scheduled closing auction where applicable.
const schedules = {
  US: { open: '09:30', full: '16:00', half: '13:00' },
  HK: { open: '09:30', full: '16:10', half: '12:10' },
  CN: { open: '09:30', full: '15:00' },
  SG: { open: '09:00', full: '17:16', half: '12:16' },
};

function iso(timestamp) {
  return timestamp == null ? null : new Date(timestamp * 1000).toISOString();
}

function civilTime(day) {
  return Date.parse(`${day}T00:00:00Z`) / 1000;
}

function shiftDay(day, count) {
  return iso(civilTime(day) + count * daySeconds).slice(0, 10);
}

function tradingDate(timestamp, clock, overnight = false) {
  if (timestamp == null) return null;
  const value = chartTimeValue(timestamp, clock);
  const day = value.slice(0, 10);
  return overnight && value.slice(11, 16) >= '20:00' ? shiftDay(day, 1) : day;
}

function readCalendar(db, market, from, to, today) {
  if (!db || !db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'market_calendar_day'").get()) return [];
  return db.prepare(`SELECT day, status FROM market_calendar_day
    WHERE market = ? AND day BETWEEN ? AND ? AND status IN ('full', 'half', 'closed') ORDER BY day`)
    .all(market, from, to < today ? to : today);
}

function dayCount(start, end) {
  return Math.max(0, (civilTime(end) - civilTime(start)) / daySeconds + 1);
}

function examplesOfUnknown(start, end, known) {
  const endTime = civilTime(end);
  const examples = [];
  let next = civilTime(start);
  for (const day of [...known.map(({ day }) => civilTime(day)), endTime + daySeconds]) {
    while (next < day && examples.length < exampleLimit) {
      examples.push(iso(next).slice(0, 10));
      next += daySeconds;
    }
    if (examples.length >= exampleLimit) break;
    next = day + daySeconds;
  }
  return examples;
}

function openAndClose(day, status, market, allSessions) {
  const schedule = schedules[market];
  if (allSessions) return [`${shiftDay(day, -1)}T20:00`, `${day}T20:00`];
  if (!schedule[status]) return [`${day}T00:00`, `${shiftDay(day, 1)}T00:00`];
  return [`${day}T${schedule.open}`, `${day}T${schedule[status]}`];
}

function fullTradingDay({ day, status }, scope) {
  const { from, to, first, last, today, now, market, clock, allSessions, daily } = scope;
  if (status === 'closed' || day > today) return false;
  if (daily) {
    // Daily candle selection uses its UTC date label. History may only confirm it on
    // the next exchange-local date, so today's absence is never diagnosed as a gap.
    const time = civilTime(day);
    return day < today && (from == null || from <= time) && (to == null || time < to);
  }

  // Most days are fully inside both endpoints and already closed. Resolve local
  // session boundaries only where an explicit cut or today's wall clock matters.
  if (day < today && (from == null || day > first) && (to == null || day < last)) return true;
  const [openTime, closeTime] = openAndClose(day, status, market, allSessions);
  const open = chartLocalTime(openTime, clock);
  const close = chartLocalTime(closeTime, clock);
  return open !== undefined && close !== undefined && close <= now
    && (from == null || from <= open) && (to == null || close <= to);
}

function incompleteEdge(explicit, start, end, known, missing) {
  if (!explicit) return null;
  if (missing.some((day) => day >= start && day <= end)) return true;
  return known.filter(({ day }) => day >= start && day <= end).length === dayCount(start, end) ? false : null;
}

function intradayQuality({ candles, known, missing, dateOfBar, symbol, period, from, to, clock, now, allSessions, completeSample }) {
  const phases = regularMarketSessions(symbol);
  const step = marketPeriodSeconds(period);
  const unavailable = { status: 'unavailable', reason: 'calendar_or_session_unknown' };
  if (!completeSample) return { status: 'unavailable', reason: 'incomplete_sample' };
  if (!known.length || !phases.length || !Number.isFinite(step) || step <= 0) return unavailable;

  const first = from ?? candles[0]?.time;
  const last = Math.min(to ?? (candles.at(-1)?.periodEnd ?? candles.at(-1)?.time + step), now);
  if (!Number.isFinite(first) || !(last > first)) return unavailable;

  const absent = new Set(missing);
  const byDay = new Map();
  for (const bar of candles) {
    const day = dateOfBar(bar);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(bar);
  }
  const diagnostic = {
    status: 'checked', checked_trading_days: 0, suspected_gap_count: 0, suspected_missing_bars: 0,
    incomplete_window_count: 0, extended_boundaries_unverified: allSessions, examples: [],
  };
  function recordGap(day, kind, start, end) {
    const estimated = Math.floor((end - start) / step);
    if (estimated < 1) return;
    if (kind === 'internal') {
      diagnostic.suspected_gap_count++;
      diagnostic.suspected_missing_bars += estimated;
    } else diagnostic.incomplete_window_count++;
    if (diagnostic.examples.length < exampleLimit) {
      diagnostic.examples.push({ day, kind, from: iso(start), to: iso(end), expected_bars: estimated });
    }
  }
  function scanWindow(day, bars, start, end) {
    if (!(end > start)) return;
    let next = start;
    let seen = false;
    for (const bar of bars) {
      if (bar.time < start || bar.time >= end) continue;
      recordGap(day, seen ? 'internal' : 'start', next, bar.time);
      next = Math.max(next, Math.min(end, bar.periodEnd ?? bar.time + step));
      seen = true;
    }
    recordGap(day, seen ? 'end' : 'empty_session', next, end);
  }
  const market = marketKeys[symbol.slice(-2)];
  for (const { day, status } of known) {
    if (status === 'closed' || absent.has(day)) continue;
    const midnight = chartLocalTime(`${day}T00:00`, clock);
    const closingTime = schedules[market]?.[status];
    if (midnight === undefined || !closingTime) { diagnostic.status = 'partial'; continue; }
    const close = chartLocalTime(`${day}T${closingTime}`, clock);
    if (close === undefined) { diagnostic.status = 'partial'; continue; }
    const bars = byDay.get(day) ?? [];
    let checked = false;
    for (const [openMinute, closeMinute] of phases) {
      const start = Math.max(first, midnight + openMinute * 60);
      const end = Math.min(last, midnight + closeMinute * 60, close);
      if (end <= start) continue;
      checked = true;
      scanWindow(day, bars, start, end);
    }
    if (allSessions) {
      // Extended sessions vary by calendar and provider. Inspect only the gaps
      // between observed bars in the same phase and leave its edges unverified.
      const windows = new Map();
      for (const bar of bars) {
        const phase = marketSessionWindow(symbol, bar);
        if (!phase || phase.phase === 'regular') continue;
        if (!windows.has(phase.start)) windows.set(phase.start, { phase, bars: [] });
        windows.get(phase.start).bars.push(bar);
      }
      for (const { phase, bars: observed } of windows.values()) {
        const start = observed[0].time;
        const end = Math.min(last, phase.end, observed.at(-1).periodEnd ?? observed.at(-1).time + step);
        scanWindow(day, observed, start, end);
        checked = true;
      }
    }
    if (checked) diagnostic.checked_trading_days++;
  }
  if (allSessions) diagnostic.status = 'partial';
  return diagnostic;
}

export function marketCoverage({ candles, symbol = null, period = null, source = 'cache', from = null, to = null,
  db, now = Date.now() / 1000, confirmed = source === 'cache', tradeSessions = 'intraday', completeSample = true }) {
  const region = /\.(US|HK|SH|SZ|SG)$/.exec(symbol ?? '')?.[1];
  const market = (source === 'cache' || source === 'current') && region && period ? marketKeys[region] : undefined;
  const clock = market ? marketClock(symbol) : utcClock;
  const calendarBars = calendarPeriods.has(period);
  const labelClock = calendarBars ? utcClock : clock;
  const allSessions = market === 'US' && tradeSessions === 'all' && !calendarBars;
  const firstBar = candles[0];
  const lastBar = candles.at(-1);
  const dateOfBar = (bar) => tradingDate(bar?.time, labelClock,
    allSessions && (bar?.tradeSession == null || bar.tradeSession === 'overnight'));
  const firstDate = dateOfBar(firstBar);
  const lastDate = dateOfBar(lastBar);
  const first = from == null ? firstDate : tradingDate(from, labelClock, allSessions);
  // The exact upper bound is exclusive, including when it falls at local midnight.
  const last = to == null ? lastDate : tradingDate((Math.round(to * 1000) - 1) / 1000, labelClock, allSessions);
  const coverage = {
    bars: candles.length,
    first_bar: iso(firstBar?.time),
    last_bar: iso(lastBar?.time),
    requested_from: iso(from),
    requested_to: iso(to),
    first_date: firstDate,
    last_date: lastDate,
    market_timezone: market ? clock.zone : null,
    latest_confirmed_bar: confirmed ? iso(lastBar?.time) : null,
    latest_confirmed_date: confirmed ? lastDate : null,
    calendar_status: market ? 'unavailable' : 'not_applicable',
    calendar_verified: false,
    calendar_from_date: market ? first : null,
    calendar_to_date: market ? last : null,
    full_trading_days: 0,
    half_trading_days: 0,
    closed_days: 0,
    unknown_calendar_days: null,
    unknown_calendar_examples: [],
    missing_trading_days: null,
    missing_trading_examples: [],
    incomplete_explicit_start: null,
    incomplete_explicit_end: null,
    latest_expected_trading_date: null,
  };
  if (!calendarBars && market) coverage.intraday_coverage = { status: 'unavailable', reason: 'sample_range_unknown' };
  if (!market || first == null || last == null || first > last) return coverage;

  const today = tradingDate(now, clock);
  const known = readCalendar(db, market, first, last, today);
  coverage.full_trading_days = known.filter(({ status }) => status === 'full').length;
  coverage.half_trading_days = known.filter(({ status }) => status === 'half').length;
  coverage.closed_days = known.filter(({ status }) => status === 'closed').length;
  coverage.unknown_calendar_days = dayCount(first, last) - known.length;
  coverage.calendar_verified = coverage.unknown_calendar_days === 0;
  coverage.calendar_status = coverage.calendar_verified ? 'verified' : known.length ? 'partial' : 'unavailable';
  if (!coverage.calendar_verified) coverage.unknown_calendar_examples = examplesOfUnknown(first, last, known);

  // Weekly and longer bars cannot establish whether any single constituent day is missing.
  if (calendarBars && period !== '1D') return coverage;
  const scope = { from, to, first, last, today, now, market, clock, allSessions, daily: period === '1D' };
  const expected = known.filter((day) => fullTradingDay(day, scope)).map(({ day }) => day);
  if (coverage.calendar_verified) coverage.latest_expected_trading_date = expected.at(-1) ?? null;
  if (!completeSample) {
    if (coverage.intraday_coverage) coverage.intraday_coverage.reason = 'incomplete_sample';
    return coverage;
  }
  const observed = new Set(candles.map(dateOfBar));
  const missing = expected.filter((day) => !observed.has(day));
  coverage.missing_trading_days = missing.length;
  coverage.missing_trading_examples = missing.slice(0, exampleLimit);
  coverage.incomplete_explicit_start = incompleteEdge(from != null, first, firstDate ?? last, known, missing);
  coverage.incomplete_explicit_end = incompleteEdge(to != null, lastDate ?? first, last, known, missing);
  if (!calendarBars) {
    const diagnostic = intradayQuality({ candles, known, missing, dateOfBar,
      symbol, period, from, to, clock, now, allSessions, completeSample });
    if (diagnostic.status === 'checked' && !coverage.calendar_verified) diagnostic.status = 'partial';
    coverage.intraday_coverage = diagnostic;
  }
  return coverage;
}
