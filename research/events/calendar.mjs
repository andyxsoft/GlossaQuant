import { z } from 'zod';
import { marketClock, chartLocalTime } from '../../src/exchange-time.ts';
import xnys from './xnys.json' with { type: 'json' };
import official from './fomc.json' with { type: 'json' };
import releases from './fomc-2026.json' with { type: 'json' };

const date = z.iso.date(),
  instant = z.iso.datetime({ precision: 0 });
const key = z.string().regex(/^[a-zA-Z0-9_.:-]{1,80}$/);
export const batchSchema = z.strictObject({
  source: key,
  kind: key,
  from: date,
  through: date,
  complete: z.literal(true),
  records: z
    .array(
      z.strictObject({
        event_id: key,
        version: z.int().positive(),
        published_at: instant,
        received_at: instant.optional(),
        ready_at: instant.optional(),
        source_id: key,
        title: z.string().trim().min(1).max(200).optional(),
        score: z.number().min(-1).max(1).optional(),
      }),
    )
    .min(1)
    .max(500),
});
export const fomc = {
  source: 'FederalReserve',
  kind: 'FOMC.statement',
  from: '2020-12-17',
  through: '2025-12-31',
  complete: true,
  records: official.map((r) => ({
    event_id: 'fomc-' + r.published_at.slice(0, 10),
    version: 1,
    published_at: r.published_at,
    source_id: r.url.split('/').at(-1),
    url: r.url,
    title: 'FOMC statement',
  })),
};
export const calendars = new Map([
  ['fomc-2021-2025', fomc],
  ['fomc-2021-2026', { ...fomc, through: releases.at(-1).published_at.slice(0,10), records: [
    ...fomc.records, ...releases.map(r => ({
      event_id: 'fomc-' + r.published_at.slice(0,10), version: 1, published_at: r.published_at,
      source_id: r.url.split('/').at(-1), url: r.url, title: 'FOMC statement',
    })),
  ] }],
]);
const day = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
const clock = marketClock('SPY.US');
const calendar = [];
for (let ms = Date.parse(xnys.start); ms <= Date.parse(xnys.end); ms += 86400000) {
  const d = day(ms / 1000),
    weekday = new Date(ms).getUTCDay();
  if (weekday % 6 === 0 || xnys.closed.includes(d)) continue;
  const early = xnys.half.includes(d);
  const close = chartLocalTime(d + (early ? 'T13:00' : 'T16:00'), clock);
  if (!Number.isFinite(close)) throw Error('交易日历时间无法解析。');
  calendar.push({ day: d, time: ms / 1000, weekday, close });
}
export function normalizeBatch(batch) {
  if (batch.from > batch.through) throw Error('事件覆盖区间无效。');
  const seen = new Map(),
    sources = new Map();
  for (const r of batch.records) {
    const k = r.event_id + ':' + r.version;
    const srcKey = r.source_id + ':' + r.version;
    if (sources.has(srcKey) && sources.get(srcKey) !== r.event_id) throw Error('同一来源记录对应不同事件。');
    sources.set(srcKey, r.event_id);
    const older = seen.get(k);
    const content = (x) => [x.source_id, x.published_at, x.title, x.score];
    if (older && JSON.stringify(content(older)) !== JSON.stringify(content(r))) throw Error('同事件版本冲突。');
    const time = (x) => Math.max(Date.parse(x.received_at ?? '') || Infinity, Date.parse(x.ready_at ?? '') || 0);
    if (!older || time(r) < time(older)) seen.set(k, r);
  }
  for (const r of seen.values()) {
    if (!seen.has(r.event_id + ':1')) throw Error('缺少初始发布版本。');
    if (r.version > 1) {
      const previous = seen.get(r.event_id + ':' + (r.version - 1));
      if (!previous || r.published_at < previous.published_at) throw Error('更正版本不连续或早于前一版本。');
    }
    if (
      r.version === 1 &&
      (r.published_at.slice(0, 10) < batch.from || r.published_at.slice(0, 10) > batch.through)
    )
      throw Error('初始发布超出声明的覆盖范围。');
  }
  return { ...batch, records: [...seen.values()], duplicates: batch.records.length - seen.size };
}

