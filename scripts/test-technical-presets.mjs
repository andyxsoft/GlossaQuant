import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { indicatorReference } from './fixtures/indicator-reference.mjs';
import { createServer } from 'vite';

const dataDir = await mkdtemp(join(tmpdir(), 'quant-catalog-'));
const server = await createServer({ configFile: false, cacheDir: join(dataDir, 'cache'),
  server: { middlewareMode: true, watch: null, hmr: false, ws: false } });
after(async () => {
  await server.close();
  await rm(dataDir, { recursive: true, force: true });
});
const load = file => server.ssrLoadModule('/src/' + file + '.ts');
const { technicalIndicators, technicalStrategies } = await load('technical-presets');
const { examples } = await load('examples');
const { presetEntries } = await load('script-library');
const { agentScriptMatch } = await load('agent-market');
const { executePine, inspectPineStrategy } = await load('pine-engine');
const { makeDemo } = await load('data');
const { alertPlots } = await load('script-alerts');
const { createPineScreenerScanner } = await load('pine-screener-model');
const { createResearchService } = await server.ssrLoadModule('/research/service.mjs');
const dispatch = createResearchService({ dataDir, executePine });
const dataset = makeDemo();
const bars = dataset.candles;
const prefix = { ...dataset, candles: bars.slice(0, 189) };
const flat = { ...dataset, candles: bars.slice(0, 155).map(b => ({ ...b, open: 10, high: 10, low: 10, close: 10, volume: 0 })) };
const near = (a, b, name) => assert(Math.abs(a - b) < 1e-6, `${name}: ${a} vs ${b}`);

test('every preset has multilingual summaries, matching offline PNG and correct reference type', async () => {
  const { presetGuides, presetReference, presetThumbnail } = await load('preset-guide');
  const { presetSummaries } = await load('locales/preset-summaries');
  const { legendScriptLabel } = await load('legend-labels');
  for (const preset of examples) {
    const [zh, en, help] = presetGuides[preset.id];
    assert(presetSummaries[preset.id]?.ja && presetSummaries[preset.id]?.ko, preset.id);
    assert(zh && en && legendScriptLabel(preset.name, preset.id).description, preset.id);
    const url = presetReference(preset);
    if (preset.sourceUrl) {
      assert.equal(url, preset.sourceUrl);
      assert.match(url, /^https:\/\/www\.tradingview\.com\/script\//);
    } else if (help) assert.match(url, /^https:\/\/www\.tradingview\.com\/support\/solutions\/\d+-[a-z0-9-]+\/$/);
    else assert.equal(url, undefined);
    assert(presetThumbnail(preset).includes('/catalog/' + preset.id + '.png'));
    const image = await readFile('readme/indicator-images/catalog/' + preset.id + '.png');
    assert.equal(image.toString('ascii', 1, 4), 'PNG');
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [480, 180]);
  }
});

test('stable IDs and aliases resolve to editable scripts', () => {
  assert.deepEqual(examples.slice(0, 2).map(p => p.id), ['example-0', 'example-1']);
  assert.equal(new Set(examples.map(p => p.id)).size, examples.length);
  assert.equal(new Set(examples.map(p => p.source)).size, examples.length);
  for (const [term, id] of [['BB', 'bollinger'], ['布林', 'bollinger'], ['Bollinger', 'bollinger'],
    ['超级趋势', 'supertrend'], ['ＫＤＪ', 'kdj'], ['ADX', 'dmi-adx'], ['布林带回归', 'bollinger-reversion'],
    ['BBP', 'bb-percent'], ['Bull Bear Power', 'bull-bear'], ['VWAP', 'vwap'], ['BOS', 'structure'], ['CHoCH', 'structure'], ['FVG', 'fvg'], ['PSAR', 'psar'],
    ['UT Bot', 'ut-trail'], ['WT', 'wavetrend'], ['NVI', 'volume-index'], ['HalfTrend', 'halftrend'],
    ['Ichimoku', 'ichimoku'], ['HV Rank', 'hv-rank'], ['孕线', 'engulfing'], ['吞没策略', 'engulfing-reversal']]) {
    const entry = presetEntries.find(x => x.id === 'preset:' + id);
    assert.equal(agentScriptMatch(entry, term), 'exact', term);
  }
});

