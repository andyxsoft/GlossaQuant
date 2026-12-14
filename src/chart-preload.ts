import type { MarketPeriod, MarketSelection } from './market-feed';

// Keep prediction local to this window. Recently visited symbols beat
// generic defaults, and all candidates inherit the current session rule.
export function preloadCandidates(
  active: MarketSelection,
  recent: readonly MarketSelection[],
  select: (symbol: string, period: MarketPeriod) => MarketSelection,
) {
  const periods: MarketPeriod[] = ['5m', '15m', '1h', '1m', '1D'];
  const result: MarketSelection[] = [];
  const seen = new Set([active.symbol + ':' + active.period]);
  function add(symbol: string, period: MarketPeriod) {
    const id = symbol + ':' + period;
    if (seen.has(id) || result.length >= 6) return;
    seen.add(id);
    result.push(select(symbol, period));
  }
  for (const period of [...new Set(recent.map(item => item.period))].slice(0, 2)) add(active.symbol, period);
  for (const symbol of [...new Set(recent.map(item => item.symbol))].slice(0, 3)) add(symbol, active.period);
  for (const period of periods) add(active.symbol, period);
  return result;
}