export function projectEvents(snapshot, batch, width, visibility) {
  const { candles } = snapshot.dataset;
  if (
    !snapshot.symbol?.endsWith('.US') ||
    snapshot.period !== '1D' ||
    snapshot.dataset.marketTradeSessions === 'all' ||
    !['exchange_date_label_utc', 'csv_trading_date_utc'].includes(snapshot.time_basis)
  )
    throw Error('请选择交易日标签明确的美股常规时段日线快照。');
  if (!candles?.length) throw Error('行情快照为空。');
  const start = calendar.findIndex((s) => s.time === candles[0].time);
  const sessions = calendar.slice(start, start + candles.length);
  if (
    start < 0 ||
    sessions.length !== candles.length ||
    candles.some(
      (c, i) =>
        c.time !== sessions[i].time ||
        ![c.low, c.high, c.open, c.close].every(Number.isFinite) ||
        !(c.low > 0 && c.low <= Math.min(c.open, c.close) && c.high >= Math.max(c.open, c.close)),
    )
  )
    throw Error('缺少交易日、价格异常或超过已核验的 XNYS 日历范围。');
  const records = batch.records.map((r) => {
    if (visibility === 'received' && (!r.received_at || !r.ready_at))
      throw Error('接收回放必须具备该版本的接收和处理完成时刻。');
    const available =
      Math.max(
        Date.parse(r.published_at),
        ...(visibility === 'received' ? [Date.parse(r.received_at), Date.parse(r.ready_at)] : []),
      ) / 1000;
    const at = calendar.findIndex((s) => s.close > available);
    const index = at < 0 ? null : at - start;
    return {
      ...r,
      available_at: new Date(available * 1000).toISOString(),
      index,
      decision: calendar[at]?.day ?? null,
      earliest_fill: at >= 0 ? (calendar[at + 1]?.day ?? null) : null,
      reason:
        r.version !== 1
          ? 'revision'
          : index === null || index >= sessions.length || index + width <= 0
            ? 'outside'
            : 'eligible',
    };
  });
  const events = records.filter((r) => r.reason === 'eligible').sort((a, b) => a.index - b.index);
  const bars = sessions.map((s, i) => {
    const refs = events.filter((e) => e.index <= i && e.index + width > i).map((e) => e.event_id);
    const prior = calendar[start + i - width];
    const valid = s.day <= batch.through && Boolean(prior && prior.day >= batch.from);
    return { ...s, refs, inside: valid ? refs.length > 0 : null };
  });
  return {
    version: 1,
    calendar: sessions.at(-1).day > '2025-12-31' ? xnys.source + ' + NYSE 2026' : xnys.source,
    records,
    bars,
    width,
    visibility,
    source: batch.source,
    kind: batch.kind,
    from: batch.from,
    through: batch.through,
    duplicates: batch.duplicates,
  };
}

export function studyEvents(candles, input, from, through, lag = 0) {
  const { bars, width } = input;
  const first = bars.findIndex((s) => s.time === from),
    end = bars.findIndex((s) => s.time === through) + 1;
  if (first < 0 || end <= first || bars.slice(first, end).some((s) => s.inside === null))
    throw Error('计分区间含未知事件覆盖。请缩短区间或补充事件与预热数据。');
  const events = input.records
    .filter((e) => e.reason === 'eligible' && e.index < end && e.index + width + lag >= first)
    .sort((a, b) => a.index - b.index);
  const occupied = new Set();
  function reserve(i) {
    for (let j = i; j <= i + width + lag; j++) occupied.add(j);
  }
  for (const e of events) reserve(e.index);
  const change = (i) => 100 * (candles[i + width].close / candles[i + 1].open - 1);
  const rows = [],
    skipped = [];
  for (const e of events) {
    if (e.index < first) continue;
    const i = e.index + lag;
    if (i + width >= end || events.some((o) => o !== e && Math.abs(o.index - e.index) <= width + lag)) {
      skipped.push({ event_id: e.event_id, reason: i + width >= end ? 'boundary' : 'overlap' });
      continue;
    }
    let ref = -1;
    for (let j = first; j + width < end; j++) {
      if (bars[j].weekday !== bars[i].weekday) continue;
      let free = true;
      for (let k = j; k <= j + width; k++) if (occupied.has(k)) free = false;
      if (free && (ref < 0 || Math.abs(bars[j].time - bars[i].time) < Math.abs(bars[ref].time - bars[i].time)))
        ref = j;
    }
    if (ref < 0) {
      skipped.push({ event_id: e.event_id, reason: 'unmatched' });
      continue;
    }
    reserve(ref);
    const value = change(i),
      control = change(ref);
    rows.push({
      event_id: e.event_id,
      decision: bars[i].day,
      start: bars[i + 1].day,
      last: bars[i + width].day,
      control_start: bars[ref + 1].day,
      control_last: bars[ref + width].day,
      value,
      control,
      diff: value - control,
      abs_diff: Math.abs(value) - Math.abs(control),
    });
  }
  const n = rows.length;
  const mean = (k) => rows.reduce((sum, r) => sum + r[k], 0) / n;
  return {
    lag,
    rows,
    skipped,
    summary:
      n < 2
        ? null
        : {
            n,
            event: mean('value'),
            control: mean('control'),
            difference: mean('diff'),
            absolute_difference: mean('abs_diff'),
          },
  };
}
