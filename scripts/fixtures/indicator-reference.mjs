// Array oracle for the deterministic hourly fixture (starts at 00:00 UTC).
// Compute extremes and pivot decisions from windows without Pine history operators.
export function indicatorReference(bars, rsi, helpers) {
  const { at, mean, sum, smooth } = helpers;
  const prices = bars.map(b => b.close);
  const volumes = bars.map(b => b.volume);
  const mid = bars.map(b => (b.high + b.low) / 2);
  const typical = bars.map(b => (b.high + b.low + b.close) / 3);
  const deltas = prices.map((price, i) => price - prices[i - 1]);
  const ema = (xs, n, start = 0) => smooth(xs, n, 2 / (n + 1), start);
  const twice = (xs, n, m, start) => ema(ema(xs, n, start), m, start + n - 1);
  const fast = ema(volumes, 12), slow = ema(volumes, 26);
  const net = twice(deltas, 25, 13, 1), gross = twice(deltas.map(Math.abs), 25, 13, 1);
  const avg = ema(prices, 13), jaw = smooth(mid, 13), smma = smooth(prices, 20);
  const dif = ema(typical, 10).map((v, i) => typical[i] - v);
  const dev = ema(dif.map(Math.abs), 10, 9);
  const wave = ema(dev.map((v, i) => dif[i] / (0.015 * v)), 21, 18);
  const extreme = (arr, i, n, op) => op(...at(arr, i, n));
  const hi = bars.map(b => b.high), lo = bars.map(b => b.low);
  const highs = (i, n) => extreme(hi, i, n, Math.max);
  const lows = (i, n) => extreme(lo, i, n, Math.min);
  const dist = prices.map((v, i) => 2 * v - highs(i, 10) - lows(i, 10));
  const range = prices.map((_, i) => highs(i, 10) - lows(i, 10));
  const numerator = twice(dist, 3, 3, 9), denominator = twice(range, 3, 3, 9);
  const dd2 = prices.map((v, i) => (100 * (v / extreme(prices, i, 14, Math.max) - 1)) ** 2);
  const bp = bars.map((b, i) => b.close - Math.min(b.low, prices[i - 1]));
  const tr = bars.map((b, i) => Math.max(b.high, prices[i - 1] ?? b.high) - Math.min(b.low, prices[i - 1] ?? b.low));
  const atr = smooth(tr, 10);
  const roc = [10, 15, 20, 30].map(n => prices.map((v, i) => 100 * (v / prices[i - n] - 1)));
  let x = 0, fisher = 0, positive = 1000, negative = 1000, trail;
  let upper, lower, peak, trough, gapTop, gapBottom, direction;
  let sar, rising, end, accel;
  return bars.map((b, i) => {
    const prev = bars[i - 1];
    if (i) {
      if (b.volume > prev.volume) positive *= b.close / prev.close;
      if (b.volume < prev.volume) negative *= b.close / prev.close;
      if (i === 1) {
        rising = b.close > prev.close;
        sar = rising ? prev.low : prev.high;
        end = rising ? b.high : b.low;
        accel = 0.02;
      }
      sar += accel * (end - sar);
      if (rising ? b.low < sar : b.high > sar) {
        sar = rising ? Math.max(b.high, end) : Math.min(b.low, end);
        rising = !rising;
        end = rising ? b.high : b.low;
        accel = 0.02;
      } else if (rising ? b.high > end : b.low < end) {
        end = rising ? b.high : b.low;
        accel = Math.min(0.2, accel + 0.02);
      }
      const previous = bars.slice(Math.max(i - 2, 0), i);
      sar = rising ? Math.min(sar, ...previous.map(c => c.low)) : Math.max(sar, ...previous.map(c => c.high));
    }
    if (i >= 8) {
      const min = extreme(mid, i, 9, Math.min), max = extreme(mid, i, 9, Math.max);
      x = Math.min(0.999, Math.max(-0.999, 0.67 * x + 0.66 * ((mid[i] - min) / (max - min) - 0.5)));
      fisher = Math.atanh(x) + fisher / 2;
    }
    if (i === 9) trail = b.close - atr[i];
    if (i > 9 && b.close !== trail) {
      const up = b.close > trail;
      const next = b.close + (up ? -atr[i] : atr[i]);
      trail = up && prev.close > trail ? Math.max(next, trail)
        : !up && prev.close < trail ? Math.min(next, trail) : next;
    }
    const start = i - i % 24;
    const period = a => a.slice(start, i + 1);
    const pivot = (highs(start - 1, 24) + lows(start - 1, 24) + prices[start - 1]) / 3;
    const avgPrice = sum(period(typical).map((p, j) => p * volumes[start + j])) / sum(period(volumes));
    const aroon = (values, value) => at(values, i, 15).lastIndexOf(value);
    const ratio = n => sum(at(bp, i, n)) / sum(at(tr, i, n));
    const regression = at(prices, i, 20);
    const slope = sum(regression.map((p, j) => (j - 9.5) * p)) / 665;
    const kst = sum(roc.map((xs, j) => (j + 1) * mean(at(xs, i, j === 3 ? 15 : 10))));
    let divergence = 0, gap = 0, broken = 0;
    const center = i - 5;
    const isPivot = (xs, max) => at(xs, i, 11).every((v, j) =>
      j === 5 || (max ? v < xs[center] : v > xs[center]));
    if (i >= 24) {
      if (isPivot(rsi, true)) {
        if (rsi[center] < rsi[peak] && hi[center] > hi[peak]) divergence = -1;
        peak = center;
      }
      if (isPivot(rsi, false)) {
        if (rsi[center] > rsi[trough] && lo[center] < lo[trough]) divergence = 1;
        trough = center;
      }
    }
    if (i >= 10) {
      if (b.close > upper) { broken = 1; upper = undefined; }
      if (b.close < lower) { broken = -1; lower = undefined; }
      if (isPivot(hi, true)) upper = hi[center];
      if (isPivot(lo, false)) lower = lo[center];
    }
    if (i >= 2) {
      if (b.low > hi[i - 2]) {
        gap = direction = 1;
        gapTop = b.low; gapBottom = hi[i - 2];
      } else if (b.high < lo[i - 2]) {
        gap = direction = -1;
        gapTop = lo[i - 2]; gapBottom = b.high;
      } else if (direction > 0 ? b.low <= gapBottom : b.high >= gapTop) {
        gapTop = gapBottom = undefined;
      }
    }
    return {
      vwap: ['VWAP', avgPrice], twap: ['TWAP', mean(period(typical))], 'pivot-standard': ['P', pivot],
      psar: ['SAR', sar], lsma: ['LSMA', mean(regression) + 9.5 * slope], smma: ['SMMA', smma[i]],
      'ma-ribbon': ['MA4', mean(at(prices, i, 60))], envelope: ['上轨', mean(regression) * 1.025],
      alligator: ['Jaw', jaw[i - 8]], 'bull-bear': ['BBP', 2 * (mid[i] - avg[i])],
      'aroon-osc': ['Aroon Osc', 100 * (aroon(hi, highs(i, 15)) - aroon(lo, lows(i, 15))) / 14],
      pvo: ['PVO %', 100 * (fast[i] / slow[i] - 1)], 'volume-index': ['PVI', positive],
      'net-volume': ['Net Volume', i ? Math.sign(deltas[i]) * b.volume : 0],
      tsi: ['TSI', 100 * net[i] / gross[i]], smi: ['SMI', 100 * numerator[i] / denominator[i]],
      ultimate: ['UO', 100 * (4 * ratio(7) + 2 * ratio(14) + ratio(28)) / 7],
      ulcer: ['Ulcer %', Math.sqrt(mean(at(dd2, i, 14)))], fisher: ['Fisher', fisher], kst: ['KST', kst],
      'rsi-divergence': ['Divergence', divergence], structure: ['Break', broken], fvg: ['FVG', gap],
      'ut-trail': ['ATR Trail', trail], wavetrend: ['WT1', wave[i]],
      'vix-fix': ['WVF %', 100 * (1 - b.low / extreme(prices, i, 22, Math.max))],
      extra: { NVI: negative, 'FVG High': gapTop, 'FVG Low': gapBottom, 'Swing High': upper, 'Swing Low': lower },
    };
  });
}
