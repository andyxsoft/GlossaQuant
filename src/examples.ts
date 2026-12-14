import { technicalIndicators, technicalStrategies } from './technical-presets';
import { communityPresets } from './community-presets';

export interface Preset {
  id: string;
  name: string;
  kind: 'indicator' | 'strategy';
  source: string;
  author?: string;
  sourceUrl?: string;
  volume?: true;
  minBars?: number;
  license?: string;
  hint?: string;
  category?: string;
  aliases?: readonly string[];
  description?: string;
  anchor?: { time: string; price: string };
}

const supertrend = `atrLength = input.int(10, "ATR 周期", minval=1)
factor = input.float(3.0, "ATR 倍数", minval=0.1, step=0.1)
[trend, direction] = ta.supertrend(factor, atrLength)
bull = direction < 0
plot(bull ? trend : na, "上涨趋势", #5fdbc6, 2, plot.style_linebr)
plot(bull ? na : trend, "下跌趋势", #fb8f92, 2, plot.style_linebr)
buy = ta.crossunder(direction, 0)
sell = ta.crossover(direction, 0)
plotshape(buy, "转为上涨", shape.triangleup, location.belowbar, color=#5fdbc6, size=size.tiny)
plotshape(sell, "转为下跌", shape.triangledown, location.abovebar, color=#fb8f92, size=size.tiny)`;

// Append the direction input after the original inputs to keep saved parameter IDs stable.
const trendOrders = `tradeSide = input.string("仅做多", "交易方向", options=["仅做多", "仅做空", "双向"])
if buy
    if tradeSide == "仅做空"
        strategy.close("Short")
    else
        strategy.entry("Long", strategy.long)
if sell
    if tradeSide == "仅做多"
        strategy.close("Long")
    else
        strategy.entry("Short", strategy.short)`;