test('every preset is discoverable by topic, identity, type and source', async () => {
  const { topicNames } = await load('examples');
  const { scriptTopics, scriptQuery } = await load('preset-search');
  for (const preset of examples) {
    const id = 'preset:' + preset.id;
    const entry = presetEntries.find(p => p.id === id);
    const topics = scriptTopics(id);
    assert.equal(topics[0], preset.category, id);
    assert.equal(topics.length, new Set(topics).size);
    for (const topic of topics) {
      assert(topicNames.includes(topic), topic);
      assert.notEqual(scriptQuery(topic)(entry), undefined, id);
    }
    assert.equal(scriptQuery(id)(entry), 0);
    assert.equal(scriptQuery(preset.name)(entry), 1);
    for (const alias of preset.aliases ?? []) assert.equal(scriptQuery(alias)(entry), 1, alias);
    assert.notEqual(scriptQuery(preset.kind)(entry), undefined);
    assert.equal(scriptQuery(preset.kind === 'indicator' ? '策略' : '指标')(entry), undefined);
    assert.notEqual(scriptQuery(preset.sourceUrl ? '社区' : '内置')(entry), undefined);
    assert.equal(scriptQuery(preset.sourceUrl ? 'builtin' : 'community')(entry), undefined);
  }
});

test('script lookup ranks exact names first and intersects author, purpose and type', async () => {
  const { scriptQuery } = await load('preset-search');
  const find = q => {
    const rank = scriptQuery(q);
    return presetEntries.flatMap(e => {
      const score = rank(e);
      const match = agentScriptMatch(e, q);
      assert.equal(match, score === undefined ? undefined : score === 0 ? 'id' : score === 1 ? 'exact' : 'partial');
      return score === undefined ? [] : [{ score, id: e.id.slice(7) }];
    }).sort((a, b) => a.score - b.score).map(e => e.id);
  };
  assert.deepEqual(find(' ＢＢ '), ['bollinger', 'bb-width', 'bb-percent', 'bollinger-reversion']);
  assert.deepEqual(find('bb 策略'), ['bollinger-reversion']);
  assert.equal(find('BBP')[0], 'bb-percent');
  assert.equal(find('RSI')[0], 'example-1');
  assert.deepEqual(find('RSI 背离'), ['rsi-divergence']);
  assert.deepEqual(find('rsi背离'), ['rsi-divergence']);
  assert.deepEqual(find('指标RSI背离'), ['rsi-divergence']);
  assert.deepEqual(find('放量突破策略'), ['volume-breakout']);
  assert(!presetEntries.some(e => agentScriptMatch(e, '量价') === 'exact'));
  assert.deepEqual(find('放量，突破 策略'), ['volume-breakout']);
  assert.deepEqual(find('量价 突破 strategy'), ['volume-breakout']);
  assert.deepEqual(find('community @EVERGET 风险'), ['chandelier-exit-everget']);
  assert.deepEqual(find('趋势 @everget').sort(), ['chandelier-exit-everget', 'halftrend']);
  assert.deepEqual(find('社区 突破 策略'), ['donchian-channel-rafaelpiccolo']);
  assert.deepEqual(find('rsi-2 mean reversion'), ['rsi-2-tomazetti']);
  assert.deepEqual(find('内置 @everget'), []);
  assert.deepEqual(find('RSI strategy 指标'), []);
  assert.deepEqual(find('不存在的用途'), []);
  assert.equal(find('').length, examples.length);
  const user = { id: 'local:my-strategy', name: 'BBI 组合', kind: 'strategy', author: 'wbburgin' };
  assert.equal(agentScriptMatch(user, 'BB'), undefined);
  assert.equal(agentScriptMatch(user, '@wbb 组合 策略'), 'partial');
  assert.equal(agentScriptMatch(user, 'ＢＢＩ 组合'), 'exact');
});

