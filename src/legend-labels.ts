import { examples } from './examples';
import { t } from './i18n';
import type { Plot } from './pine';

interface PresetLegend {
  description: string;
  plots?: Readonly<Record<string, string>>;
}

const presetLegends: Readonly<Record<string, PresetLegend>> = {
  ...Object.fromEntries(examples.flatMap(({ id, description }) => description ? [[id, { description }]] : [])),
  'example-0': { description: '比较两条指数移动均线，标出快线穿越慢线的位置。' },
  'example-1': {
    description: '衡量近期上涨与下跌的相对幅度，30 和 70 是常用参考。',
    plots: { '30': '下方参考线', '70': '上方参考线' },
  },
  macd: { description: '用快慢均线的差衡量动量，柱体显示 MACD 与信号线的差。' },
  bollinger: { description: '黄线是 20 根收盘均线，紫色上下轨各相距两个标准差。接近上轨表示价格处在近期高位，强趋势中可能多次触轨。' },
  'chandelier-exit-everget': { description: '以 22 根内的极值为起点，用 ATR 留出波动空间。价格穿过止损线时切换方向。' },
  'squeeze-momentum-lazybear': { description: '比较布林带与肯特纳通道的宽度和位置。零轴标记表示挤压状态，柱体表示动量。' },
  'donchian-channel-rafaelpiccolo': { description: '上轨取 20 根内最高价，下轨取最低价。默认用上下轨触发多空订单，也可选择中轨。' },
  'rsi-2-tomazetti': { description: '默认在 200 根均线上方等待短期 RSI 及其均值进入低位，收盘重回 5 根均线上方时退出。' },
  supertrend: { description: '以 ATR 衡量价格波动，追踪趋势并标出方向切换。' },
  'ema-strategy': { description: '按快慢 EMA 的交叉生成回测的开仓与平仓信号。' },
  'sma-validation': { description: '用快慢 SMA 生成固定股数策略的入场和平仓信号。' },
  'supertrend-strategy': { description: '根据 ATR 趋势线的方向切换模拟进出场。' },
  'interactive-atr': {
    description: '从选定价格锚点计算 ATR 追踪止损和可选目标。',
    plots: {
      '🔵Start Point (Draggable Circle)': '价格锚点', 'Upper Trailing': '上方追踪止损',
      'Lower Trailing': '下方追踪止损', 'Price Target': '目标价',
      'ATR Band - Upper': 'ATR 上轨', 'ATR Band - Lower': 'ATR 下轨',
    },
  },
  'gaussian-trend': {
    description: '用高斯平滑识别趋势方向，并展示多周期状态。',
    plots: { '#0': '高斯趋势线', '#1': '上涨带边界', '#2': '下跌带边界', 'Bullish Signal': '转为上涨', 'Bearish Signal': '转为下跌' },
  },
  'volumatic-vidya': {
    description: '按动量调节均线速度，标记趋势切换并统计成交量。',
    plots: { '#0': 'VIDYA 趋势线', 'Trend Up': '转为上涨', 'Trend Down': '转为下跌' },
  },
  'volume-variation': {
    description: '柱体显示每根 K 线的成交量变化，曲线显示其移动平均。',
    plots: {
      'Volume Increase': '成交量增加', 'Volume Decrease': '成交量减少',
      'Average Variation': '平均变化', 'Baseline Zero': '零轴',
    },
  },
  'dsl-oscillator': {
    description: '平滑 RSI 并计算两条动态阈值，标出振荡器的穿越信号。',
    plots: {
      '#0': 'DSL 上阈值', '#1': 'DSL 下阈值', '#2': 'DSL 振荡值',
      'plotshape#0': '向上信号点', 'plotshape#1': '向下信号点',
      'plotshape#2': '入场提示', 'plotshape#3': '退出提示',
    },
  },
  'supertrend-kivanc': {
    description: '用 ATR 跟踪趋势，根据方向反转生成回测信号。',
    plots: {
      'Up Trend': '上涨趋势线', 'Down Trend': '下跌趋势线',
      'UpTrend Begins': '上涨趋势起点', 'DownTrend Begins': '下跌趋势起点',
      Buy: '买入提示', Sell: '卖出提示',
    },
  },
  'opening-range': {
    description: '标出开盘区间的高低点、突破与价格目标。',
    plots: { 'Moving Average': '区间均线' },
  },
  'three-step-future': {
    description: '对三段历史价格求平均生成投影，并展示各段成交量差。',
    plots: { __polylines__: '历史路径投影', __tables__: '分段成交量' },
  },
  'smooth-price': {
    description: '对价格做平滑和标准化，标出振荡阈值与均值回归信号。',
    plots: {
      '#0': '上方动态阈值', '#1': '下方动态阈值', '#2': '正向参考线', '#3': '负向参考线',
      '#4': '零轴', '#7': '价格振荡值',
      'Mean Reversion Down': '向下均值回归', 'Strong Mean Reversion Down': '强向下回归',
      'Mean Reversion Up': '向上均值回归', 'Strong Mean Reversion Up': '强向上回归',
      'plotshape#4': '向上信号点', 'plotshape#5': '向下信号点',
    },
  },
  'luxalgo-volume-profile': {
    description: '按价格区间汇总成交量，显示成交最集中的价位。',
    plots: { 'Rolling POC': '滚动成交量峰值价位' },
  },
  'volume-profile': { description: '按固定窗口内的价格区间汇总成交量，标示成交量峰值。' },
  'support-resistance-mtf': { description: '标出多个周期的支撑、阻力区及其突破与回踩。' },
  'high-volume-boxes': {
    description: '结合价格枢轴和成交量差画出支撑阻力区。',
    plots: {
      'Resistance Holds': '阻力有效', 'Support Holds': '支撑有效',
      'Resistance as Support Holds': '阻力转支撑后有效', 'Support as Resistance Holds': '支撑转阻力后有效',
    },
  },
  powertrend: {
    description: '用成交量加权价格与区间过滤器识别趋势，生成模拟买卖信号。',
    plots: {
      'Volume Range': '量能区间中线', 'High Range': '区间上沿', 'Low Range': '区间下沿',
      'Bullish Trend Follow': '上涨趋势跟踪线', 'Bearish Trend Follow': '下跌趋势跟踪线',
      VWMA: '成交量加权均线', 'Buy Label': '买入提示', 'Sell Label': '卖出提示',
    },
  },
};

