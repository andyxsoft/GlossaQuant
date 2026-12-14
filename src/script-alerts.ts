import { aggregateMarketPeriod } from './aggregate-market-period';
import type { Candle, Dataset } from './data';
import type { MarketSelection } from './market-feed';
import { isCustomMarketPeriod, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, sourceMarketPeriod } from './market-periods';
import type { PineInputValue, PineResult, StrategyResult } from './pine';

type PlotComparison = 'crossesAbove' | 'crossesBelow' | 'above' | 'below';
type AlertFrequency = 'once' | 'repeating';

export type ScriptAlertCondition = { kind: 'plot'; plot: string; comparison: PlotComparison; threshold: number }
  | { kind: 'fills'; action: 'any' | 'entry' | 'exit' }
  | { kind: 'alertcondition'; conditionId: string; title: string }
  | { kind: 'alertCalls'; includeFills?: boolean };

export interface ScriptAlertCandidate {
  id: string;
  name: string;
  kind: 'indicator' | 'strategy';
  selection: MarketSelection;
  plots: string[];
  alertConditions?: { id: string; title: string }[];
  hasAlertCalls?: boolean;
}

export interface ScriptAlertDraft {
  scriptId: string;
  selection: MarketSelection;
  condition: ScriptAlertCondition;
  frequency: AlertFrequency;
  realtime?: boolean;
  expiresAt?: number | null;
}

export interface ScriptAlertInput {
  market: MarketSelection;
  scriptName: string;
  source: string;
  inputs: Record<string, PineInputValue>;
  condition: ScriptAlertCondition;
  frequency: AlertFrequency;
  realtime?: boolean;
  expiresAt?: number | null;
}

export interface DraftObservationOrigin {
  runId: string;
  draftId: string;
  draftRevision: number;
}

export interface ScriptAlertRule extends ScriptAlertInput {
  id: number;
  revision: number;
  status: 'active' | 'paused' | 'triggered' | 'expired';
  createdAt: number;
  updatedAt: number;
  lastBarTime?: number | null;
  historyFrom?: number | null;
  lastTriggeredAt?: number | null;
  draftOrigin?: DraftObservationOrigin;
}

export interface ScriptAlertEvent {
  id: number;
  ruleId: number;
  market: MarketSelection;
  scriptName: string;
  condition: ScriptAlertCondition;
  barTime: number;
  value?: number | null;
  fills?: string[];
  messages?: string[];
  triggeredAt: number;
  realtime?: boolean;
  draftOrigin?: DraftObservationOrigin;
}

export interface ScriptAlertSnapshot {
  rules: ScriptAlertRule[];
  events: ScriptAlertEvent[];
}

export interface ScriptAlertObservation {
  barTime: number;
  matched: boolean;
  value?: number;
  fills?: string[];
  messages?: string[];
}

export interface ScriptAlertCommit {
  id: number;
  revision: number;
  baseline: boolean;
  historyFrom: number;
  observations: ScriptAlertObservation[];
}

export type ScriptAlertMonitorState = 'idle' | 'watching' | 'unavailable';

interface MonitorOptions {
  list(): Promise<ScriptAlertSnapshot>;
  sample(selection: MarketSelection, from?: number): Promise<Candle[]>;
  commit(input: ScriptAlertCommit): Promise<{ rule: ScriptAlertRule | null; events: ScriptAlertEvent[] }>;
  run(dataset: Dataset, source: string, inputs: Record<string, PineInputValue>): Promise<PineResult>;
  onStatus(state: ScriptAlertMonitorState): void;
  onChange(): void;
}

const pollDelay = 15_000;
const warmupLimit = 720;
const reconnectAfter = 120_000;
const maximumNewBars = 12;
const maximumFills = 24;
const maximumAlertMessages = 24;
const maximumAlertMessageLength = 1_000;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isHistoryError = (error: unknown) => error === 'scriptAlertHistoryOriginMissing' || error === 'scriptAlertHistoryLimit';

export function alertPlots(result: PineResult) {
  return Object.entries(result.plots).flatMap(([name, plot]) =>
    !name.startsWith('__') && name.length <= 240 && plot.data.some(({ value }) => finite(value)) ? [name] : []);
}