export const examples: readonly Preset[] = [
  {
    id: 'example-0', category: '均线', minBars: 50, aliases: ['EMA 交叉', 'EMA Cross', '双均线'],
    name: '均线交叉',
    kind: 'indicator',
    source: `//@version=6
indicator("EMA Cross", overlay=true)

fastLength = input.int(20, "快线周期", minval=1)
slowLength = input.int(50, "慢线周期", minval=1)
fast = ta.ema(close, fastLength)
slow = ta.ema(close, slowLength)

plot(fast, "EMA 快线", color=#a5a0ff, linewidth=2)
plot(slow, "EMA 慢线", color=#f1b77c, linewidth=2)
plotshape(ta.crossover(fast, slow), "向上交叉", shape.triangleup, location.belowbar, color=#5fdbc6, size=size.tiny)
plotshape(ta.crossunder(fast, slow), "向下交叉", shape.triangledown, location.abovebar, color=#fb8f92, size=size.tiny)`,
  },
  {
    id: 'example-1', category: '动量', minBars: 15, aliases: ['RSI', '相对强弱指数', 'Relative Strength Index'],
    name: '相对强弱 RSI',
    kind: 'indicator',
    source: `//@version=6
indicator("Relative Strength", overlay=false)

length = input.int(14, "周期", minval=1)
plot(ta.rsi(close, length), "RSI", color=#b1a7ff, linewidth=2)
hline(70, "70", color=#655796, linestyle=hline.style_dashed)
hline(30, "30", color=#655796, linestyle=hline.style_dashed)`,
  },
  {
    id: 'macd', category: '动量', minBars: 34, aliases: ['MACD', '平滑异同移动平均线', 'DIF', 'DEA'],
    name: 'MACD 柱图',
    kind: 'indicator',
    source: `//@version=6
indicator("MACD Histogram", overlay=false)

[macd, signal, histogram] = ta.macd(close, 12, 26, 9)
plot(histogram, "柱体", histogram >= 0 ? #48a99e : #e87980, style=plot.style_histogram)
plot(macd, "MACD", #a5a0ff)
plot(signal, "信号线", #f1b77c)`,
  },
  {
    id: 'bollinger', category: '波动', minBars: 20, aliases: ['布林', 'BB', 'BOLL', 'Bollinger', 'Bollinger Bands'],
    name: '布林带',
    kind: 'indicator',
    source: `//@version=6
indicator("Bollinger Bands", overlay=true)

[center, upper, lower] = ta.bb(close, 20, 2.0)
plot(center, "中轨", #f1b77c)
top = plot(upper, "上轨", #a5a0ff)
bottom = plot(lower, "下轨", #a5a0ff)
fill(top, bottom, color.new(#a5a0ff, 88), title="通道")`,
  },
  {
    id: 'supertrend', category: '趋势', minBars: 11, aliases: ['超级趋势', '超級趨勢'],
    name: 'Supertrend',
    kind: 'indicator',
    source: `//@version=6
indicator("Supertrend", overlay=true)
${supertrend}`,
  },
  {
    id: 'ema-strategy', category: '趋势', minBars: 51, aliases: ['均线交叉', 'EMA 交叉', 'EMA Cross', 'EMA Cross Backtest'],
    name: '均线交叉回测',
    kind: 'strategy',
    source: `//@version=6
strategy("EMA Cross Backtest", overlay=true, initial_capital=10000, currency=currency.USD,
    default_qty_type=strategy.percent_of_equity, default_qty_value=20,
    commission_type=strategy.commission.percent, commission_value=0.1)

fast = ta.ema(close, input.int(20, "快线周期", minval=1))
slow = ta.ema(close, input.int(50, "慢线周期", minval=1))
buy = ta.crossover(fast, slow)
sell = ta.crossunder(fast, slow)
plot(fast, "EMA 快线", color=#a5a0ff, linewidth=2)
plot(slow, "EMA 慢线", color=#f1b77c, linewidth=2)
plotshape(buy, "向上交叉", shape.triangleup, location.belowbar, color=#5fdbc6, size=size.tiny)
plotshape(sell, "向下交叉", shape.triangledown, location.abovebar, color=#fb8f92, size=size.tiny)
${trendOrders}`,
  },
  {
    id: 'supertrend-strategy', category: '趋势', minBars: 11, aliases: ['超级趋势', '超級趨勢', '超级趋势策略', 'Supertrend', 'Supertrend Backtest'],
    name: 'Supertrend 回测',
    kind: 'strategy',
    source: `//@version=6
strategy("Supertrend Backtest", overlay=true, initial_capital=10000, currency=currency.USD,
    default_qty_type=strategy.percent_of_equity, default_qty_value=20,
    commission_type=strategy.commission.percent, commission_value=0.1)
${supertrend}
${trendOrders}`,
  },
  {
    id: 'sma-validation', category: '趋势', minBars: 27, aliases: ['SMA 交叉', 'SMA Crossover'],
    name: 'SMA 交叉复验',
    kind: 'strategy',
    source: `//@version=6
strategy("SMA Crossover Verification", overlay=false, initial_capital=10000,
    commission_type=strategy.commission.percent, commission_value=0.1)

fast = ta.sma(close, input.int(12, "Fast length", minval=2))
slow = ta.sma(close, input.int(26, "Slow length", minval=3))
enter = ta.crossover(fast, slow) and strategy.position_size == 0
exit = ta.crossunder(fast, slow) and strategy.position_size > 0
if enter
    strategy.entry("Long", strategy.long, qty=1)
if exit
    strategy.close("Long")
plot(enter ? 1 : exit ? -1 : 0, "Decision")`,
  },
  ...technicalIndicators,
  ...technicalStrategies,
  ...communityPresets,
];

const keywords = new Map(examples.map(({ id, aliases, category }) =>
  [`preset:${id}`, [...(aliases ?? []), ...(category ? [category] : [])]]));

export function presetKeywords(scriptId: string): readonly string[] {
  return keywords.get(scriptId) ?? [];
}

// Only known short codes need token boundaries. "BB" can occur inside BBI or an author's name.
const shortCodes = new Set(examples.flatMap(p => (p.aliases ?? [])
  .map(a => a.toLowerCase()).filter(a => /^[a-z]{2,3}$/.test(a))));

export function matchesScriptTerms(content: string, terms: readonly string[]) {
  return terms.every(term => shortCodes.has(term)
    ? content.split(/[^a-z0-9]+/).includes(term)
    : content.includes(term));
}
