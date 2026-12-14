import type { Candle } from './data';

// Closed grammar. Never evaluate user code in the monitor process. Extra statements,
// inputs, offsets or conditional plots must go through the regular isolated runner.
const declaration = /^indicator\(\s*"[^"\\\n]+"\s*(?:,\s*overlay\s*=\s*(?:true|false)\s*)?\)$/;
const plot = /^plot\(\s*ta\.(sma|ema|rsi)\(\s*close\s*,\s*([1-9]\d{0,3})\s*\)\s*,\s*(?:title\s*=\s*)?"([^"\\\n]+)"(?:\s*,\s*color\s*=\s*#[\da-fA-F]{6})?(?:\s*,\s*linewidth\s*=\s*[1-4])?\s*\)$/;

// Match PineTS output rounding. Keep unrounded recursive state in the prefix.
function precision(value: number) {
  return Math.abs(value) * 1e10 < 2 ** 53 ? Math.round(value * 1e10) / 1e10 : value;
}

function meanPrefix(bars: readonly Candle[], period: number) {
  // Compensated accumulation avoids turning near-equal prices into a crossing.
  let sum = 0, correction = 0;
  for (let i = bars.length - period + 1; i < bars.length; i++) {
    const price = bars[i].close;
    const next = sum + price;
    correction += Math.abs(sum) >= Math.abs(price) ? sum - next + price : price - next + sum;
    sum = next;
  }
  return (close: number) => {
    const total = sum + close;
    const error = Math.abs(sum) >= Math.abs(close) ? sum - total + close : close - total + sum;
    return precision((total + (correction + error)) / period);
  };
}

function exponentialPrefix(bars: readonly Candle[], period: number) {
  let seed = 0;
  for (let i = 0; i < period; i++) seed += bars[i].close;
  let prior = seed / period;
  const alpha = 2 / (period + 1);
  for (let i = period; i < bars.length; i++) prior = bars[i].close * alpha + prior * (1 - alpha);
  return (close: number) => precision(close * alpha + prior * (1 - alpha));
}

function strengthPrefix(bars: readonly Candle[], period: number) {
  let gains = 0, losses = 0;
  for (let i = 1; i < bars.length; i++) {
    const change = bars[i].close - bars[i - 1].close;
    gains += Math.max(change, 0);
    losses += Math.max(-change, 0);
    if (i >= period) {
      gains = gains / period * (period - 1);
      losses = losses / period * (period - 1);
    }
  }
  const prior = bars[bars.length - 1].close;
  return (close: number) => {
    const gain = (gains + Math.max(close - prior, 0)) / period;
    const loss = (losses + Math.max(prior - close, 0)) / period;
    return precision(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
  };
}

// The caller owns one immutable confirmed prefix. Each tick replaces the same
// final observation. A change to the prefix or source requires a new evaluator.
export function prepareLivePlot(bars: readonly Candle[], source: string) {
  const lines = source.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length !== 3 || !/^\/\/@version\s*=\s*[56]$/.test(lines[0]) || !declaration.test(lines[1])) return;
  const match = plot.exec(lines[2]);
  if (!match) return;
  const [, kind, length, name] = match;
  const period = Number(length);
  if (bars.length < period + Number(kind === 'rsi') || bars.some(bar => !Number.isFinite(bar.close))) return;
  const build = kind === 'sma' ? meanPrefix : kind === 'ema' ? exponentialPrefix : strengthPrefix;
  return { name, value: build(bars, period) };
}
