import type { Preset } from './examples';
import { getLocale, t, translateLabel } from './i18n';
import { presetSummaries } from './locales/preset-summaries';

// Keep related help pages separate from sourceUrl, which identifies a published script.
type Guide = readonly [zh: string, en: string, relatedHelp?: string];
export const presetGuides: Readonly<Record<string, Guide>> = {
  'example-0': ['快线上穿慢线叫金叉，下穿叫死叉。', 'See where the fast average crosses the slow one.', '43000599879-ma-cross'],
  'example-1': ['看涨跌强弱。常用 70 和 30 观察超买和超卖。', 'Look for overbought or oversold conditions near 70 and 30.', '43000502338-relative-strength-index-rsi'],
  'macd': ['看动量变化。柱子缩短表示两线正在靠拢。', 'Shorter bars mean MACD is moving closer to its signal.', '43000502344-moving-average-convergence-divergence-macd-indicator'],
  'bollinger': ['看波动大小。带越宽，价格越分散。', 'Wider bands mean more price variation.', '43000501840-bollinger-bands-bb'],
  'supertrend': ['跟踪趋势。线从价格上方翻到下方表示转强。', 'A flip below price marks an upward trend change.', '43000634738-supertrend'],
  'sma': ['看一段时间的平均价格，抹平短期起伏。', 'Smooth short swings with an average of closes.', '43000696841-simple-moving-average'],
  'ema': ['看近期趋势。越新的价格影响越大。', 'Follow trends with more weight on recent prices.', '43000592270-exponential-moving-average'],
  'wma': ['看价格方向。越近的收盘价按顺序加重。', 'Later closes receive linearly increasing weight.', '43000594680-weighted-moving-average'],
  'hma': ['看趋势拐点，线条平滑且转向较快。', 'A smooth average designed to turn quickly.', '43000589149-hull-moving-average'],
  'vwma': ['看放量时的价格。成交越多，权重越大。', 'High-volume closes pull the average closer.', '43000592293-volume-weighted-moving-average-vwma'],
  'dmi-adx': ['看趋势强弱。两条 DI 看方向，ADX 看力度。', 'DI lines show direction. ADX measures strength.', '43000502250-directional-movement-dmi'],
  'aroon': ['看新高和新低哪个更近，判断趋势方向。', 'Compare how recently price made a high or low.', '43000501801-aroon-indicator'],
  'donchian': ['看近期价格区间，两条边线标出最高和最低价。', 'The edges mark recent highs and lows.', '43000502253-donchian-channels-dc'],
  'kdj': ['看收盘在区间里的位置，J 线对变化最敏感。', 'Locate the close in its range. J reacts fastest.', '43000502332-stochastic-stoch'],
  'stochastic': ['看收盘靠近近期高点还是低点。', 'See how close the price is to either end of its range.', '43000502332-stochastic-stoch'],
  'stoch-rsi': ['看 RSI 在自身近期范围内偏高还是偏低。', 'Locate RSI within its recent range.', '43000502333-stochastic-rsi-stoch-rsi'],
  'cci': ['看价格偏离常态多远，正值表示高于均值。', 'Measure deviation from the mean. Positive is above.', '43000502001-commodity-channel-index-cci'],
  'williams-r': ['越接近 0，收盘越靠近区间高点。', 'Near zero, the close is near the range high.', '43000501985-williams-r-r'],
  'roc': ['看过去一段时间涨跌了百分之几。', 'Read the percent gain or loss over a period.', '43000502343-rate-of-change-roc'],
  'awesome': ['比较短期和长期的价格中点，正柱表示短期更高。', 'Positive bars put short-term midpoints above the longer average.', '43000501826-awesome-oscillator-ao'],
  'atr': ['看每根价格通常波动多少，包含跳空。', 'Typical price movement per bar, including gaps.', '43000501823-average-true-range-atr'],
  'keltner': ['看价格是否超出近期常见的波动范围。', 'See when price leaves its typical trading range.', '43000502266-keltner-channels-kc'],
  'bb-width': ['看波动是否收缩，数值越小布林带越窄。', 'Lower readings mean narrower Bollinger bands.', '43000501972-bollinger-bandwidth-bbw'],
  'bb-percent': ['看价格在布林带中的位置。0 是下轨，1 是上轨。', 'Locate price between the lower (0) and upper (1) bands.', '43000501971-bollinger-bands-b-b'],
  'hv': ['看过去收益的起伏，数值越大波动越强。', 'Higher values mean returns have varied more.', '43000589145-historical-volatility'],
  'obv': ['收涨时加量、收跌时减量，看量价是否同步。', 'Compare cumulative up and down volume with price.', '43000502593-on-balance-volume-obv'],
  'cmf': ['看放量时收盘偏高还是偏低，正值偏向高位。', 'Positive readings favor high closes on heavy volume.', '43000501974-chaikin-money-flow-cmf'],
  'mfi': ['结合价格和成交量，看上涨或下跌哪方占优。', 'Compare money flow on rising and falling prices.', '43000502348-money-flow-mfi'],
  'volume-ratio': ['看是否放量。量比为 2 表示成交量是前 20 根均量的两倍。', 'A reading of 2 means twice the previous 20-bar average volume.', '43000635874-how-do-we-calculate-relative-volume-and-relative-volume-at-time'],
  'kama': ['趋势明显时跟紧价格，震荡时放慢。', 'Follows sustained moves faster than choppy price action.', '43000773012-kaufman-s-adaptive-moving-average-kama'],
  'alma': ['平滑短期噪声，可调节最看重哪段价格。', 'Smooth noise and choose where weights peak.', '43000594683-arnaud-legoux-moving-average'],
  'dema': ['减少均线滞后，更快看到价格转向。', 'Reduces lag to show price turns sooner.', '43000589132-double-exponential-moving-average-ema'],
  'tema': ['对转向反应更快，急涨急跌时可能过冲。', 'Responds quickly to turns and can overshoot.', '43000591346-triple-ema'],
  'ichimoku': ['看价格在云上、云中还是云下，区分趋势和盘整。', 'Compare price to the cloud to read the trend.', '43000589152-ichimoku-cloud'],
  'vortex': ['看多空方向。VI+ 高于 VI− 表示上行更强。', 'VI+ above VI− indicates stronger upward movement.', '43000591352-vortex-indicator'],
  'chop': ['看走势是否曲折。数值高时更偏震荡。', 'Higher readings suggest a choppier market.', '43000501980-choppiness-index-chop'],
  'fractals': ['标出已确认的局部高低点，观察支撑和阻力。', 'Confirmed local highs and lows mark potential levels.', '43000591663-williams-fractal-indicator'],
  'cmo': ['看涨跌力度。数值为正时累计涨幅更大。', 'Positive readings show larger total gains than losses.', '43000589109-chande-momentum-oscillator-cmo'],
  'ppo': ['看快慢均线相差百分之几，方便跨价格比较。', 'Compare the percentage gap between two averages.', '43000502346-percentage-price-oscillator-ppo'],
  'trix': ['平滑短期起伏，过零时观察动量转向。', 'Watch for changes in smoothed momentum at zero.', '43000502331-trix'],
  'bop': ['看一根内多空谁占优，正值表示收盘高于开盘。', 'A positive bar means the close beat the open.', '43000589100-balance-of-power-bop'],
  'hv-rank': ['看现在的波动相对过去偏高还是偏低。', 'Rank current volatility against its recent history.', '43000589145-historical-volatility'],
  'z-score': ['看价格偏离均值几个标准差，负值在均值下方。', 'Distance from average in standard deviations.'],
  'engulfing': ['看相邻两根实体谁包住谁，辨认吞没和孕线。', 'See which of two candle bodies contains the other.', '43000583771-bullish-engulfing-recognizing-buyers-taking-over-at-a-downtrend-s-base'],
  'hammer-star': ['看价格冲高回落或探底回升留下的长影线。', 'Spot long wicks after an intrabar reversal.', '43000583775-bullish-hammer-detecting-a-possible-bottom-in-a-downtrend'],
  'ad-line': ['看成交量更多集中在收盘偏高还是偏低的时段。', 'Track volume weighted by where each bar closes.', '43000501770-accumulation-distribution-adl'],
  'chaikin': ['看累积派发线的动量，过零表示快慢线交叉。', 'A zero crossing marks a change in A/D momentum.', '43000501979-chaikin-oscillator'],
  'pvt': ['看量价是否同步，涨跌幅越大计入的量越多。', 'Compare price with volume weighted by percent change.', '43000502345-price-volume-trend-pvt'],
  'efi': ['看涨跌的力度。量大又涨得多时正值更高。', 'Large gains on heavy volume lift the reading.', '43000502259-elder-s-force-index-efi'],
  'vol': ['看成交是否活跃，量柱超过黄线表示高于均量。', 'Bars above the gold line indicate above-average volume.', '43000591617-volume'],
  'drawdown': ['看离近期高点跌了多少。回到高点时为 0。', 'Read the drop from a recent high. Zero marks a high.'],
  'bbi': ['合看四个周期的均价，判断价格在多空线哪一侧。', 'Compare price with the average of four moving averages.'],
  'bias': ['看价格离均线多远。+3% 表示高出均线 3%。', 'A reading of +3% puts price 3% above its average.'],
  'mom': ['看价格比 10 根前涨跌了多少，正数表示上涨。', 'See the price change since ten bars ago.', '43000589187-momentum'],
  'psy': ['看近期有多少根收涨。超过 50% 表示上涨居多。', 'Above 50%, more than half of closes rose.'],
  'vwap': ['放量的 K 线对当期均价影响更大，累计量为零时留空。', 'Higher volume gives a bar more weight. Blank before the first trade.', '43000502018-volume-weighted-average-price-vwap'],
  'twap': ['每根 K 线权重相同。与 VWAP 比较可看放量发生在高位还是低位。', 'Compare equal bar weights with VWAP to locate heavy trading.', '43000692939-time-weighted-average-price'],
  'pivot-standard': ['上期高低收确定本期中枢及两档支撑阻力，跨期才更新。', 'The previous period sets the pivot and two support and resistance levels.', '43000521824-pivot-points-standard'],
  'psar': ['圆点从价格下方翻到上方时，观察上升趋势是否结束。', 'A flip from below to above price can signal a trend change.', '43000502597-parabolic-sar-sar'],
  'lsma': ['每根取拟合直线的末端，可观察趋势转弯时的偏离。', 'Track the current endpoint of each rolling regression.', '43000599877-least-squares-moving-average'],
  'smma': ['比较 Wilder 平滑线与现价，观察较慢的趋势。', 'Follow the slower changes in a Wilder average.', '43000591343-smoothed-moving-average'],
  'ma-ribbon': ['看四条均线的排列，以及它们在收拢还是发散。', 'Compare the order and spacing of four moving averages.', '43000644913-moving-average-ribbon'],
  'envelope': ['上下轨与均线相差固定百分比，观察价格偏离幅度。', 'Read deviations from an average in fixed percentage bands.', '43000502260-envelope-env'],
  'alligator': ['三线纠缠常见于盘整，张开时观察方向。', 'Watch for three smoothed lines spreading out after congestion.', '43000592305-williams-alligator'],
  'aroon-osc': ['正值说明窗口内的最高价出现得更近。', 'Positive values place the high more recently than the low.', '43000773004-aroon-oscillator'],
  'bull-bear': ['正柱表示当根高低中点在指数均线上方。', 'Positive bars place the midpoint above the EMA.', '43000717955-bull-bear-power'],
  'pvo': ['正值表示近期均量高于长期均量。信号线还需 8 根。', 'Positive readings show rising volume. Allow 8 more bars for the signal.', '43000591350-percentage-volume-oscillator-pvo'],
  'volume-index': ['对比放量和缩量时各自积累的涨跌，平量时两条线不变。', 'Separate returns on expanding and contracting volume.', '43000773006-positive-volume-index-pvi'],
  'net-volume': ['按相邻收盘涨跌给量柱加正负号，未使用逐笔方向。', 'The close-to-close move signs volume. Trade direction is unknown.', '43000589192-net-volume'],
  'tsi': ['看平滑后的净涨跌占总波动的比例，正值偏强。', 'Compare smoothed net change with absolute change.', '43000592290-true-strength-index'],
  'smi': ['数值越高，平滑后的收盘位置越靠近区间上沿。', 'High values put the smoothed close near the range high.', '43000707882-stochastic-momentum-index-smi'],
  'ultimate': ['合看三个窗口内的收盘位置，短期权重最高。', 'Blend buying pressure across three windows, favoring the shortest.', '43000502328-ultimate-oscillator-uo'],
  'ulcer': ['连续或深度回撤会抬高数值，单位是百分比。', 'Deep or prolonged drawdowns lift the reading in percent.', '43000773115-ulcer-index'],
  'fisher': ['放大靠近区间两端的变化，与前一根比较方向。', 'Compare amplified extremes with the previous bar.', '43000589141-fisher-transform'],
  'kst': ['看四段涨跌幅合成的动量有没有越过信号线。', 'Watch combined momentum cross its signal line.', '43000502329-know-sure-thing-kst'],
  'rsi-divergence': ['三角标在确认根。价格更低而 RSI 低点抬高时标向上。', 'An up marker confirms a lower price low with a higher RSI low.', '43000589127-rsi-divergence-indicator'],
  'structure': ['BOS 为首次或同向突破，CH 为反向突破，叉号表示越界后收回。', 'BOS marks a first or continuing break, CH a reversal, × a sweep.', '43000589195-pivot-points-high-low'],
  'fvg': ['只跟踪最近一个三根 K 线缺口。新缺口替换旧缺口。', 'Only the newest three-bar gap remains until filled or replaced.'],
  'ut-trail': ['普通收盘价穿越 ATR 跟踪线时标箭头，盘整时可能频繁切换。', 'Arrows mark confirmed crosses of a close-based ATR trail.'],
  'wavetrend': ['在 ±60 附近观察两线交叉，柱体表示两线之差。', 'Look for crosses near ±60. Bars show the spread between lines.'],
  'vix-fix': ['高柱表示低点远离近期高收盘价。仅用价格，未读取期权 VIX。', 'Tall bars show downside excursions. No option prices are used.'],
  'halftrend': ['看高低点跟踪线何时换色。ATR 通道和箭头从第 100 根起可用。', 'Watch for trend color changes. ATR bands need 100 bars.'],
  'ema-strategy': ['快均线上穿慢均线时进场，下穿时离场。', 'By default, enter on a bullish EMA cross and exit on the reverse.', '43000599879-ma-cross'],
  'supertrend-strategy': ['跟随趋势线换边，测试一段趋势能持续多久。', 'Test trades between Supertrend direction changes.', '43000634738-supertrend'],
  'sma-validation': ['看两条简单均线交叉时，固定一股如何进出。', 'Test trading one share at a time on SMA crosses.', '43000599879-ma-cross'],
  'macd-cross': ['看 MACD 穿过信号线后，动量能否延续。', 'Test whether momentum persists after a signal-line cross.', '43000502344-moving-average-convergence-divergence-macd-indicator'],
  'adx-trend': ['先看趋势够不够强，再按两条方向线判断方向。', 'Use ADX to filter weak trends before following DI.', '43000502250-directional-movement-dmi'],
  'bollinger-reversion': ['价格从带外回到带内后，测试能否回到中轨。', 'Test returns to the center after price re-enters the bands.', '43000501840-bollinger-bands-bb'],
  'kdj-turn': ['看超买超卖区的 K、D 交叉能否捕捉反转。', 'Test K/D turns near the extremes of the range.', '43000502332-stochastic-stoch'],
  'cci-recovery': ['等 CCI 离开极端区域，再观察能否回到零轴。', 'Test moves back to zero after CCI leaves an extreme.', '43000502001-commodity-channel-index-cci'],
  'keltner-breakout': ['跟随价格突破通道，回到中线时退出。', 'Follow channel breaks until price returns to the center.', '43000502266-keltner-channels-kc'],
  'volume-breakout': ['只测试成交量放大时的区间突破。', 'Require high relative volume on a range breakout.', '43000502253-donchian-channels-dc'],
  'volume-confirmation': ['先找趋势或反转信号，再看成交量是否支持。', 'Use OBV to confirm trend or reversal signals.', '43000502593-on-balance-volume-obv'],
  'kama-cross': ['测试价格穿过自适应均线后能走多远。', 'Follow price across a moving average that adjusts to noise.', '43000773012-kaufman-s-adaptive-moving-average-kama'],
  'ichimoku-trend': ['看价格离开云带后，快慢线是否支持同一方向。', 'Require price outside the cloud and aligned trend lines.', '43000589152-ichimoku-cloud'],
  'vortex-cross': ['跟踪正负两条旋涡线交叉后的方向变化。', 'Test trend changes at crossings of VI+ and VI−.', '43000591352-vortex-indicator'],
  'fractal-breakout': ['等局部高低点确认后，再测试突破。', 'Test breaks of previously confirmed swing levels.', '43000591663-williams-fractal-indicator'],
  'hv-regime': ['看波动率处在历史极端时，回到中位要多久。', 'Test trades from volatility extremes back to the median.', '43000589145-historical-volatility'],
  'z-reversion': ['价格偏离均值较远时，测试能否回到均值。', 'Test a return to average after an unusually large deviation.'],
  'engulfing-reversal': ['看一根反向大实体吞没前一根后，走势是否反转。', 'Test turns when an opposite candle engulfs the prior body.', '43000583771-bullish-engulfing-recognizing-buyers-taking-over-at-a-downtrend-s-base'],
  'chaikin-cross': ['用蔡金振荡器过零，跟踪量价动量转向。', 'Test changes in A/D momentum at zero crossings.', '43000501979-chaikin-oscillator'],
  'bbi-cross': ['看价格穿过四个周期的综合均线后能否延续。', 'Follow price across an average of four moving averages.'],
  'bias-reversion': ['价格偏离均线超过 3% 后，测试能否回归。', 'Test returns to the average after a deviation over 3%.'],
  'mom-cross': ['看价格超过 10 根前的收盘价后，涨势能否延续。', 'Follow momentum as the close passes its value ten bars ago.', '43000589187-momentum'],
  'psy-reversal': ['上涨占比离开极端区后，观察能否回到一半。', 'Test moves back to 50% after the share of gains leaves an extreme.'],
  'interactive-atr': ['选定起点后，看止损线怎样随波动移动。', 'Pick a starting point and follow a volatility-based stop.'],
  'gaussian-trend': ['看平滑线的方向，对比多个周期的趋势是否一致。', 'Compare the smoothed trend across timeframes.'],
  'volume-variation': ['上根量减当根量。正柱表示缩量，负柱表示放量。', 'Prior volume minus current volume. Positive bars mean a decrease.'],
  'dsl-oscillator': ['看平滑后的强弱线何时穿过动态上下界。', 'Watch for oscillator crosses of adaptive thresholds.'],
  'supertrend-kivanc': ['看趋势线何时翻到价格另一侧，对照进出场标记。', 'Compare Supertrend flips with simulated trades.'],
  'volume-profile': ['按价位汇总一段时间的成交量，找最活跃的区域。', 'Find the busiest price levels within a fixed window.'],
  'support-resistance-mtf': ['看价格在哪些区域多次遇阻、反弹或回踩。', 'Spot repeated reactions to support and resistance.'],
  'high-volume-boxes': ['用方框标出成交活跃的转折区，观察再次触及的反应。', 'Watch how price reacts when revisiting a high-volume pivot.'],
  'powertrend': ['结合成交量和价格区间，过滤小幅来回波动。', 'Filter small reversals using volume and price ranges.'],
  'chandelier-exit-everget': ['看追踪止损线如何随近期高低点和波动移动。', 'Stops trail recent extremes at a volatility-based distance.'],
  'squeeze-momentum-lazybear': ['看波动是否挤压，再看柱子朝哪边放大。', 'Check for compression and read momentum from the bars.'],
  'donchian-channel-rafaelpiccolo': ['在近期高低点放置触发单，测试通道突破。', 'Test stop entries at recent highs and lows.'],
  'rsi-2-tomazetti': ['在长期均线上方，测试短期超卖后的反弹。', 'Test short-term oversold bounces above a long average.'],
};

