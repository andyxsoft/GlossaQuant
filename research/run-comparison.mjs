import { buildBacktestPerformance } from '../src/backtest-performance.ts';

const finite = (value) => Number.isFinite(value) ? value : null;
const text = (value) => typeof value === 'string' && value.trim() ? value : null;
const boolean = (value) => typeof value === 'boolean' ? value : null;
const count = (value) => Array.isArray(value) ? value.length : null;
const closeEnough = (left, right) => left === right
  || Math.abs(left - right) <= 1e-6 + 1e-10 * Math.max(Math.abs(left), Math.abs(right));

const sampleFields = ['data_hash', 'symbol', 'period', 'policy', 'time_basis', 'trade_sessions'];
const tradeFields = {
  entries: ['time', 'price', 'size'],
  exits: ['time', 'price', 'size', 'entry_time', 'entry_price', 'commission', 'profit'],
  open_trades: ['time', 'price', 'size', 'commission'],
};

function currencyCode(value) {
  const code = text(value)?.trim().toUpperCase();
  return code && /^[A-Z][A-Z0-9]{2,7}$/.test(code) && code !== 'NONE' && code !== 'UNKNOWN'
    ? code : null;
}

function tradeSessions(snapshot) {
  const recorded = snapshot.dataset?.marketTradeSessions;
  if (recorded === 'all' || recorded === 'intraday') return recorded;
  if (/^longport\/all-sessions\/(no-adjust|forward-adjust)\/v1$/.test(snapshot.policy ?? '')) return 'all';
  if (/^longport\/intraday\/(no-adjust|forward-adjust)\/v1$/.test(snapshot.policy ?? '')) return 'intraday';
  return null;
}

function sampleTimes(snapshot, scoringWindow) {
  const candles = snapshot.dataset?.candles;
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const times = candles.map(bar => bar?.time);
  if (!times.every((time, index) => Number.isSafeInteger(time) && (!index || time > times[index - 1]))) return null;
  return scoringWindow ? times.filter(time => time >= scoringWindow.from && time <= scoringWindow.through) : times;
}

function sideSummary(run, snapshot, times) {
  return {
    run_id: text(run.run_id) ?? text(run.id),
    snapshot_id: text(snapshot.snapshot_id) ?? text(snapshot.id) ?? text(run.snapshot_id),
    name: text(run.name),
    engine: text(run.engine),
    strategy_kind: text(run.strategy_kind),
    source_hash: text(run.source_hash),
    data_hash: text(snapshot.data_hash),
    currency: currencyCode(run.result?.strategy?.currency),
    symbol: text(snapshot.symbol),
    period: text(snapshot.period),
    policy: text(snapshot.policy),
    time_basis: text(snapshot.time_basis),
    ...(snapshot.price_basis === 'forward' ? { price_basis: 'forward', price_basis_as_of: snapshot.price_basis_as_of } : {}),
    trade_sessions: tradeSessions(snapshot),
    bars: times?.length ?? null,
    first_time: times?.[0] ?? null,
    last_time: times?.at(-1) ?? null,
    ...(text(run.draft_id) ? { draft_id: run.draft_id } : {}),
    ...(Number.isSafeInteger(run.draft_revision) && run.draft_revision > 0 ? { draft_revision: run.draft_revision } : {}),
    ...(text(run.base_run_id) ? { base_run_id: run.base_run_id } : {}),
  };
}

function executionSettings(run) {
  const strategy = run.result?.strategy ?? {};
  const warmup = strategy.warmupBars ?? run.warmup_bars;
  return {
    engine: text(run.engine),
    strategy_kind: text(run.strategy_kind),
    initial_capital: finite(strategy.initialCapital),
    commission_type: text(strategy.commissionType),
    commission_value: finite(strategy.commissionValue),
    slippage: finite(strategy.slippage),
    process_orders_on_close: boolean(strategy.processOrdersOnClose),
    calc_on_order_fills: boolean(strategy.calcOnOrderFills),
    warmup_bars: Number.isSafeInteger(warmup) && warmup >= 0 ? warmup : null,
  };
}

