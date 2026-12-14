// Shared by the chart indicator and its strategy. Interpolation keeps each
// exported Pine script self-contained, including inputs and plot titles.
export const kama = `length = input.int(10, "效率周期", minval=2)
fast = input.int(2, "快线周期", minval=1)
slow = input.int(30, "慢线周期", minval=2)
distance = math.abs(close - close[length])
path = math.sum(math.abs(ta.change(close)), length)
efficiency = path > 0 ? distance / path : 0.0
weight = math.pow(2.0 / (slow + 1) + efficiency * (2.0 / (fast + 1) - 2.0 / (slow + 1)), 2)
var float average = na
if bar_index >= length
    average := na(average) ? close : average + weight * (close - average)
plot(average, "KAMA", #5fdbc6, 2)`;

// Read the spans at the bar where they are visible, without projecting a
// future value back onto the chart or reading an unconfirmed trailing line.
export const ichimoku = `conversionLen = input.int(9, "转换线周期", minval=2)
baseLen = input.int(26, "基准线周期", minval=2)
spanLen = input.int(52, "云带 B 周期", minval=2)
shift = input.int(26, "云带位移", minval=1)
conversion = (ta.highest(high, conversionLen) + ta.lowest(low, conversionLen)) / 2
base = (ta.highest(high, baseLen) + ta.lowest(low, baseLen)) / 2
mid = (conversion + base) / 2
wide = (ta.highest(high, spanLen) + ta.lowest(low, spanLen)) / 2
spanA = mid[shift]
spanB = wide[shift]
plot(conversion, "Tenkan", #5fdbc6, 2)
plot(base, "Kijun", #f1b77c, 2)
a = plot(spanA, "Senkou A", #a5a0ff)
b = plot(spanB, "Senkou B", #fb8f92)
fill(a, b, color=spanA >= spanB ? color.new(#5fdbc6, 85) : color.new(#fb8f92, 85))`;

export const vortex = `length = input.int(14, "周期", minval=2)
movementUp = math.sum(math.abs(high - low[1]), length)
movementDown = math.sum(math.abs(low - high[1]), length)
ranges = math.sum(ta.tr(true), length)
positive = bar_index >= length and ranges > 0 ? movementUp / ranges : na
negative = bar_index >= length and ranges > 0 ? movementDown / ranges : na
plot(positive, "VI+", #5fdbc6, 2)
plot(negative, "VI-", #fb8f92, 2)`;

export const fractals = `radius = input.int(2, "左右确认根数", minval=1, maxval=50)
hi = ta.highest(high, radius)
lo = ta.lowest(low, radius)
peak = bar_index >= 2 * radius and high[radius] > hi and high[radius] > hi[radius + 1]
trough = bar_index >= 2 * radius and low[radius] < lo and low[radius] < lo[radius + 1]
var float resistance = na
var float support = na
if barstate.isconfirmed and peak
    resistance := high[radius]
if barstate.isconfirmed and trough
    support := low[radius]
plot(resistance, "分形上沿", #fb8f92, 2)
plot(support, "分形下沿", #5fdbc6, 2)`;

export const zScore = `length = input.int(20, "周期", minval=2)
basis = ta.sma(close, length)
sigma = ta.stdev(close, length)
z = sigma > 0 ? (close - basis) / sigma : na
plot(z, "Z-Score", #a5a0ff, 2)
hline(0, "0", color=#f1b77c)`;

// The percentile uses simple returns. Annualization by a positive constant
// has no effect on rank. A tied observation contributes half a rank.
export const hvRank = `length = input.int(20, "波动率周期", minval=2)
window = input.int(120, "排名窗口", minval=2, maxval=500)
valid = close > 0 and close[1] > 0
ret = valid ? close / close[1] - 1 : 0.0
sample = ta.stdev(ret, length, false)
sigma = math.sum(valid ? 1 : 0, length) == length ? sample : na
float percentile = na
if bar_index >= length + window - 1
    float rank = 1.0
    for i = 1 to window - 1
        rank += na(sigma[i]) ? na : sigma[i] < sigma ? 1.0 : sigma[i] == sigma ? 0.5 : 0.0
    percentile := na(sigma) ? na : rank * 100 / window
plot(percentile, "HV Rank %", #f1b77c, 2)`;

export const engulfing = `bull = close[1] < open[1] and close > open and open <= close[1] and close >= open[1]
bear = close[1] > open[1] and close < open and open >= close[1] and close <= open[1]
engulf = bull ? 1 : bear ? -1 : 0
plot(barstate.isconfirmed and bar_index >= 1 ? engulf : na, "吞没", bull ? #5fdbc6 : #fb8f92, style=plot.style_columns)`;

export const accumulation = `flow = high > low ? volume * (2 * close - high - low) / (high - low) : 0.0
ad = ta.cum(flow)`;

export const chaikin = `${accumulation}
fast = input.int(3, "快线周期", minval=1)
slow = input.int(10, "慢线周期", minval=2)
osc = ta.ema(ad, fast) - ta.ema(ad, slow)
plot(osc, "Chaikin", #5fdbc6, 2)
hline(0, "0", color=#f1b77c)`;