export function presetSummary(preset: Preset) {
  const locale = getLocale();
  const localized = presetSummaries[preset.id];
  if (localized && (locale === 'ja' || locale === 'ko')) return localized[locale];
  const guide = presetGuides[preset.id];
  return guide ? translateLabel([guide[0], guide[1]]) : t(preset.description ?? preset.name);
}

export function presetReference(preset: Preset) {
  const help = presetGuides[preset.id]?.[2];
  return preset.sourceUrl ?? (help && `https://www.tradingview.com/support/solutions/${help}/`);
}

export function presetLink(preset: Preset) {
  const url = presetReference(preset);
  if (!url) return;
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = t(preset.sourceUrl ? 'TradingView 原始发布页 ↗' : 'TradingView 相关指标说明 ↗');
  return link;
}

const images = import.meta.glob<string>('../readme/indicator-images/catalog/*.png',
  { eager: true, import: 'default', query: '?url&no-inline' });

export function presetThumbnail(preset: Preset) {
  return images[`../readme/indicator-images/catalog/${preset.id}.png`];
}

export function presetImage(preset: Preset, small = false) {
  const image = document.createElement('img');
  image.alt = '';
  image.width = 480;
  image.height = 180;
  image.loading = small ? 'lazy' : 'eager';
  image.decoding = 'async';
  image.onerror = () => image.remove();
  const url = presetThumbnail(preset);
  if (url) image.src = url;
  else image.hidden = true;
  return image;
}