function effectiveInputs(run) {
  const inputs = new Map();
  const keep = (id, value) => {
    if (typeof id === 'string' && /^[a-z0-9_]{1,128}$/i.test(id)
      && (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value))) {
      inputs.set(id, value);
    }
  };
  for (const [id, value] of Object.entries(run.parameters ?? {})) keep(id, value);
  if (Array.isArray(run.result?.inputs)) {
    for (const input of run.result.inputs) keep(input?.id, input?.value);
  }
  return inputs;
}

function comparisonScope(baseline, candidate, left, right, hasSample) {
  const blockers = sampleFields
    .filter(field => left[field] !== right[field] || (field === 'data_hash' && left[field] === null))
    .map(field => `${field}_mismatch`);
  if (baseline.event_input?.event_hash!==candidate.event_input?.event_hash) blockers.push('event_input_mismatch');
  if (!hasSample) blockers.push('sample_unavailable');
  if ((baseline.evaluation || candidate.evaluation) && (left.first_time !== right.first_time || left.last_time !== right.last_time)) {
    blockers.push('scoring_window_mismatch');
  }
  const sameSample = blockers.length === 0;
  const sameCurrency = left.currency !== null && right.currency !== null ? left.currency === right.currency : null;
  if (sameCurrency === null) blockers.push('currency_unavailable');
  else if (!sameCurrency) blockers.push('currency_mismatch');

  const primary = executionSettings(baseline);
  const secondary = executionSettings(candidate);
  const changed = [];
  if(baseline.event_input?.mode!==candidate.event_input?.mode)
    changed.push({field:'entry_gate',baseline:baseline.event_input?.mode??null,candidate:candidate.event_input?.mode??null});
  const unavailable = [];
  const baseTick = finite(baseline.result?.strategy?.tickSize);
  const nextTick = finite(candidate.result?.strategy?.tickSize);
  if (baseTick !== null || nextTick !== null) {
    if (baseTick === null || nextTick === null) unavailable.push('tick_size');
    else if (baseTick !== nextTick) changed.push({ field: 'tick_size', baseline: baseTick, candidate: nextTick });
  }
  for (const [name, field, normalize] of [
    ['defaultQtyType', 'default_qty_type', text],
    ['defaultQtyValue', 'default_qty_value', finite],
    ['pineVersion', 'pine_version', finite],
    ['marginLong', 'margin_long', finite],
    ['marginShort', 'margin_short', finite],
  ]) {
    const original = normalize(baseline.result?.strategy?.[name]);
    const revised = normalize(candidate.result?.strategy?.[name]);
    if (original === null && revised === null) continue;
    if (original === null || revised === null) unavailable.push(field);
    else if (original !== revised) changed.push({ field, baseline: original, candidate: revised });
  }
  for (const [field, value] of Object.entries(primary)) {
    const other = secondary[field];
    if (value === null || other === null) unavailable.push(field);
    else if (value !== other) changed.push({ field, baseline: value, candidate: other });
  }
  const baselineInputs = effectiveInputs(baseline);
  const candidateInputs = effectiveInputs(candidate);
  const inputs = new Set([...baselineInputs.keys(), ...candidateInputs.keys()]);
  return {
    same_sample: sameSample,
    same_currency: sameCurrency,
    blockers,
    settings_changed: changed,
    settings_unavailable: unavailable,
    inputs_changed: [...inputs].filter(id => baselineInputs.get(id) !== candidateInputs.get(id)).sort(),
  };
}

