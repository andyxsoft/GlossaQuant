import type { Preset } from './examples';
import { accumulation, chaikin, engulfing, fractals, hvRank, ichimoku, kama, vortex, zScore } from './technical-formulas';

// Each entry expands to a standalone, editable Pine script. Keep inputs in source
// order so the IDs used by saved charts and by the research runtime agree.
type Definition = Pick<Preset, 'id' | 'name' | 'volume'> & {
  category: string;
  aliases: string[];
  description: string;
  minBars: number;
};

function indicator(meta: Definition, body: string, overlay = false): Preset {
  return { ...meta, kind: 'indicator', source: `//@version=6
indicator("${meta.name}", overlay=${overlay})
// ${meta.description}
${body}` };
}

const length20 = 'length = input.int(20, "周期", minval=2)';
const length14 = 'length = input.int(14, "周期", minval=2)';
const obv = 'obv = ta.cum(math.sign(nz(ta.change(close), 0)) * volume)';
const kdj = `length = input.int(9, "周期", minval=2)
hh = ta.highest(high, length)
ll = ta.lowest(low, length)
rsv = hh == ll ? 50.0 : 100 * (close - ll) / (hh - ll)
var float k = 50.0
var float d = 50.0
if bar_index >= length - 1
    k := (2 * k + rsv) / 3
    d := (2 * d + k) / 3`;
const keltner = `${length20}
mult = input.float(1.5, "ATR 倍数", minval=0.1, step=0.1)
basis = ta.ema(close, length)
width = ta.atr(length) * mult
upper = basis + width
lower = basis - width`;
const channel = `plot(basis, "中轨", #f1b77c)
plot(upper, "上轨", #5fdbc6)
plot(lower, "下轨", #fb8f92)`;
const bollinger = `${length20}
mult = input.float(2.0, "标准差倍数", minval=0.1, step=0.1)
[basis, upper, lower] = ta.bb(close, length, mult)`;
const dmi = `${length14}
smoothing = input.int(14, "ADX 平滑", minval=2)
[plus, minus, adx] = ta.dmi(length, smoothing)`;
const cci = `${length20}
value = ta.cci(hlc3, length)`;
const volumeRatio = `volLength = input.int(20, "均量周期", minval=2)
avgVolume = ta.sma(volume, volLength)[1]
ratio = avgVolume > 0 ? volume / avgVolume : na`;
const bbi = `shortMA = ta.sma(close, 3)
mediumMA = ta.sma(close, 6)
longMA = ta.sma(close, 12)
baseMA = ta.sma(close, 24)
line = (shortMA + mediumMA + longMA + baseMA) / 4
plot(line, "BBI", #f1b77c, 2)`;
const bias = `${length20}
avg = ta.sma(close, length)
value = avg != 0 ? (close / avg - 1) * 100 : na
plot(value, "BIAS %", #a5a0ff, 2)
hline(0, "0", color=#f1b77c)`;
const momentum = `length = input.int(10, "周期", minval=1)
value = close - close[length]
plot(value, "MOM", #5fdbc6, 2)
hline(0, "0", color=#f1b77c)`;
const psy = `length = input.int(12, "周期", minval=2)
upBars = math.sum(close > close[1] ? 1 : 0, length)
value = bar_index >= length ? 100 * upBars / length : na
plot(value, "PSY %", #a5a0ff, 2)
hline(50, "50", color=#f1b77c)`;