const defaultPlotLabels: Readonly<Record<string, string>> = {
  style_histogram: '柱状序列', style_columns: '柱状序列', hline: '水平参考线',
  shape: '形状标记', char: '字符标记', style_circles: '圆点标记', candle: 'K 线',
  fill: '区间填色', linefill: '区间填色', background: '背景填色', barcolor: 'K 线着色',
  label: '文字标注', drawing_line: '绘制线条', drawing_box: '区间框',
  drawing_polyline: '绘制折线', table: '数据表',
};
const presetNames = new Map(examples.map(({ id, name }) => [id, name]));

function presetLegend(presetId?: string): PresetLegend | undefined {
  return presetId && Object.hasOwn(presetLegends, presetId) ? presetLegends[presetId] : undefined;
}

function readableLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  return Array.from(value.replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, 60).join('');
}

export function legendScriptLabel(name: string, presetId?: string): { name: string; description?: string } {
  const title = readableLabel(name);
  const description = presetLegend(presetId)?.description;
  return {
    name: !title ? t('Pine 脚本') : presetId && presetNames.get(presetId) === title ? t(title) : title,
    description: description && t(description),
  };
}

function plotLabel(key: string, plot: Plot, plots: Readonly<Record<string, Plot>>, builtin: boolean): string {
  const suffix = /^(.*)#\d+$/.exec(key);
  const base = suffix?.[1] && Object.hasOwn(plots, suffix[1]) ? suffix[1] : key;
  const style = plot.options.style ?? 'style_line';
  const generated = /^(?:#\d+|__\w+__|(?:plot(?:shape|char|candle|bar)?|hline|fill|bgcolor|barcolor)(?:[#_]?\d+)?)$/i;
  const title = readableLabel((plot.options as Plot['options'] & { title?: unknown }).title) || readableLabel(base);
  if (title && !generated.test(title)) return builtin ? t(title) : title;
  const text = readableLabel(plot.options.text);
  if ((style === 'shape' || style === 'char') && /[\p{L}\p{N}]/u.test(text)) return text;
  return t(Object.hasOwn(defaultPlotLabels, style) ? defaultPlotLabels[style] : '曲线');
}

export function legendPlotLabels(plots: Readonly<Record<string, Plot>>, presetId?: string): Map<string, string> {
  const overrides = presetLegend(presetId)?.plots;
  const builtin = Boolean(presetId && presetNames.has(presetId));
  const candidates = Object.entries(plots).map(([key, plot]) => ({
    key,
    name: overrides && Object.hasOwn(overrides, key) ? t(overrides[key]) : plotLabel(key, plot, plots, builtin),
    visible: plot.data.length > 0 && plot.options.display !== 'none' && plot.options.display !== 0 && plot.options.display !== 'data_window',
  }));
  const total = new Map<string, number>();
  for (const { name, visible } of candidates) if (visible) total.set(name, (total.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(candidates.map(({ key, name, visible }) => {
    if (!visible || (total.get(name) ?? 0) < 2) return [key, name];
    let index = seen.get(name) ?? 0;
    do { index += 1; } while (total.has(`${name} ${index}`));
    seen.set(name, index);
    return [key, `${name} ${index}`];
  }));
}