test('coverage table partitions the help directory and points only to shipped indicator IDs', async () => {
  const docs = await readFile('docs/indicators/tradingview-coverage.zh-CN.md', 'utf8');
  const indicators = examples.filter(p => p.kind === 'indicator');
  const ids = new Set(indicators.map(p => p.id));
  const covered = [...docs.matchAll(/(\d+) [^|\n]+? → `([\w-]+)`/g)];
  for (const [, , id] of covered) assert(ids.has(id), id);
  const pending = docs.split('### 剩余的')[1].split('下一批')[0].split('\n')
    .filter(row => /^\| [^|]+ \| \d+/.test(row)).flatMap(row => row.split('|')[3].trim().split('、').map(n => parseInt(n)));
  const excluded = docs.match(/排除序号为 ([^。]+)/)[1].split('、').flatMap(range => {
    const [a, b = a] = range.split('–').map(Number);
    return Array.from({ length: b - a + 1 }, (_, i) => i + a);
  });
  assert.deepEqual([covered.length, pending.length, excluded.length], [70, 55, 85]);
  assert.deepEqual([...excluded, ...covered.map(g => +g[1]), ...pending].sort((a, b) => a - b),
    Array.from({ length: 210 }, (_, i) => i + 1));
  const sample = [...docs.split('### 热门与精选')[1].matchAll(/\/script\/(\w{8})\//g)].map(m => m[1]);
  assert.equal(new Set(sample).size, 47);
  const community = indicators.filter(p => p.sourceUrl);
  assert(!community.some(p => sample.includes(p.sourceUrl.split('/script/')[1].slice(0, 8))));
  assert(docs.includes('增至 ' + indicators.length + '**'));
  assert(docs.includes('和 ' + community.length + ' 个作者版'));
  const catalog = await readFile('docs/indicators/README.zh-CN.md', 'utf8');
  assert(catalog.includes(indicators.length + ' 个指标、' + (examples.length - indicators.length) + ' 个策略'));
  const illustrated = new Set([...catalog.matchAll(/\/catalog\/([\w-]+)\.png/g)].map(match => match[1]));
  assert.deepEqual(illustrated, new Set(examples.map(p => p.id)));
});

// Independent calculation on ordinary arrays. Include both endpoints of each window.
const sum = a => a.reduce((total, v) => total + v, 0);
const mean = a => sum(a) / a.length;
const std = (a, correction = 0) => {
  const m = mean(a);
  return Math.sqrt(sum(a.map(v => (v - m) ** 2)) / (a.length - correction));
};
const wma = a => sum(a.map((v, i) => (i + 1) * v)) * 2 / (a.length * (a.length + 1));
const at = (a, i, n) => a.slice(i + 1 - n, i + 1);
function smooth(values, n, alpha = 1 / n, start = 0) {
  const output = [];
  for (let i = n - 1 + start; i < values.length; i++) {
    output[i] = i === n - 1 + start ? mean(at(values, i, n)) : output[i - 1] * (1 - alpha) + values[i] * alpha;
  }
  return output;
}

// Start each EMA at the first complete window of its input, including
// multi-pass averages. The price/volume arrays here never call Pine.
function signalReference(close, tr, change) {
  const ema = (xs, n, skip = 0) => smooth(xs, n, 2 / (n + 1), skip);
  const e20 = ema(close, 20), e20b = ema(e20, 20, 19), e20c = ema(e20b, 20, 38);
  const e12 = ema(close, 12), e26 = ema(close, 26);
  const triple = ema(ema(ema(close, 15), 15, 14), 15, 28);
  const weights = Array.from({ length: 20 }, (_, j) => Math.exp(-0.5 * ((j - 19 * 0.85) * 6 / 20) ** 2));
  const returns = close.map((v, i) => v / close[i - 1] - 1);
  const hv = returns.map((_, i) => std(at(returns, i, 20), 1));
  const vi = direction => bars.map((b, i) => Math.abs(direction > 0 ? b.high - bars[i - 1]?.low : b.low - bars[i - 1]?.high));
  const up = vi(1), down = vi(-1);
  const midpoint = (i, n) => {
    if (i < n - 1) return NaN;
    const w = at(bars, i, n);
    return (Math.max(...w.map(c => c.high)) + Math.min(...w.map(c => c.low))) / 2;
  };
  let total = 0, pvt = 0, kama, resistance, support;
  const ad = bars.map(b => total += b.volume * ((b.close - b.low) - (b.high - b.close)) / (b.high - b.low));
  const slow = ema(ad, 10), fast = ema(ad, 3);
  const force = ema(bars.map((b, i) => b.volume * change[i]), 13, 1);
  return bars.map((b, i) => {
    const prev = bars[i - 1] ?? {};
    const path = n => sum(at(change, i, n).map(Math.abs));
    if (i === 10) kama = b.close;
    if (i > 10) {
      const efficiency = Math.abs(b.close - close[i - 10]) / path(10);
      kama += (b.close - kama) * (efficiency * 2 / 3 + (1 - efficiency) * 2 / 31) ** 2;
    }
    if (i >= 4) {
      const pivot = bars[i - 2], others = at(bars, i, 5).filter(x => x !== pivot);
      if (others.every(x => x.high < pivot.high)) resistance = pivot.high;
      if (others.every(x => x.low > pivot.low)) support = pivot.low;
    }
    if (i) pvt += returns[i] * b.volume;
    const range = sum(at(tr, i, 14));
    const w = at(bars, i, 14);
    const spread = Math.max(...w.map(x => x.high)) - Math.min(...w.map(x => x.low));
    const prices = at(close, i, 20);
    const ranked = at(hv, i, 120).sort((a, b) => a - b);
    const rank = (ranked.indexOf(hv[i]) + ranked.lastIndexOf(hv[i])) / 2 + 1;
    const body = Math.abs(b.open - b.close);
    const lower = Math.min(b.open, b.close) - b.low, upper = b.high - Math.max(b.open, b.close);
    const engulf = prev.open > prev.close && b.close > b.open && b.close >= prev.open && b.open <= prev.close ? 1
      : prev.open < prev.close && b.close < b.open && b.close <= prev.open && b.open >= prev.close ? -1 : 0;
    const harami = body < Math.abs(prev.open - prev.close)
      && [b.open, b.close].every(x => x >= Math.min(prev.open, prev.close) && x <= Math.max(prev.open, prev.close));
    return {
      kama: ['KAMA', kama], alma: ['ALMA', sum(prices.map((p, j) => p * weights[j])) / sum(weights)],
      dema: ['DEMA', 2 * e20[i] - e20b[i]], tema: ['TEMA', 3 * e20[i] - 3 * e20b[i] + e20c[i]],
      ichimoku: ['Senkou B', midpoint(i - 26, 52)], vortex: ['VI+', sum(at(up, i, 14)) / range],
      chop: ['CHOP', 100 * Math.log10(range / spread) / Math.log10(14)],
      fractals: ['分形上沿', resistance], cmo: ['CMO', sum(at(change, i, 14)) / path(14) * 100],
      ppo: ['PPO %', 100 * (e12[i] / e26[i] - 1)], trix: ['TRIX %', 100 * (triple[i] / triple[i - 1] - 1)],
      bop: ['BOP', (b.close - b.open) / (b.high - b.low)],
      'hv-rank': ['HV Rank %', rank * 100 / 120], 'z-score': ['Z-Score', (b.close - mean(prices)) / std(prices)],
      engulfing: ['吞没', engulf], 'hammer-star': ['长影线', lower >= 2 * body && upper < body ? 1
        : upper >= 2 * body && lower < body && prev.close > close[i - 2] ? -1 : 0],
      'ad-line': ['A/D', ad[i]], chaikin: ['Chaikin', fast[i] - slow[i]], pvt: ['PVT', pvt], efi: ['EFI', force[i]],
      other: { Tenkan: midpoint(i, 9), Kijun: midpoint(i, 26), 'Senkou A': (midpoint(i - 26, 9) + midpoint(i - 26, 26)) / 2,
        'VI-': sum(at(down, i, 14)) / range, 分形下沿: support, 孕线: harami ? Math.sign(prev.open - prev.close) : 0 },
    };
  });
}

function reference() {
  const close = bars.map(b => b.close), volume = bars.map(b => b.volume);
  const typical = bars.map(b => (b.high + b.low + b.close) / 3);
  const mid = bars.map(b => (b.high + b.low) / 2);
  const change = close.map((v, i) => v - close[i - 1]);
  const gains = smooth(change.map(x => Math.max(0, x)), 14, 1 / 14, 1);
  const losses = smooth(change.map(x => Math.max(0, -x)), 14, 1 / 14, 1);
  const rsi = gains.map((v, i) => 100 * v / (v + losses[i]));
  const tr = bars.map((b, i) => Math.max(b.high, close[i - 1] ?? b.high) - Math.min(b.low, close[i - 1] ?? b.low));
  const indicators = indicatorReference(bars, rsi, { at, mean, sum, smooth });
  const signals = signalReference(close, tr, change);
  const up = bars.map((b, i) => b.high - bars[i - 1]?.high);
  const down = bars.map((b, i) => bars[i - 1]?.low - b.low);
  const dm = (a, b) => smooth(a.map((v, i) => v > 0 && v > b[i] ? v : 0), 14, 1 / 14, 1);
  const plus = dm(up, down), minus = dm(down, up);
  const adx = smooth(plus.map((p, i) => 100 * Math.abs(p - minus[i]) / (p + minus[i])), 14, 1 / 14, 14);
  const ema = smooth(close, 20, 2 / 21), atr = smooth(tr, 14), atr20 = smooth(tr, 20);
  const log = close.map((v, i) => Math.log(v / close[i - 1]));
  const hull = close.map((_, i) => 2 * wma(at(close, i, 10)) - wma(at(close, i, 20)));
  const flows = typical.map((v, i) => v * volume[i] * Math.sign(v - typical[i - 1]));
  let obv = 0, k = 50, d = 50;
  return bars.map((b, i) => {
    const recent = n => at(bars, i, n);
    const highs = n => recent(n).map(c => c.high);
    const high = n => Math.max(...highs(n)), low = n => Math.min(...recent(n).map(c => c.low));
    const position = n => 100 * (b.close - low(n)) / (high(n) - low(n));
    if (i >= 8) {
      k = (2 * k + position(9)) / 3;
      d = (2 * d + k) / 3;
    }
    if (i) obv += volume[i] * Math.sign(change[i]);
    const c = at(close, i, 20), v = at(volume, i, 20), r = at(rsi, i, 14), f = at(flows, i, 14);
    const prices = at(typical, i, 20), m = mean(prices);
    return {
      ...signals[i], ...indicators[i], other: { ...signals[i].other, ...indicators[i].extra },
      vol: ['Volume MA', mean(v)], drawdown: ['Drawdown %', 100 * (b.close / Math.max(...at(close, i, 60)) - 1)],
      bbi: ['BBI', mean([3, 6, 12, 24].map(n => mean(at(close, i, n))))],
      bias: ['BIAS %', 100 * (b.close - mean(c)) / mean(c)], mom: ['MOM', b.close - close[i - 10]],
      psy: ['PSY %', 100 * at(change, i, 12).filter(x => x > 0).length / 12],
      sma: ['SMA', mean(c)], ema: ['EMA', ema[i]], wma: ['WMA', wma(c)], hma: ['HMA', wma(at(hull, i, 4))],
      vwma: ['VWMA', sum(c.map((x, j) => x * v[j])) / sum(v)], 'dmi-adx': ['ADX', adx[i]],
      aroon: ['Aroon Up', 100 * highs(15).lastIndexOf(high(15)) / 14],
      donchian: ['中轨', (high(20) + low(20)) / 2], kdj: ['J', 3 * k - 2 * d], stochastic: ['%K', position(14)],
      'stoch-rsi': ['Stoch RSI', 100 * (rsi[i] - Math.min(...r)) / (Math.max(...r) - Math.min(...r))],
      cci: ['CCI', (typical[i] - m) / (0.015 * mean(prices.map(x => Math.abs(x - m))))],
      'williams-r': ['%R', position(14) - 100], roc: ['ROC %', 100 * (close[i] / close[i - 12] - 1)],
      awesome: ['AO', mean(at(mid, i, 5)) - mean(at(mid, i, 34))], atr: ['ATR', atr[i]],
      keltner: ['上轨', ema[i] + 1.5 * atr20[i]], 'bb-width': ['BBW %', 400 * std(c) / mean(c)],
      'bb-percent': ['%B', (b.close - mean(c)) / (4 * std(c)) + 0.5],
      hv: ['HV %', std(at(log, i, 20), 1) * Math.sqrt(252) * 100],
      obv: ['OBV', obv], cmf: ['CMF', sum(recent(20).map(x => x.volume * (2 * x.close - x.high - x.low) / (x.high - x.low))) / sum(v)],
      mfi: ['MFI', 100 * sum(f.map(x => Math.max(0, x))) / sum(f.map(Math.abs))],
      'volume-ratio': ['RVOL', volume[i] / mean(at(volume, i - 1, 20))],
    };
  });
}
const golden = reference();
for (const { id, source, minBars } of technicalIndicators) test('indicator ' + id, async () => {
  const result = await executePine({ dataset, source });
  const short = await executePine({ dataset: prefix, source });
  const key = golden.at(-1)[id][0];
  assert(alertPlots(result).includes(key));
  const data = result.plots[key].data;
  const first = ({ 'pivot-standard': 24, obv: 0, stochastic: 13, 'hammer-star': 0, pvt: 0,
    fractals: golden.findIndex(g => Number.isFinite(g.fractals[1])) })[id] ?? minBars - 1;
  assert.equal(data.findIndex(p => Number.isFinite(p.value)), first);
  for (let i = first; i < bars.length; i++) near(data[i].value, golden[i][id][1], id + ' at ' + i);
  const extras = { 'volume-index': ['NVI'], fvg: ['FVG High', 'FVG Low'], structure: ['Swing High', 'Swing Low'],
    ichimoku: ['Tenkan', 'Kijun', 'Senkou A'], fractals: ['分形下沿'], vortex: ['VI-'], engulfing: ['孕线'] };
  for (const label of extras[id] ?? []) {
    result.plots[label].data.forEach(({ value }, i) => {
      if (i < minBars - 1 && (id === 'vortex' || id === 'engulfing')) return;
      const expected = golden[i].other[label];
      if (Number.isFinite(expected)) near(value, expected, label + ' at ' + i);
      else assert(Number.isNaN(value), label + ' at ' + i);
    });
  }
  for (const name of alertPlots(result)) assert.deepEqual(short.plots[name].data, result.plots[name].data.slice(0, prefix.candles.length));
  const flatValue = (await executePine({ dataset: flat, source })).plots[key].data.at(-1).value;
  if (['vwap', 'pvo', 'tsi', 'smi', 'ultimate', 'wavetrend', 'vwma', 'cmf', 'mfi', 'volume-ratio', 'bb-percent', 'williams-r', 'stoch-rsi',
    'chop', 'vortex', 'fractals', 'cmo', 'bop', 'z-score'].includes(id)) assert(Number.isNaN(flatValue));
  else if (id === 'hv-rank') near(flatValue, 60.5 / 120 * 100, 'average rank for 120 ties');
  else if (['kdj', 'stochastic'].includes(id)) assert.equal(flatValue, 50);
  else assert(Number.isFinite(flatValue));
});

test('fractals require a strict extreme and two closed bars on the right', async () => {
  const { source } = technicalIndicators.find(p => p.id === 'fractals');
  const sample = { ...flat, candles: [11, 13, 15, 12, 14].map((high, i) => ({ ...flat.candles[i], high, low: 20 - high })) };
  const preview = await executePine({ source, dataset: sample, preview: true });
  const confirmed = await executePine({ source, dataset: sample, confirmedBars: true });
  const tie = { ...sample, candles: sample.candles.map((c, i) => i === 4 ? { ...c, high: 15, low: 5 } : c) };
  const tied = await executePine({ source, dataset: tie });
  for (const [name, value] of [['分形上沿', 15], ['分形下沿', 5]]) {
    for (const result of [preview, tied]) assert(result.plots[name].data.every(p => Number.isNaN(p.value)));
    assert.deepEqual(confirmed.plots[name].data.map(p => p.value), [NaN, NaN, NaN, NaN, value]);
  }
});

test('a nonpositive close invalidates the rank until both windows have recovered', async () => {
  const { source } = technicalIndicators.find(p => p.id === 'hv-rank');
  const sample = { ...dataset, candles: bars.map((b, i) => i === 149 ? { ...b, low: 0, close: 0 } : b) };
  const { plots } = await executePine({ source, dataset: sample });
  const data = plots['HV Rank %'].data;
  near(data[148].value, golden[148]['hv-rank'][1], 'prior rank');
  assert(data.slice(149, 289).every(p => Number.isNaN(p.value)));
  near(data[289].value, golden[289]['hv-rank'][1], 'first recovered rank');
});

test('engulfing is confirmed at close, with a fill at the next open and no lookahead', async () => {
  const sample = { ...dataset, candles: [[10, 9], [9, 11], [12, 8], [7, 7]].map(([open, close], i) =>
    ({ ...bars[i], open, close, high: Math.max(open, close), low: Math.min(open, close) })) };
  const { source } = technicalIndicators.find(p => p.id === 'engulfing');
  const strategy = technicalStrategies.find(p => p.id === 'engulfing-reversal');
  const pair = { ...sample, candles: sample.candles.slice(0, 2) };
  const partial = await executePine({ source, dataset: pair, preview: true });
  assert(Number.isNaN(partial.plots['吞没'].data.at(-1).value));
  const result = await executePine({ source, dataset: sample });
  assert.deepEqual(result.plots['吞没'].data.map(p => p.value), [NaN, 1, -1, 0]);
  const waiting = await executePine({ source: strategy.source, dataset: pair });
  assert.equal(waiting.strategy.openTrades.length + waiting.strategy.closedTrades.length, 0);
  const { strategy: filled } = await executePine({ source: strategy.source, dataset: sample });
  assert.equal(filled.closedTrades.length, 1);
  const [trade] = filled.closedTrades;
  assert.deepEqual([trade.entryTime, trade.entryPrice, trade.exitTime, trade.exitPrice], [bars[2].time, 12, bars[3].time, 7]);
});

// Verify the actual fill sequence against the independent indicator arrays.
// The last bar can emit an order but has no subsequent open to fill it.
function signalTrades(id, minBars, side) {
  const trades = [];
  let position = 0;
  for (let i = minBars - 1; i < bars.length - 1; i++) {
    const g = golden[i], prev = golden[i - 1];
    const close = bars[i].close, last = bars[i - 1].close;
    const cross = (a, b) => a > 0 && b <= 0 ? 1 : a < 0 && b >= 0 ? -1 : 0;
    const { Tenkan, Kijun, 'Senkou A': spanA } = g.other;
    const above = close > Math.max(spanA, g.ichimoku[1], Kijun);
    const below = close < Math.min(spanA, g.ichimoku[1], Kijun);
    const entries = {
      'bbi-cross': cross(close - g.bbi[1], last - prev.bbi[1]),
      'bias-reversion': g.bias[1] < -3 ? 1 : g.bias[1] > 3 ? -1 : 0,
      'mom-cross': cross(g.mom[1], prev.mom[1]),
      'psy-reversal': prev.psy[1] <= 25 && g.psy[1] > 25 && g.psy[1] < 50 ? 1
        : prev.psy[1] >= 75 && g.psy[1] < 75 && g.psy[1] > 50 ? -1 : 0,
      'kama-cross': cross(close - g.kama[1], last - prev.kama[1]),
      'ichimoku-trend': above && Tenkan > Kijun ? 1 : below && Tenkan < Kijun ? -1 : 0,
      'vortex-cross': cross(g.vortex[1] - g.other['VI-'], prev.vortex[1] - prev.other['VI-']),
      'fractal-breakout': close > g.fractals[1] && last <= prev.fractals[1] ? 1
        : close < g.other.分形下沿 && last >= prev.other.分形下沿 ? -1 : 0,
      'hv-regime': g['hv-rank'][1] < 20 ? 1 : g['hv-rank'][1] > 80 ? -1 : 0,
      'z-reversion': g['z-score'][1] < -2 ? 1 : g['z-score'][1] > 2 ? -1 : 0,
      'engulfing-reversal': g.engulfing[1],
      'chaikin-cross': cross(g.chaikin[1], prev.chaikin[1]),
    };
    const entry = entries[id];
    if (entry === undefined) return;
    const exit = ({
      'bias-reversion': position * (close - g.sma[1]) >= 0,
      'psy-reversal': position * (g.psy[1] - 50) >= 0,
      'ichimoku-trend': position * (close - Kijun) <= 0,
      'hv-regime': position * (g['hv-rank'][1] - 50) >= 0,
      'z-reversion': position * (close - g.sma[1]) >= 0,
    })[id] ?? entry === -position;
    const time = bars[i + 1].time;
    if (position && exit) {
      trades.at(-1).exit = time;
      position = 0;
    }
    if (!position && entry && (side === '双向' || side === (entry > 0 ? '仅做多' : '仅做空'))) {
      trades.push({ direction: entry, entry: time, exit: undefined });
      position = entry;
    }
  }
  return trades;
}

for (const preset of technicalStrategies) test('strategy ' + preset.id, async () => {
  const { source, minBars } = preset;
  const direction = inspectPineStrategy(source).inputs.find(i => i.title === '交易方向');
  assert.equal(direction.defaultValue, '仅做多');
  const neutral = (await executePine({ dataset: flat, source })).strategy;
  assert.equal(neutral.openTrades.length + neutral.closedTrades.length, 0);
  for (const side of ['仅做多', '仅做空', '双向']) {
    const inputs = { [direction.id]: side };
    const { strategy } = await executePine({ dataset, source, inputs });
    const trades = strategy.closedTrades;
    const expected = signalTrades(preset.id, minBars, side);
    if (expected) assert.deepEqual([...trades, ...strategy.openTrades].map(t =>
      ({ direction: Math.sign(t.size), entry: t.entryTime, exit: t.exitTime })), expected, side);
    assert(trades.length > 0);
    assert.equal(strategy.processOrdersOnClose, false);
    assert.equal(strategy.initialCapital, 10000);
    assert.equal(strategy.commissionValue, 0.1);
    assert.deepEqual(new Set([...trades, ...strategy.openTrades].map(t => Math.sign(t.size))),
      new Set(side === '双向' ? [1, -1] : [side === '仅做多' ? 1 : -1]));
    for (const t of trades) {
      assert(t.entryTime >= bars[minBars].time && t.exitTime > t.entryTime);
      assert.equal(t.entryPrice, bars.find(b => b.time === t.entryTime).open);
      assert.equal(t.exitPrice, bars.find(b => b.time === t.exitTime).open);
      near(t.commission, Math.abs(t.size) * (t.entryPrice + t.exitPrice) * 0.001, 'commission');
    }
    const partial = (await executePine({ dataset: prefix, source, inputs })).strategy;
    assert.deepEqual(partial.closedTrades, trades.filter(t => t.exitTime <= prefix.candles.at(-1).time));
  }
});

for (const preset of technicalIndicators.filter(p => p.volume)) test('volume screening ' + preset.id, async () => {
  const scan = createPineScreenerScanner({
    load: async name => ({ source: 'cache', dataset: { ...dataset, name, demo: false, hasVolume: name === 'AAPL.US' } }),
    calculate: (dataset, script) => executePine({ dataset, source: script.source }),
  });
  const result = await scan({ symbols: [{ symbol: 'AAPL.US' }, { symbol: 'MSFT.US' }], period: '1h',
    refresh: false, script: { ...preset, requiresVolume: preset.volume } }, new AbortController().signal);
  assert.deepEqual(result.rows.map(r => r.status), ['ok', 'noData']);
  const [name, expected] = golden.at(-1)[preset.id];
  near(result.rows[0].values['plot:' + name], expected, name);
});

test('project templates use the same source and fills in a frozen run', async () => {
  const { snapshot_id } = await dispatch('freeze_current', { dataset });
  for (const { name, source } of technicalStrategies) {
    const draft = await dispatch('create_draft', { name, source });
    const run = await dispatch('run_draft_backtest', { snapshot_id, draft_id: draft.draft_id, revision: draft.revision });
    const stored = await dispatch('get_stored_run', { run_id: run.run_id });
    assert.equal(stored.pine_source, source);
    const chart = (await executePine({ dataset, source })).strategy;
    assert.deepEqual(stored.result.strategy.closedTrades, chart.closedTrades);
    assert.equal(stored.result.strategy.finalEquity, chart.finalEquity);
  }
});

test('VWAP and TWAP reset at the chosen date boundary and pivots use only the preceding period', async () => {
  const sample = [10, 20, 30, 40, 50, 60].map((price, i) => ({
    time: Date.UTC(2026, 11, 31, 22 + i * 2) / 1000,
    open: price, high: price + 1, low: price - 1, close: price, volume: [3, 0, 1, 3, 2, 1][i],
  }));
  async function series(id, plot, inputs = {}, daily = false) {
    const { source } = technicalIndicators.find(p => p.id === id);
    const candles = daily ? sample.map((v, i) => ({ ...v, time: Date.UTC(2026, 11, 30 + i) / 1000 })) : sample;
    const data = { ...dataset, interval: daily ? 86400 : 7200, candles };
    const result = await executePine({ dataset: data, inputs, source });
    return result.plots[plot].data.map(p => p.value);
  }
  assert.deepEqual((await series('vwap', 'VWAP')).slice(0, 4), [10, NaN, 30, 37.5]);
  assert.deepEqual((await series('twap', 'TWAP')).slice(0, 4), [10, 20, 25, 30]);
  assert.deepEqual((await series('vwap', 'VWAP', { in_1: 'America/New_York' })).slice(0, 5), [10, 10, 15, 180 / 7, 50]);
  assert.deepEqual((await series('twap', 'TWAP', {}, true)).slice(0, 4), [10, 15, 30, 35]);
  assert.deepEqual(await series('pivot-standard', 'P'), [NaN, 10, 10, 10, 10, 10]);
  assert.deepEqual(await series('pivot-standard', 'R2'), [NaN, 12, 12, 12, 12, 12]);
});

test('confirmed structure, gap and RSI signals stay absent on a forming bar', async () => {
  for (const [id, key] of [['structure', 'Break'], ['fvg', 'FVG'], ['rsi-divergence', 'Divergence']]) {
    const { source } = technicalIndicators.find(p => p.id === id);
    const { plots } = await executePine({ dataset, source, confirmedBars: true });
    for (const sign of [1, -1]) {
      const index = plots[key].data.findIndex(p => p.value === sign);
      assert(index > 0, id);
      const through = { ...dataset, candles: bars.slice(0, index + 1) };
      const forming = await executePine({ dataset: through, source, preview: true });
      assert(Number.isNaN(forming.plots[key].data.at(-1).value), id);
      const closed = await executePine({ dataset: through, source, confirmedBars: true });
      assert.deepEqual(closed.plots[key].data, plots[key].data.slice(0, index + 1));
    }
  }
});