function strategyMetrics(strategy = {}) {
  const initial = finite(strategy.initialCapital);
  const final = finite(strategy.finalEquity);
  const closed = count(strategy.closedTrades);
  const open = count(strategy.openTrades);
  return {
    initial_capital: initial,
    final_equity: final,
    realized_profit: finite(strategy.netProfit),
    net_profit: initial === null || final === null ? null : finite(final - initial),
    open_profit: finite(strategy.openProfit),
    max_drawdown: finite(strategy.maxDrawdown),
    max_drawdown_percent: finite(strategy.maxDrawdownPercent),
    max_close_drawdown_percent: finite(buildBacktestPerformance({ candles: [] }, strategy).maxCloseDrawdown),
    closed_trades: closed,
    open_trades: open,
    // An archived closed lot carries two legs. Multiple lots can come from one broker fill.
    fill_records: closed === null || open === null ? null : 2 * closed + open,
  };
}

function comparisonMetrics(baseline, candidate, comparable) {
  const left = strategyMetrics(baseline);
  const right = strategyMetrics(candidate);
  return Object.fromEntries(Object.entries(left).map(([field, value]) => {
    const other = right[field];
    return [field, {
      baseline: value,
      candidate: other,
      ...(comparable ? { delta: value === null || other === null ? null : finite(other - value) } : {}),
    }];
  }));
}

function observation(kind, index, field, time, baseline, candidate) {
  return { kind, index, field, time, baseline, candidate };
}

function compared(status, checked = 0, firstDifference = null) {
  return { status, checked, first_difference: firstDifference };
}

function numericalOrder(left, right) {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}

function groupEntryRecords(records) {
  const groups = [];
  for (const { time, price, size } of records) {
    if (price === null || size === null) return null;
    const previous = groups.at(-1);
    // Later partial exits can split one entry into several archive lots.
    if (previous?.time === time && previous.price === price && Math.sign(previous.size) === Math.sign(size)) {
      const total = finite(previous.size + size);
      if (total === null) return null;
      previous.size = total;
    } else {
      groups.push({ time, price, size });
    }
  }
  return groups;
}

function tradeRecords(strategy, kind, sample) {
  const { closedTrades, openTrades } = strategy;
  let trades;
  if (kind === 'entries') {
    if (!Array.isArray(closedTrades) || !Array.isArray(openTrades)) return null;
    trades = [...closedTrades, ...openTrades];
  } else {
    trades = kind === 'exits' ? closedTrades : openTrades;
    if (!Array.isArray(trades)) return null;
  }
  const exits = kind === 'exits';
  const records = [];
  for (const trade of trades) {
    if (!trade || typeof trade !== 'object') return null;
    const time = exits ? trade.exitTime : trade.entryTime;
    if (!sample.has(time)) return null;
    records.push({
      time,
      price: finite(exits ? trade.exitPrice : trade.entryPrice),
      size: finite(trade.size),
      entry_time: sample.has(trade.entryTime) ? trade.entryTime : null,
      entry_price: finite(trade.entryPrice),
      commission: finite(trade.commission),
      profit: finite(trade.profit),
    });
  }
  const fields = tradeFields[kind];
  records.sort((left, right) => {
    for (const field of fields) {
      const order = numericalOrder(left[field], right[field]);
      if (order) return order;
    }
    return 0;
  });
  return kind === 'entries' ? groupEntryRecords(records) : records;
}

function compareTrades(kind, baseline, candidate, sample, end) {
  const left = tradeRecords(baseline, kind, sample);
  const right = tradeRecords(candidate, kind, sample);
  if (!left || !right) return compared('unavailable');
  const open = kind === 'open_trades';
  const shared = Math.min(left.length, right.length);
  let complete = true;
  for (let index = 0; index < shared; index++) {
    const a = left[index];
    const b = right[index];
    for (const field of tradeFields[kind]) {
      const primary = a[field];
      const secondary = b[field];
      if (primary === null || secondary === null) {
        complete = false;
        continue;
      }
      const matches = field === 'time' || field === 'entry_time' ? primary === secondary : closeEnough(primary, secondary);
      if (!matches) {
        const outputField = open ? ({ time: 'entry_time', price: 'entry_price' }[field] ?? field) : field;
        const time = open ? end : Math.min(a.time, b.time);
        return compared('difference', index + 1, observation(kind, index, outputField, time, primary, secondary));
      }
    }
  }
  if (left.length !== right.length) {
    const time = open ? end : (left[shared] ?? right[shared]).time;
    return compared('difference', shared, observation(kind, shared, 'count', time, left.length, right.length));
  }
  return compared(complete ? 'matched' : 'unavailable', shared);
}

