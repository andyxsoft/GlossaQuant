// Choose an explicit timezone on intraday bars, also for offline files. Daily and
// coarser bars have nominal dates stamped at UTC midnight in the workbench.
const period = `anchor = input.string("自动", "重置周期", options=["自动", "日", "月", "年"])
intradayZone = input.string("UTC", "日内日期分界时区", options=["UTC", "America/New_York", "Asia/Shanghai", "Asia/Hong_Kong", "Asia/Singapore"])
zone = timeframe.isintraday ? intradayZone : "UTC"
y = year(time, zone)
m = y * 100 + month(time, zone)
d = m * 100 + dayofmonth(time, zone)
autoKey = timeframe.isintraday ? d : timeframe.isdaily ? m : y
bucket = anchor == "日" ? d : anchor == "月" ? m : anchor == "年" ? y : autoKey
reset = bar_index == 0 or bucket != bucket[1]`;

export function periodAverage(weighted: boolean) {
  return `${period}
weight = ${weighted ? 'math.max(0, nz(volume, 0))' : '1.0'}
var float total = 0.0
var float amount = 0.0
total := (reset ? 0.0 : total) + weight
amount := (reset ? 0.0 : amount) + hlc3 * weight
plot(total > 0 ? amount / total : na, "${weighted ? 'VWAP' : 'TWAP'}", #f1b77c, 2)`;
}

export const pivots = `${period}
var float hi = na
var float lo = na
var float p = na
var float r1 = na
var float s1 = na
var float span = na
if reset and bar_index > 0
    p := (hi + lo + close[1]) / 3
    r1 := 2 * p - lo
    s1 := 2 * p - hi
    span := hi - lo
hi := reset ? high : math.max(hi, high)
lo := reset ? low : math.min(lo, low)
plot(p, "P", #f1b77c, 2, plot.style_stepline)
plot(r1, "R1", #fb8f92, style=plot.style_stepline)
plot(s1, "S1", #5fdbc6, style=plot.style_stepline)
plot(p + span, "R2", #c76c70, style=plot.style_stepline)
plot(p - span, "S2", #459e90, style=plot.style_stepline)`;

// Each level can break only once. A wick through a still intact level
// counts as a sweep when the close returns inside. No backdated marks.
export const structure = `radius = input.int(5, "左右确认根数", minval=1, maxval=50)
hi = ta.highest(high, radius)
lo = ta.lowest(low, radius)
ready = bar_index >= 2 * radius and barstate.isconfirmed
peak = ready and high[radius] > hi and high[radius] > hi[radius + 1]
trough = ready and low[radius] < lo and low[radius] < lo[radius + 1]
var float top = na
var float bottom = na
var int side = 0
up = ready and not na(top) and close > top
down = ready and not na(bottom) and close < bottom
sweepHigh = ready and not na(top) and high > top and close < top
sweepLow = ready and not na(bottom) and low < bottom and close > bottom
plotshape(up and side >= 0, "BOS Up", shape.triangleup, location.belowbar, #5fdbc6, text="BOS", textcolor=#5fdbc6, size=size.tiny)
plotshape(down and side <= 0, "BOS Down", shape.triangledown, location.abovebar, #fb8f92, text="BOS", textcolor=#fb8f92, size=size.tiny)
plotshape(up and side < 0, "CHoCH Up", shape.triangleup, location.belowbar, #5fdbc6, text="CH", textcolor=#5fdbc6, size=size.tiny)
plotshape(down and side > 0, "CHoCH Down", shape.triangledown, location.abovebar, #fb8f92, text="CH", textcolor=#fb8f92, size=size.tiny)
plotshape(sweepHigh, "Sweep High", shape.xcross, location.abovebar, #f1b77c, size=size.tiny)
plotshape(sweepLow, "Sweep Low", shape.xcross, location.belowbar, #f1b77c, size=size.tiny)
plot(ready ? (up ? 1 : down ? -1 : 0) : na, "Break", display=display.none)
if up
    side := 1
    top := na
if down
    side := -1
    bottom := na
if peak
    top := high[radius]
if trough
    bottom := low[radius]
plot(top, "Swing High", #fb8f92, 2, plot.style_linebr)
plot(bottom, "Swing Low", #5fdbc6, 2, plot.style_linebr)`;