export const technicalIndicators: readonly Preset[] = [
  indicator({
    id: 'sma', name: 'SMA 简单均线', category: '均线', aliases: ['MA', 'Simple Moving Average', '简单移动平均线'],
    minBars: 20, description: '取最近 20 根收盘价的算术平均值。',
  }, `${length20}
plot(ta.sma(close, length), "SMA", #a5a0ff, 2)`, true),
  indicator({
    id: 'ema', name: 'EMA 指数均线', category: '均线', aliases: ['Exponential Moving Average', '指数移动平均线'],
    minBars: 20, description: '用指数平滑提高近期收盘价的权重。',
  }, `${length20}
plot(ta.ema(close, length), "EMA", #a5a0ff, 2)`, true),
  indicator({
    id: 'wma', name: 'WMA 加权均线', category: '均线', aliases: ['Weighted Moving Average'],
    minBars: 20, description: '给最近的收盘价更高的线性权重。',
  }, `${length20}
plot(ta.wma(close, length), "WMA", #f1b77c, 2)`, true),
  indicator({
    id: 'hma', name: 'HMA 赫尔均线', category: '均线', aliases: ['Hull Moving Average'],
    minBars: 23, description: '组合不同周期的加权均线以减少滞后。',
  }, `${length20}
plot(ta.hma(close, length), "HMA", #5fdbc6, 2)`, true),
  indicator({
    id: 'vwma', name: 'VWMA 成交量加权均线', category: '均线', aliases: ['Volume Weighted Moving Average', '量价'],
    minBars: 20, volume: true, description: '按滚动窗口内的成交量加权收盘价。总量为零时留空。',
  }, `${length20}
total = math.sum(volume, length)
weighted = math.sum(close * volume, length)
plot(total > 0 ? weighted / total : na, "VWMA", #5fdbc6, 2)`, true),
  indicator({
    id: 'dmi-adx', name: 'DMI 趋向与 ADX 强度', category: '趋势', aliases: ['DMI', 'ADX', '动向指数', 'Directional Movement Index'],
    minBars: 28, description: '用正负 DI 比较方向，用 ADX 衡量趋势强度。',
  }, `${dmi}
plot(adx, "ADX", #a5a0ff, 2)
plot(plus, "+DI", #5fdbc6)
plot(minus, "-DI", #fb8f92)`),
  indicator({
    id: 'aroon', name: 'Aroon 阿隆指标', category: '趋势', aliases: ['阿隆', '阿伦'],
    minBars: 15, description: '在最近 15 根中，用距高低点的根数衡量趋势。',
  }, `${length14}
up = ta.highestbars(high, length + 1)
down = ta.lowestbars(low, length + 1)
plot(100 * (length + up) / length, "Aroon Up", #5fdbc6)
plot(100 * (length + down) / length, "Aroon Down", #fb8f92)`),
  indicator({
    id: 'donchian', name: '唐奇安通道', category: '趋势', aliases: ['DC', 'Donchian Channel', '唐安奇', '海龟'],
    minBars: 20, description: '上下轨取含当根的最高和最低价，中轨取两者均值。',
  }, `${length20}
upper = ta.highest(high, length)
lower = ta.lowest(low, length)
basis = (upper + lower) / 2
${channel}`, true),
  indicator({
    id: 'kdj', name: 'KDJ 随机指标', category: '动量', aliases: ['KDJ', '随机指数'],
    minBars: 9, description: 'K、D 从 50 开始递推，J 为 3K 减 2D。平价窗口取中性值 50。',
  }, `${kdj}
ready = bar_index >= length - 1
plot(ready ? k : na, "K", #a5a0ff, 2)
plot(ready ? d : na, "D", #f1b77c)
plot(ready ? 3 * k - 2 * d : na, "J", #5fdbc6)`),
  indicator({
    id: 'stochastic', name: 'Stoch 随机振荡器', category: '动量', aliases: ['KD', 'Stochastic', '随机指标'],
    minBars: 16, description: '快 K 表示收盘价在高低区间的位置，D 取快 K 的三期均值。',
  }, `${length14}
hh = ta.highest(high, length)
ll = ta.lowest(low, length)
k = hh == ll ? 50.0 : 100 * (close - ll) / (hh - ll)
plot(k, "%K", #a5a0ff, 2)
plot(ta.sma(k, 3), "%D", #f1b77c)`),
  indicator({
    id: 'stoch-rsi', name: 'Stoch RSI 随机强弱', category: '动量', aliases: ['Stochastic RSI', 'StochRSI', '随机相对强弱'],
    minBars: 28, description: '将 RSI 映射到近期高低区间的百分位位置。区间无波动时留空。',
  }, `${length14}
r = ta.rsi(close, length)
hi = ta.highest(r, length)
lo = ta.lowest(r, length)
plot(bar_index >= 2 * length - 1 and hi > lo ? 100 * (r - lo) / (hi - lo) : na, "Stoch RSI", #a5a0ff, 2)`),
  indicator({
    id: 'cci', name: 'CCI 顺势指标', category: '动量', aliases: ['CCI', 'Commodity Channel Index', '商品通道指数'],
    minBars: 20, description: '衡量典型价格偏离其均值的程度，参考线为正负 100。',
  }, `${cci}
plot(value, "CCI", #a5a0ff, 2)
hline(100, "100", color=#5fdbc6)
hline(-100, "-100", color=#fb8f92)`),
  indicator({
    id: 'williams-r', name: '威廉指标 %R', category: '动量', aliases: ['WR', 'W%R', 'Williams %R', 'Williams R'],
    minBars: 14, description: '以区间最高价为零点，展示收盘价距高点的相对位置。',
  }, `${length14}
hi = ta.highest(high, length)
lo = ta.lowest(low, length)
plot(hi > lo ? -100 * (hi - close) / (hi - lo) : na, "%R", #a5a0ff, 2)`),
  indicator({
    id: 'roc', name: 'ROC 变动率', category: '动量', aliases: ['ROC', 'Rate of Change', '涨跌幅'],
    minBars: 13, description: '相对 12 根之前的收盘价计算百分比变化。',
  }, `length = input.int(12, "周期", minval=1)
base = close[length]
plot(base != 0 ? 100 * (close / base - 1) : na, "ROC %", #5fdbc6, 2)`),
  indicator({
    id: 'awesome', name: 'AO 动量振荡器', category: '动量', aliases: ['AO', 'Awesome Oscillator', '动量震荡'],
    minBars: 34, description: '用高低价中点的 5 期均线减去 34 期均线。',
  }, `fast = ta.sma(hl2, input.int(5, "快线周期", minval=1))
slow = ta.sma(hl2, input.int(34, "慢线周期", minval=2))
plot(fast - slow, "AO", fast >= slow ? #5fdbc6 : #fb8f92, style=plot.style_histogram)`),
  indicator({
    id: 'atr', name: 'ATR 平均真实波幅', category: '波动', aliases: ['ATR', 'Average True Range', '真实波动幅度'],
    minBars: 14, description: '按 Wilder 平滑真实波幅，包含跳空，单位与价格相同。',
  }, `${length14}
plot(ta.atr(length), "ATR", #f1b77c, 2)`),
  indicator({
    id: 'keltner', name: 'KC 肯特纳通道', category: '波动', aliases: ['KC', 'Keltner Channels', '肯特通道'],
    minBars: 20, description: '以 EMA 为中轨，向两侧各延伸 1.5 倍 ATR。',
  }, `${keltner}
${channel}`, true),
  indicator({
    id: 'bb-width', name: 'BBW 布林带宽度', category: '波动', aliases: ['BBW', 'Bollinger Bandwidth'],
    minBars: 20, description: '将布林带上下轨之差除以中轨，按百分比显示。',
  }, `${bollinger}
plot(basis != 0 ? 100 * (upper - lower) / basis : na, "BBW %", #5fdbc6, 2)`),
  indicator({
    id: 'bb-percent', name: '布林带 %B', category: '波动', aliases: ['%B', 'BBP', 'Bollinger Percent B'],
    minBars: 20, description: '下轨为 0，上轨为 1。价格突破时可超出这个范围。',
  }, `${bollinger}
plot(upper > lower ? (close - lower) / (upper - lower) : na, "%B", #a5a0ff, 2)`),
  indicator({
    id: 'hv', name: 'HV 历史波动率', category: '波动', aliases: ['HV', 'Historical Volatility', '年化波动率'],
    minBars: 21, description: '将对数收益样本标准差年化。默认每年 252 根，非日线请调整。',
  }, `${length20}
annual = input.int(252, "每年 K 线数", minval=1)
ret = close > 0 and close[1] > 0 ? math.log(close / close[1]) : na
sigma = ta.stdev(ret, length, false)
plot(bar_index >= length ? sigma * math.sqrt(annual) * 100 : na, "HV %", #f1b77c, 2)`),
  indicator({
    id: 'obv', name: 'OBV 能量潮', category: '量价', aliases: ['OBV', 'On Balance Volume', '累积能量线'],
    minBars: 2, volume: true, description: '上涨加量，下跌减量，平收不变。首根从零开始。',
  }, `${obv}
plot(obv, "OBV", #5fdbc6, 2)`),
  indicator({
    id: 'cmf', name: 'CMF 蔡金资金流量', category: '量价', aliases: ['CMF', 'Chaikin Money Flow', '佳庆'],
    minBars: 20, volume: true, description: '用收盘位置对成交量加权。平价当根贡献为零，窗口无量时留空。',
  }, `${length20}
flow = high > low ? volume * (2 * close - high - low) / (high - low) : 0.0
total = math.sum(volume, length)
amount = math.sum(flow, length)
plot(total > 0 ? amount / total : na, "CMF", #5fdbc6, 2)`),
  indicator({
    id: 'mfi', name: 'MFI 资金流量指数', category: '量价', aliases: ['MFI', 'Money Flow Index'],
    minBars: 15, volume: true, description: '比较典型价格上涨和下跌时的成交额。两边均为零时留空。',
  }, `${length14}
pos = math.sum(hlc3 > hlc3[1] ? hlc3 * volume : 0.0, length)
neg = math.sum(hlc3 < hlc3[1] ? hlc3 * volume : 0.0, length)
plot(bar_index >= length and pos + neg > 0 ? 100 * pos / (pos + neg) : na, "MFI", #a5a0ff, 2)`),
  indicator({
    id: 'volume-ratio', name: '相对成交量 RVOL', category: '量价', aliases: ['RVOL', 'Relative Volume', '量比', '放量'],
    minBars: 21, volume: true, description: '当根成交量除以前 20 根均量，基准不含当根。',
  }, `${volumeRatio}
plot(ratio, "RVOL", #5fdbc6, style=plot.style_columns)
hline(1, "1", color=#f1b77c)`),
  indicator({
    id: 'kama', name: 'KAMA 考夫曼自适应均线', category: '均线', aliases: ['KAMA', 'Kaufman Adaptive Moving Average', '自适应均线'],
    minBars: 11, description: '按价格移动效率调整平滑速度。首个完整窗口以当根收盘价起算。',
  }, kama, true),
  indicator({
    id: 'alma', name: 'ALMA 高斯加权均线', category: '均线', aliases: ['ALMA', 'Arnaud Legoux Moving Average'],
    minBars: 20, description: '用高斯权重平滑收盘价，偏移决定权重中心。',
  }, `${length20}
center = input.float(0.85, "权重偏移", minval=0.0, maxval=1.0, step=0.05)
sigma = input.float(6.0, "高斯系数", minval=0.1)
plot(ta.alma(close, length, center, sigma), "ALMA", #5fdbc6, 2)`, true),
  indicator({
    id: 'dema', name: 'DEMA 双重指数均线', category: '均线', aliases: ['DEMA', 'Double EMA'],
    minBars: 39, description: '用两倍 EMA 减去二次平滑值，减小均线滞后。',
  }, `${length20}
first = ta.ema(close, length)
second = ta.ema(first, length)
plot(2 * first - second, "DEMA", #a5a0ff, 2)`, true),
  indicator({
    id: 'tema', name: 'TEMA 三重指数均线', category: '均线', aliases: ['TEMA', 'Triple EMA'],
    minBars: 58, description: '组合一至三次指数平滑值。快速变动时可能超过当前价格。',
  }, `${length20}
first = ta.ema(close, length)
second = ta.ema(first, length)
third = ta.ema(second, length)
plot(3 * (first - second) + third, "TEMA", #a5a0ff, 2)`, true),
  indicator({
    id: 'ichimoku', name: '一目均衡表', category: '趋势', aliases: ['Ichimoku', 'Ichimoku Cloud', '一目云', '云图', '一目均衡表'],
    minBars: 78, description: '显示转换线、基准线与当下云带。云带取 26 根前的两条跨度，不回填迟行线。',
  }, ichimoku, true),
  indicator({
    id: 'vortex', name: 'VI 旋涡指标', category: '趋势', aliases: ['VI', 'Vortex', 'Vortex Indicator', '涡旋指标'],
    minBars: 15, description: '对比相邻高低点的跨根距离，用同期真实波幅总和归一化。',
  }, vortex),
  indicator({
    id: 'chop', name: 'CHOP 震荡指数', category: '趋势', aliases: ['CHOP', 'Choppiness Index', '盘整指数'],
    minBars: 14, description: '比较真实波幅之和与高低价差，数值越高表示路径越曲折。',
  }, `${length14}
span = ta.highest(high, length) - ta.lowest(low, length)
ranges = math.sum(ta.tr(true), length)
plot(span > 0 ? 100 * math.log(ranges / span) / math.log(length) : na, "CHOP", #f1b77c, 2)`),
  indicator({
    id: 'fractals', name: '威廉分形', category: '形态', aliases: ['Williams Fractals', 'Fractals', '顶底分型', '分形'],
    minBars: 5, description: '高低点严格超过两侧各两根才更新水平线，标在确认根。没有分形时留空。',
  }, fractals, true),
  indicator({
    id: 'cmo', name: 'CMO 钱德动量', category: '动量', aliases: ['CMO', 'Chande Momentum Oscillator'],
    minBars: 15, description: '用收盘净变化除以逐根变化的绝对值之和，按百分比显示。',
  }, `${length14}
total = math.sum(math.abs(ta.change(close)), length)
plot(total > 0 ? 100 * (close - close[length]) / total : na, "CMO", #a5a0ff, 2)`),
  indicator({
    id: 'ppo', name: 'PPO 价格振荡器', category: '动量', aliases: ['PPO', 'Percentage Price Oscillator', '百分比价格振荡器'],
    minBars: 26, description: '快慢 EMA 的差值占慢线的百分比，便于比较不同价格水平。',
  }, `fast = ta.ema(close, input.int(12, "快线周期", minval=1))
slow = ta.ema(close, input.int(26, "慢线周期", minval=2))
plot(slow != 0 ? 100 * (fast - slow) / slow : na, "PPO %", #a5a0ff, 2)`),
  indicator({
    id: 'trix', name: 'TRIX 三重指数变动率', category: '动量', aliases: ['TRIX', 'Triple Exponential Rate of Change'],
    minBars: 44, description: '显示三次指数平滑后收盘价的单根百分比变化。',
  }, `length = input.int(15, "周期", minval=2)
first = ta.ema(close, length)
second = ta.ema(first, length)
third = ta.ema(second, length)
plot(third[1] != 0 ? 100 * (third / third[1] - 1) : na, "TRIX %", #5fdbc6, 2)`),
  indicator({
    id: 'bop', name: 'BOP 多空力度', category: '动量', aliases: ['BOP', 'Balance of Power', '多空力量'],
    minBars: 1, description: '开收盘价差除以当根振幅，平价时留空。',
  }, `power = high > low ? (close - open) / (high - low) : na
plot(power, "BOP", power >= 0 ? #5fdbc6 : #fb8f92, style=plot.style_histogram)`),
  indicator({
    id: 'hv-rank', name: '历史波动率分位', category: '波动', aliases: ['HV Rank', 'HV Percentile', '波动率分位', '波动率百分位'],
    minBars: 140, description: '用 20 根简单收益计算波动率，再排最近 120 根的百分位。并列取平均名次。',
  }, hvRank),
  indicator({
    id: 'z-score', name: 'Z-Score 价格偏离', category: '波动', aliases: ['Z-Score', 'ZScore', '标准分数', '标准化偏离'],
    minBars: 20, description: '收盘价与均值的距离以总体标准差为单位。无波动时留空。',
  }, zScore),
  indicator({
    id: 'engulfing', name: '吞没与孕线', category: '形态', aliases: ['吞没', '孕线', 'Engulfing', 'Harami', '蜡烛图', 'K线形态'],
    minBars: 2, description: '反向实体覆盖前一根为吞没，较小实体落在前一根内为孕线。看涨记 1，看跌记 −1。',
  }, `${engulfing}
inside = math.max(open, close) <= math.max(open[1], close[1]) and math.min(open, close) >= math.min(open[1], close[1])
smaller = math.abs(close - open) < math.abs(close[1] - open[1])
harami = inside and smaller ? math.sign(open[1] - close[1]) : 0
plot(barstate.isconfirmed and bar_index >= 1 ? harami : na, "孕线", #a5a0ff, style=plot.style_histogram)`),
  indicator({
    id: 'hammer-star', name: '锤子线与射击之星', category: '形态', aliases: ['Hammer', 'Shooting Star', '锤子线', '射击之星', '长影线', 'K线形态'],
    minBars: 3, description: '长影至少两倍实体，短影小于实体。锤子线记 1，前一根收盘上涨后的射击之星记 −1。',
  }, `ratio = input.float(2.0, "长影倍数", minval=1.0, step=0.1)
body = math.abs(close - open)
top = high - math.max(open, close)
bottom = math.min(open, close) - low
hammer = body > 0 and bottom >= body * ratio and top < body
star = body > 0 and top >= body * ratio and bottom < body and close[1] > close[2]
plot(barstate.isconfirmed ? (hammer ? 1 : star ? -1 : 0) : na, "长影线", hammer ? #5fdbc6 : #fb8f92, style=plot.style_columns)`),
  indicator({
    id: 'ad-line', name: 'A/D 累积派发线', category: '量价', aliases: ['ADL', 'A/D', 'Accumulation Distribution', '集散量指标'],
    minBars: 1, volume: true, description: '按收盘在振幅中的位置加减成交量，零振幅不改变累计值。',
  }, `${accumulation}
plot(ad, "A/D", #5fdbc6, 2)`),
  indicator({
    id: 'chaikin', name: '蔡金振荡器', category: '量价', aliases: ['Chaikin Oscillator', 'Chaikin', 'ADOSC', '佳庆振荡器'],
    minBars: 10, volume: true, description: '累积派发线的快慢 EMA 之差，默认周期为 3 和 10。',
  }, chaikin),
  indicator({
    id: 'pvt', name: 'PVT 价量趋势', category: '量价', aliases: ['PVT', 'VPT', 'Price Volume Trend', '量价趋势'],
    minBars: 2, volume: true, description: '按简单收益率加权成交量并累加。首根或前收为零时贡献为零。',
  }, `change = close[1] != 0 ? close / close[1] - 1 : 0.0
plot(ta.cum(volume * nz(change, 0)), "PVT", #5fdbc6, 2)`),
  indicator({
    id: 'efi', name: 'EFI 艾尔德强力指数', category: '量价', aliases: ['EFI', 'Elder Force Index', '劲道指数', '强力指数'],
    minBars: 14, volume: true, description: '用成交量加权收盘价差，再做 13 期指数平滑。',
  }, `length = input.int(13, "周期", minval=2)
force = ta.change(close) * volume
plot(ta.ema(force, length), "EFI", #a5a0ff, 2)`),
  indicator({
    id: 'vol', name: 'VOL 成交量与均量', category: '量价', aliases: ['VOL', 'Volume', '量柱', '放量', '缩量'],
    minBars: 20, volume: true, description: '柱高表示当根成交量，折线是含当根的 20 根平均成交量。柱色按收盘与开盘的关系区分。',
  }, `${length20}
plot(volume, "Volume", close >= open ? #5fdbc6 : #fb8f92, style=plot.style_columns)
plot(ta.sma(volume, length), "Volume MA", #f1b77c, 2)`),
  indicator({
    id: 'drawdown', name: '滚动回撤', category: '波动', aliases: ['Drawdown', '回撤', '跌幅', '距离高点'],
    minBars: 60, description: '比较收盘价与最近 60 根的最高收盘价。旧高点移出窗口也会改变读数。',
  }, `length = input.int(60, "周期", minval=2)
peak = ta.highest(close, length)
plot(peak > 0 ? 100 * (close / peak - 1) : na, "Drawdown %", #fb8f92, 2)
hline(0, "0", color=#a5a0ff)`),
  indicator({
    id: 'bbi', name: 'BBI 多空均线', category: '均线', aliases: ['BBI', '多空指标', 'Bull and Bear Index'],
    minBars: 24, description: '取 3、6、12、24 根收盘均线的平均值，合成一条趋势参考线。',
  }, bbi, true),
  indicator({
    id: 'bias', name: 'BIAS 乖离率', category: '动量', aliases: ['BIAS', '乖离率', '均线偏离'],
    minBars: 20, description: '显示收盘价相对 20 根简单均线的百分比偏差。均线为零时留空。',
  }, bias),
  indicator({
    id: 'mom', name: 'MOM 价格动量', category: '动量', aliases: ['MOM', 'Momentum', '价差'],
    minBars: 11, description: '当前收盘价减去 10 根前的收盘价，单位与价格相同。',
  }, momentum),
  indicator({
    id: 'psy', name: 'PSY 心理线', category: '动量', aliases: ['PSY', 'Psychological Line', '上涨占比', '情绪'],
    minBars: 13, description: '统计 12 次收盘变化中上涨的比例。平收计入总数，涨跌幅大小不影响结果。',
  }, psy),
];