function equityByTime(points, sample) {
  const values = new Map();
  let complete = true;
  if (Array.isArray(points)) {
    for (const point of points) {
      if (!sample.has(point?.time)) {
        complete = false;
        continue;
      }
      const value = values.has(point.time) ? null : finite(point.value);
      if (value === null) complete = false;
      values.set(point.time, value);
    }
  }
  return {
    values,
    complete,
    evaluated: Array.from(values.values()).some(value => value !== null),
  };
}

function compareEquity(baseline, candidate, times, sample, includeSeries) {
  const left = equityByTime(baseline.equity, sample);
  const right = equityByTime(candidate.equity, sample);
  const evaluated = left.evaluated && right.evaluated;
  let complete = evaluated && left.complete && right.complete;
  let checked = 0;
  let difference = null;
  const equity = [];
  for (const [index, time] of times.entries()) {
    const a = left.values.get(time) ?? null;
    const b = right.values.get(time) ?? null;
    if (includeSeries) equity.push({ time, baseline: a, candidate: b });
    if (!evaluated || difference) continue;
    if (a === null || b === null) {
      complete = false;
      // Gaps in the archived curves leave this point unverified.
      continue;
    }
    checked++;
    if (!closeEnough(a, b)) difference = observation('equity', index, 'value', time, a, b);
  }
  return {
    check: compared(difference ? 'difference' : complete ? 'matched' : 'unavailable', checked, difference),
    equity: left.evaluated || right.evaluated ? equity : [],
  };
}

export function compareArchivedRuns({ baseline, candidate, baselineSnapshot, candidateSnapshot, includeSeries = false }) {
  const times = sampleTimes(baselineSnapshot, baseline.result?.strategy?.scoringWindow);
  const candidateTimes = sampleTimes(candidateSnapshot, candidate.result?.strategy?.scoringWindow);
  const left = sideSummary(baseline, baselineSnapshot, times);
  const right = sideSummary(candidate, candidateSnapshot, candidateTimes);
  const scope = comparisonScope(baseline, candidate, left, right, Boolean(times && candidateTimes));
  const comparable = scope.blockers.length === 0;
  const baselineStrategy = baseline.result?.strategy ?? {};
  const candidateStrategy = candidate.result?.strategy ?? {};
  const summary = {
    comparable,
    baseline: left,
    ...((baseline.event_input||candidate.event_input)&&{event_inputs:{baseline:baseline.event_input,candidate:candidate.event_input}}),
    candidate: right,
    scope,
    metrics: comparisonMetrics(baselineStrategy, candidateStrategy, comparable),
  };
  if (!comparable) return summary;

  const sample = new Set(times);
  const end = times.at(-1);
  const { check, equity } = compareEquity(baselineStrategy, candidateStrategy, times, sample, includeSeries);
  const comparisons = {
    entries: compareTrades('entries', baselineStrategy, candidateStrategy, sample, end),
    exits: compareTrades('exits', baselineStrategy, candidateStrategy, sample, end),
    open_trades: compareTrades('open_trades', baselineStrategy, candidateStrategy, sample, end),
    equity: check,
  };
  const firstDifference = Object.values(comparisons)
    .map(comparison => comparison.first_difference)
    .filter(Boolean)
    .sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))[0] ?? null;
  return { ...summary, comparisons, first_difference: firstDifference, ...(includeSeries ? { data: { equity } } : {}) };
}