function crossed(condition: PlotComparison, threshold: number, current: number, previous?: number) {
  switch (condition) {
    case 'above': return current > threshold;
    case 'below': return current < threshold;
    case 'crossesAbove': return previous !== undefined && previous <= threshold && current > threshold;
    case 'crossesBelow': return previous !== undefined && previous >= threshold && current < threshold;
  }
}

export function observePlotUpdate(barTime: number, value: number | undefined,
  condition: Extract<ScriptAlertCondition, { kind: 'plot' }>, previous?: number): ScriptAlertObservation {
  return { barTime, value, matched: finite(value) && crossed(condition.comparison, condition.threshold, value, previous) };
}

function strategyFills(strategy: StrategyResult, action: 'any' | 'entry' | 'exit') {
  const byTime = new Map<number, string[]>();
  const seenEntries = new Set<string>();

  function add(time: number, kind: 'entry' | 'exit', name: string, price: number) {
    if (!finite(time) || !finite(price)) return;
    const list = byTime.get(time) ?? [];
    if (list.length >= maximumFills) return;
    const order = name.replace(/\p{Cc}/gu, ' ').trim().slice(0, 100);
    list.push(`${kind} ${order ? `${order} @ ` : ''}${price}`);
    byTime.set(time, list);
  }

  if (action !== 'exit') {
    for (const trade of [...strategy.openTrades, ...strategy.closedTrades]) {
      const key = JSON.stringify([trade.id, trade.entryTime]);
      if (seenEntries.has(key)) continue;
      seenEntries.add(key);
      add(trade.entryTime, 'entry', trade.entryId, trade.entryPrice);
    }
  }
  if (action !== 'entry') {
    for (const trade of strategy.closedTrades) add(trade.exitTime, 'exit', trade.exitId || trade.entryId, trade.exitPrice);
  }
  return byTime;
}

export function observeScriptAlert(candles: readonly Candle[], result: PineResult, condition: ScriptAlertCondition,
  after: number, priorUpdate?: { value?: number }) {
  if (condition.kind !== 'plot') {
    const fillAction = condition.kind === 'fills' ? condition.action : condition.kind === 'alertCalls' && condition.includeFills ? 'any' : undefined;
    if (fillAction && !result.strategy) throw new Error('The script did not return strategy results');
    const fills = fillAction && result.strategy ? strategyFills(result.strategy, fillAction) : undefined;
    const messages = new Map<number, string[]>();
    for (const event of result.alertEvents ?? []) {
      if (event.time <= after) continue;
      const matches = condition.kind === 'alertCalls' && event.type === 'alert'
        || condition.kind === 'alertcondition' && event.type === 'alertcondition' && event.conditionId === condition.conditionId;
      if (!matches) continue;
      const atClose = messages.get(event.time) ?? [];
      if (atClose.length >= maximumAlertMessages) continue;
      atClose.push(event.message.replaceAll('\0', '').slice(0, maximumAlertMessageLength).replace(/[\uD800-\uDBFF]$/u, ''));
      messages.set(event.time, atClose);
    }
    return candles.filter(({ time }) => time > after).map(({ time }): ScriptAlertObservation => {
      const orders = fills?.get(time);
      const payload = messages.get(time);
      return { barTime: time, matched: Boolean(orders?.length || payload?.length), fills: orders, messages: payload };
    });
  }
  const points = result.plots[condition.plot]?.data;
  if (!points) throw new Error('The script did not return the selected plot');
  const values = new Map(points.flatMap(({ time, value }) => finite(value) ? [[Math.floor(time / 1000), value] as const] : []));
  return candles.flatMap(({ time }, index): ScriptAlertObservation[] => {
    if (time <= after) return [];
    const value = values.get(time);
    const previous = priorUpdate ? priorUpdate.value : values.get(candles[index - 1]?.time);
    return [observePlotUpdate(time, value, condition, previous)];
  });
}

export function alertDataset(market: MarketSelection, source: Candle[]): Dataset {
  const candles = isCustomMarketPeriod(market.period) ? aggregateMarketPeriod(market.symbol, market.period).snapshot(source).candles : source;
  return { name: market.symbol, candles, interval: marketPeriodSeconds(market.period), hasVolume: true,
    pineTimeframe: marketPeriodTimeframe(market.period), cadenceLabel: marketPeriodLabel(market.period),
    marketTradeSessions: market.tradeSessions };
}