export const divergence = `length = input.int(14, "RSI 周期", minval=2)
radius = input.int(5, "左右确认根数", minval=1, maxval=50)
osc = ta.rsi(close, length)
hi = ta.highest(osc, radius)
lo = ta.lowest(osc, radius)
value = osc[radius]
ready = barstate.isconfirmed and bar_index >= length + 2 * radius
peak = ready and value > hi and value > hi[radius + 1]
trough = ready and value < lo and value < lo[radius + 1]
var float peakValue = na
var float peakPrice = na
var float lowValue = na
var float lowPrice = na
bull = trough and value > lowValue and low[radius] < lowPrice
bear = peak and value < peakValue and high[radius] > peakPrice
if peak
    peakValue := value
    peakPrice := high[radius]
if trough
    lowValue := value
    lowPrice := low[radius]
plot(osc, "RSI", #a5a0ff, 2)
plot(ready ? (bull ? 1 : bear ? -1 : 0) : na, "Divergence", display=display.none)
plotshape(bull ? osc : na, "Bullish", shape.triangleup, location.absolute, #5fdbc6, size=size.small)
plotshape(bear ? osc : na, "Bearish", shape.triangledown, location.absolute, #fb8f92, size=size.small)
hline(70, "70", color=#fb8f92)
hline(30, "30", color=#5fdbc6)`;

export const gap = `minimum = input.float(0.0, "最小缺口（价格）", minval=0.0)
var float upper = na
var float lower = na
var int side = 0
ready = barstate.isconfirmed and bar_index >= 2
bull = ready and low - high[2] > minimum
bear = ready and low[2] - high > minimum
if bull or bear
    side := bull ? 1 : -1
    upper := bull ? low : low[2]
    lower := bull ? high[2] : high
else if ready and ((side == 1 and low <= lower) or (side == -1 and high >= upper))
    side := 0
    upper := na
    lower := na
shade = side == 1 ? #5fdbc6 : #fb8f92
a = plot(upper, "FVG High", shade, style=plot.style_circles)
b = plot(lower, "FVG Low", shade, style=plot.style_circles)
fill(a, b, color=color.new(shade, 82), fillgaps=false)
plot(ready ? (bull ? 1 : bear ? -1 : 0) : na, "FVG", display=display.none)`;

export const trail = `// Independent close-only study. Reference: QuantNomad, UT Bot Alerts (Yo_adriiiiaan / HPotter)
// https://www.tradingview.com/script/n8ss8BID-UT-Bot-Alerts/
length = input.int(10, "ATR 周期", minval=1)
factor = input.float(1.0, "ATR 倍数", minval=0.1, step=0.1)
width = factor * ta.atr(length)
var float stop = na
if not na(width)
    if na(stop)
        stop := close - width
    else if close > stop
        stop := close[1] > stop ? math.max(stop, close - width) : close - width
    else if close < stop
        stop := close[1] < stop ? math.min(stop, close + width) : close + width
rise = ta.crossover(close, stop)
fall = ta.crossunder(close, stop)
plot(stop, "ATR Trail", close >= stop ? #5fdbc6 : #fb8f92, 2)
plotshape(barstate.isconfirmed and rise, "Up", shape.triangleup, location.belowbar, #5fdbc6, size=size.tiny)
plotshape(barstate.isconfirmed and fall, "Down", shape.triangledown, location.abovebar, #fb8f92, size=size.tiny)`;

export const wave = `// Independent oscillator. Reference: LazyBear, WaveTrend
// https://www.tradingview.com/script/2KE8wTuF-Indicator-WaveTrend-Oscillator-WT/
length = input.int(10, "通道周期", minval=2)
avg = input.int(21, "平滑周期", minval=2)
signal = input.int(4, "信号周期", minval=1)
basis = ta.ema(hlc3, length)
distance = hlc3 - basis
deviation = ta.ema(math.abs(distance), length)
normalized = deviation > 0 ? distance / (0.015 * deviation) : na
wave = ta.ema(normalized, avg)
trigger = ta.sma(wave, signal)
plot(wave, "WT1", #5fdbc6, 2)
plot(trigger, "WT2", #fb8f92)
plot(wave - trigger, "WT Spread", #a5a0ff, style=plot.style_histogram)
hline(60, "60", color=#fb8f92)
hline(-60, "-60", color=#5fdbc6)`;