// Entries are mutually exclusive. A position can also close without opening the
// opposite side, e.g. when a reversion reaches the middle of its channel.
function strategy(meta: Definition, body: string, overlay = true): Preset {
  return { ...meta, kind: 'strategy', source: `//@version=6
strategy("${meta.name}", overlay=${overlay}, initial_capital=10000, currency=currency.USD,
    default_qty_type=strategy.percent_of_equity, default_qty_value=20,
    commission_type=strategy.commission.percent, commission_value=0.1)
// ${meta.description}
${body}

tradeSide = input.string("仅做多", "交易方向", options=["仅做多", "仅做空", "双向"])
if enterLong and tradeSide != "仅做空" and strategy.position_size <= 0
    strategy.entry("Long", strategy.long)
else if enterShort and tradeSide != "仅做多" and strategy.position_size >= 0
    strategy.entry("Short", strategy.short)
else if exitLong and strategy.position_size > 0
    strategy.close("Long")
else if exitShort and strategy.position_size < 0
    strategy.close("Short")` };
}

export const technicalStrategies: readonly Preset[] = [
  strategy({
    id: 'macd-cross', name: 'MACD 信号线交叉', category: '趋势', aliases: ['MACD Cross', 'MACD 金叉', 'MACD 策略'],
    minBars: 35, description: 'MACD 上穿信号线看多，下穿看空。反向交叉退出。',
  }, `fast = input.int(12, "快线周期", minval=1)
slow = input.int(26, "慢线周期", minval=2)
signalLength = input.int(9, "信号周期", minval=2)
[line, signal, hist] = ta.macd(close, fast, slow, signalLength)
enterLong = ta.crossover(line, signal)
enterShort = ta.crossunder(line, signal)
exitLong = enterShort
exitShort = enterLong
plot(line, "MACD", #a5a0ff, 2)
plot(signal, "信号线", #f1b77c)`, false),
  strategy({
    id: 'adx-trend', name: 'ADX 趋势过滤', category: '趋势', aliases: ['DMI 趋势', 'ADX Trend', 'ADX 策略'],
    minBars: 28, description: 'ADX 达到阈值后按 DI 方向入场。强度回落或方向改变退出。',
  }, `${dmi}
level = input.float(25.0, "趋势强度", minval=0.0, maxval=100.0)
enterLong = adx >= level and plus > minus
enterShort = adx >= level and minus > plus
exitLong = adx < level or plus <= minus
exitShort = adx < level or minus <= plus
plot(adx, "ADX", #a5a0ff, 2)
plot(plus, "+DI", #5fdbc6)
plot(minus, "-DI", #fb8f92)`, false),
  strategy({
    id: 'bollinger-reversion', name: '布林带均值回归', category: '均值回归', aliases: ['Bollinger Reversion', '布林带回归', 'BB 回归'],
    minBars: 21, description: '收盘从轨道外回到下半区做多，回到上半区做空。触及中轨退出。',
  }, `${bollinger}
backUp = ta.crossover(close, lower)
backDown = ta.crossunder(close, upper)
enterLong = backUp and close < basis
enterShort = backDown and close > basis
exitLong = close >= basis
exitShort = close <= basis
${channel}`),
  strategy({
    id: 'kdj-turn', name: 'KDJ 超买超卖交叉', category: '均值回归', aliases: ['KDJ 金叉', 'KDJ Reversal', 'KDJ 策略'],
    minBars: 10, description: '低位 K 上穿 D 做多，高位下穿做空。反向交叉退出。',
  }, `${kdj}
level = input.float(25.0, "低位阈值", minval=0.0, maxval=50.0)
up = ta.crossover(k, d)
down = ta.crossunder(k, d)
enterLong = bar_index >= length and up and d < level
enterShort = bar_index >= length and down and d > 100 - level
exitLong = down
exitShort = up
plot(bar_index >= length - 1 ? k : na, "K", #a5a0ff, 2)
plot(bar_index >= length - 1 ? d : na, "D", #f1b77c)`, false),
  strategy({
    id: 'cci-recovery', name: 'CCI 极值回归', category: '均值回归', aliases: ['顺势指标回归', 'CCI Reversion', 'CCI 策略'],
    minBars: 21, description: 'CCI 从负阈值下方回升做多，从正阈值上方回落做空。到零轴退出。',
  }, `${cci}
level = input.float(100.0, "偏离阈值", minval=1.0)
up = ta.crossover(value, -level)
down = ta.crossunder(value, level)
enterLong = up and value < 0
enterShort = down and value > 0
exitLong = value >= 0
exitShort = value <= 0
plot(value, "CCI", #a5a0ff, 2)`, false),
  strategy({
    id: 'keltner-breakout', name: '肯特纳通道突破', category: '突破', aliases: ['KC 突破', 'Keltner Breakout', 'ATR 通道'],
    minBars: 21, description: '收盘上穿上轨做多，下穿下轨做空。回到中轨退出。',
  }, `${keltner}
enterLong = ta.crossover(close, upper)
enterShort = ta.crossunder(close, lower)
exitLong = close <= basis
exitShort = close >= basis
${channel}`),
  strategy({
    id: 'volume-breakout', name: '放量区间突破', category: '突破', aliases: ['放量突破', 'RVOL Breakout', '量价'],
    minBars: 21, volume: true, description: '量比达标且收盘突破此前区间时顺势入场，回到此前区间中点退出。',
  }, `${length20}
${volumeRatio}
multiple = input.float(1.2, "最低量比", minval=0.1, step=0.1)
upper = ta.highest(high, length)[1]
lower = ta.lowest(low, length)[1]
basis = (upper + lower) / 2
enterLong = ratio >= multiple and close > upper
enterShort = ratio >= multiple and close < lower
exitLong = close <= basis
exitShort = close >= basis
${channel}`),
  strategy({
    id: 'volume-confirmation', name: '趋势与回归量价确认', category: '量价', aliases: ['多信号', 'OBV 确认', 'Volume Confirmation', 'Vibe Trading'],
    minBars: 28, volume: true, description: 'EMA 与 ADX 判断趋势，布林带与 RSI 判断极值。OBV 确认方向，反向确认退出。',
  }, `${dmi}
level = input.float(25.0, "趋势强度", minval=0.0, maxval=100.0)
fast = ta.ema(close, 12)
slow = ta.ema(close, 26)
[basis, upper, lower] = ta.bb(close, 20, 2.0)
rsi = ta.rsi(close, 14)
${obv}
avgObv = ta.sma(obv, 20)
oversold = close < lower and rsi < 30
overbought = close > upper and rsi > 70
bull = fast > slow and adx > level
bear = fast < slow and adx > level
enterLong = not na(adx) and (bull or oversold) and obv > avgObv and not overbought
enterShort = not na(adx) and (bear or overbought) and obv < avgObv and not oversold
exitLong = enterShort
exitShort = enterLong
plot(fast, "EMA 12", #a5a0ff, 2)
plot(slow, "EMA 26", #f1b77c)
plot(upper, "上轨", #5fdbc6)
plot(lower, "下轨", #fb8f92)`),
  strategy({
    id: 'kama-cross', name: 'KAMA 自适应均线交叉', category: '趋势', aliases: ['KAMA Cross', 'KAMA 策略', '自适应均线交叉'],
    minBars: 12, description: '收盘上穿自适应均线做多，下穿做空。反向穿越退出。',
  }, `${kama}
enterLong = ta.crossover(close, average)
enterShort = ta.crossunder(close, average)
exitLong = enterShort
exitShort = enterLong`),
  strategy({
    id: 'ichimoku-trend', name: '一目云趋势确认', category: '趋势', aliases: ['Ichimoku Trend', '一目均衡表策略', '云图策略'],
    minBars: 78, description: '收盘在云带外，转换线和价格同在基准线一侧时顺势入场。收盘回到基准线退出。',
  }, `${ichimoku}
ready = not na(spanA) and not na(spanB)
enterLong = ready and close > math.max(spanA, spanB) and conversion > base and close > base
enterShort = ready and close < math.min(spanA, spanB) and conversion < base and close < base
exitLong = close <= base
exitShort = close >= base`),
  strategy({
    id: 'vortex-cross', name: 'VI 旋涡交叉', category: '趋势', aliases: ['Vortex Cross', 'VI 策略', '旋涡交叉'],
    minBars: 16, description: '正向旋涡线上穿负向线做多，下穿做空。反向交叉退出。',
  }, `${vortex}
enterLong = ta.crossover(positive, negative)
enterShort = ta.crossunder(positive, negative)
exitLong = enterShort
exitShort = enterLong`, false),
  strategy({
    id: 'fractal-breakout', name: '分形突破', category: '突破', aliases: ['Fractal Breakout', '分形策略', '威廉分形突破'],
    minBars: 6, description: '收盘上穿已确认的分形高点做多，下穿低点做空。反向突破退出。',
  }, `${fractals}
enterLong = ta.crossover(close, resistance)
enterShort = ta.crossunder(close, support)
exitLong = enterShort
exitShort = enterLong`),
  strategy({
    id: 'hv-regime', name: '波动率分位回归', category: '波动', aliases: ['HV Regime', 'HV Rank Strategy', '波动率策略'],
    minBars: 140, description: '波动率分位低于 20 做多，高于 80 做空。回到 50 退出。',
  }, `${hvRank}
level = input.float(20.0, "低位阈值", minval=0.0, maxval=50.0)
enterLong = percentile < level
enterShort = percentile > 100 - level
exitLong = percentile >= 50
exitShort = percentile <= 50`, false),
  strategy({
    id: 'z-reversion', name: 'Z-Score 均值回归', category: '均值回归', aliases: ['Z-Score Reversion', '标准分数回归', 'ZScore 策略'],
    minBars: 20, description: '价格偏离均值超过设定标准差时逆向入场，回到均值退出。',
  }, `${zScore}
level = input.float(2.0, "偏离阈值", minval=0.1, step=0.1)
enterLong = z < -level
enterShort = z > level
exitLong = close >= basis
exitShort = close <= basis`, false),
  strategy({
    id: 'engulfing-reversal', name: '吞没反转', category: '形态', aliases: ['Engulfing Reversal', '吞没策略', 'K线反转'],
    minBars: 2, description: '阳线实体覆盖前一根阴线做多，阴线实体覆盖前一根阳线做空。相反吞没退出。',
  }, `${engulfing}
enterLong = bull
enterShort = bear
exitLong = bear
exitShort = bull`, false),
  strategy({
    id: 'chaikin-cross', name: '蔡金零轴交叉', category: '量价', aliases: ['Chaikin Cross', '蔡金策略', '资金流交叉'],
    minBars: 11, volume: true, description: '蔡金振荡器上穿零轴做多，下穿做空。反向穿越退出。',
  }, `${chaikin}
enterLong = ta.crossover(osc, 0)
enterShort = ta.crossunder(osc, 0)
exitLong = enterShort
exitShort = enterLong`, false),
  strategy({
    id: 'bbi-cross', name: 'BBI 多空线交叉', category: '趋势', aliases: ['BBI Cross', '多空线策略'],
    minBars: 25, description: '收盘上穿四条均线的平均值做多，下穿做空。反向穿越退出。',
  }, `${bbi}
enterLong = ta.crossover(close, line)
enterShort = ta.crossunder(close, line)
exitLong = enterShort
exitShort = enterLong`),
  strategy({
    id: 'bias-reversion', name: 'BIAS 乖离回归', category: '均值回归', aliases: ['BIAS Reversion', '乖离率策略'],
    minBars: 20, description: '收盘低于均线超过 3% 做多，高于均线超过 3% 做空。回到均线退出。',
  }, `${bias}
level = input.float(3.0, "偏离阈值", minval=0.1, step=0.1)
enterLong = value < -level
enterShort = value > level
exitLong = close >= avg
exitShort = close <= avg`, false),
  strategy({
    id: 'mom-cross', name: 'MOM 动量过零', category: '趋势', aliases: ['MOM Cross', '动量策略'],
    minBars: 12, description: '10 根价格动量上穿零轴做多，下穿做空。反向穿越退出。',
  }, `${momentum}
enterLong = ta.crossover(value, 0)
enterShort = ta.crossunder(value, 0)
exitLong = enterShort
exitShort = enterLong`, false),
  strategy({
    id: 'psy-reversal', name: 'PSY 心理线反转', category: '均值回归', aliases: ['PSY Reversal', '情绪反转'],
    minBars: 14, description: '上涨占比上穿 25% 但低于一半时做多，下穿 75% 但高于一半时做空。到一半退出。',
  }, `${psy}
level = input.float(25.0, "低位阈值", minval=0.0, maxval=50.0)
up = ta.crossover(value, level)
down = ta.crossunder(value, 100 - level)
enterLong = up and value < 50
enterShort = down and value > 50
exitLong = value >= 50
exitShort = value <= 50`, false),
];