export function createScriptAlertMonitor(options: MonitorOptions) {
  const initialized = new Map<number, { revision: number; checkedAt: number }>();
  let pending = false;
  let requested = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function poll() {
    const rules = (await options.list()).rules.filter((rule) => rule.status === 'active' && !rule.realtime);
    const activeIds = new Set(rules.map(({ id }) => id));
    for (const id of initialized.keys()) if (!activeIds.has(id)) initialized.delete(id);
    if (!rules.length) { options.onStatus('idle'); return; }

    const groups = new Map<string, { market: MarketSelection; rules: ScriptAlertRule[] }>();
    for (const rule of rules) {
      const market = { ...rule.market, period: sourceMarketPeriod(rule.market.period) };
      const key = `${market.symbol}:${market.period}:${market.tradeSessions ?? 'intraday'}`;
      const group = groups.get(key) ?? { market, rules: [] };
      group.rules.push(rule);
      groups.set(key, group);
    }

    let incomplete = false;
    let updated = false;
    for (const group of groups.values()) {
      const anchors = group.rules.flatMap(({ historyFrom }) => historyFrom == null ? [] : [historyFrom]);
      const oldest = anchors.length ? Math.min(...anchors) : undefined;
      let common: Candle[] | undefined;
      try { common = await options.sample(group.market, oldest); }
      catch (error) {
        incomplete = true;
        if (!isHistoryError(error)) continue;
      }
      const samples = new Map<number | undefined, Promise<Candle[]>>();
      const runs = new Map<string, Promise<PineResult>>();
      for (const rule of group.rules) {
        try {
          const anchor = rule.historyFrom ?? undefined;
          let source = common;
          if (!source) {
            if (anchor === oldest) continue;
            let sample = samples.get(anchor);
            if (!sample) {
              sample = options.sample(group.market, anchor);
              samples.set(anchor, sample);
            }
            source = await sample;
          }
          const sample = anchor == null ? source.slice(-warmupLimit) : source.filter(({ time }) => time >= anchor);
          if (anchor != null && sample[0]?.time !== anchor) throw new Error('Missing alert history origin');
          const dataset = alertDataset(rule.market, sample);
          const barTime = dataset.candles.at(-1)?.time;
          if (barTime === undefined || dataset.candles.length < 2) throw new Error('Insufficient confirmed bars');
          const historyFrom = sample[0].time;
          const checkedAt = Date.now();
          const previous = initialized.get(rule.id);
          const since = rule.lastBarTime ?? 0;
          const next = dataset.candles.findIndex(({ time }) => time > since);
          const baseline = previous?.revision !== rule.revision || checkedAt - previous.checkedAt > reconnectAfter
            || !since || (next >= 0 && dataset.candles.length - next > maximumNewBars);
          if (!baseline && next === -1) {
            initialized.set(rule.id, { revision: rule.revision, checkedAt });
            continue;
          }
          const observations: ScriptAlertObservation[] = [];
          if (baseline) observations.push({ barTime, matched: false });
          else for (let index = next; index < dataset.candles.length; index++) {
            // Evaluate each close as it was observable at the time, even after a short polling gap.
            const prefix = dataset.candles.slice(0, index + 1);
            const runKey = JSON.stringify([rule.market.period, historyFrom, prefix.at(-1)?.time, rule.source, rule.inputs]);
            let running = runs.get(runKey);
            if (!running) {
              running = options.run({ ...dataset, candles: prefix }, rule.source, rule.inputs);
              runs.set(runKey, running);
            }
            observations.push(...observeScriptAlert(prefix, await running, rule.condition, prefix.at(-2)?.time ?? since));
          }
          const result = await options.commit({ id: rule.id, revision: rule.revision, baseline, historyFrom, observations });
          if (result.rule || result.events.length) updated = true;
          if (result.rule?.status === 'active' && result.rule.revision === rule.revision) {
            initialized.set(rule.id, { revision: rule.revision, checkedAt });
          }
        } catch { incomplete = true; }
      }
    }
    if (updated) options.onChange();
    options.onStatus(incomplete ? 'unavailable' : 'watching');
  }

  async function refresh() {
    clearTimeout(timer);
    if (pending) { requested = true; return; }
    pending = true;
    try { await poll(); }
    catch { options.onStatus('unavailable'); }
    finally {
      pending = false;
      if (requested) { requested = false; void refresh(); }
      else timer = setTimeout(() => { void refresh(); }, pollDelay);
    }
  }

  return { refresh: () => { void refresh(); } };
}
