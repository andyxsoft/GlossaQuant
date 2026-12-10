import { marketSelection, supportsFullMarketSession, type MarketSelection } from './market-feed';

export type ChartLinkKind = 'symbol' | 'period';
export type ChartLinkGroup = 'A' | 'B' | 'C' | 'D';
export type ChartLinkSlot = 0 | 1 | 2 | 3;
export type ChartLinkGroups = Record<ChartLinkKind, (ChartLinkGroup | null)[]>;

export const chartLinkGroups = ['A', 'B', 'C', 'D'] as const;
const slots = [0, 1, 2, 3] as const;
type AllLinks = Record<ChartLinkKind, boolean>;

export function readChartLinkGroups(value: unknown): ChartLinkGroups {
  const saved = value && typeof value === 'object' ? value as Partial<Record<ChartLinkKind, unknown>> : {};
  const lane = (input: unknown) => slots.map((slot) => {
    const group: unknown = Array.isArray(input) ? input[slot] : null;
    return chartLinkGroups.find((known) => known === group) ?? null;
  });
  return { symbol: lane(saved.symbol), period: lane(saved.period) };
}

function sharesGroup(groups: ChartLinkGroups, kind: ChartLinkKind, source: ChartLinkSlot, target: ChartLinkSlot) {
  const group = groups[kind][source];
  return group != null && groups[kind][target] === group;
}

export function selectionWithChartLinks(
  target: MarketSelection, symbolSource?: MarketSelection, periodSource?: MarketSelection, shareSessions = false,
): MarketSelection {
  if (!symbolSource && !periodSource) return target;
  const symbol = symbolSource?.symbol ?? target.symbol;
  const tradeSessions = shareSessions ? symbolSource?.tradeSessions ?? target.tradeSessions : target.tradeSessions;
  const period = periodSource?.period ?? target.period;
  if (symbol === 'DEMO') return { symbol, period: period === '5m' ? '5m' : '1h' };
  return marketSelection(symbol, period, tradeSessions);
}

export function resolveChartLinks(
  selections: readonly MarketSelection[], visible: readonly ChartLinkSlot[], groups: ChartLinkGroups, all: AllLinks,
) {
  function donor(kind: ChartLinkKind, target: ChartLinkSlot) {
    if (all[kind]) return selections[0];
    const source = visible.find((slot) => sharesGroup(groups, kind, slot, target));
    return source !== undefined && source !== target ? selections[source] : undefined;
  }
  return slots.map((slot) => slot === 0 ? selections[0]
    : selectionWithChartLinks(selections[slot], donor('symbol', slot), donor('period', slot), all.symbol));
}

export function changeLinkedSelection(
  selections: readonly MarketSelection[], source: ChartLinkSlot, next: MarketSelection, groups: ChartLinkGroups, all: AllLinks,
) {
  const previous = selections[source];
  const sessionChanged = all.symbol && supportsFullMarketSession(previous) && supportsFullMarketSession(next)
    && (previous.tradeSessions ?? 'intraday') !== (next.tradeSessions ?? 'intraday');
  const symbolChanged = previous.symbol !== next.symbol || sessionChanged;
  const periodChanged = previous.period !== next.period;
  return slots.map((target) => {
    if (target === source) return next;
    const symbol = symbolChanged && (all.symbol || sharesGroup(groups, 'symbol', source, target));
    const period = periodChanged && (all.period || sharesGroup(groups, 'period', source, target));
    return selectionWithChartLinks(selections[target], symbol ? next : undefined, period ? next : undefined, all.symbol);
  });
}
