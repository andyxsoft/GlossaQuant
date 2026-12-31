import type { Preset } from './examples';
import halftrend from './presets/halftrend.pine?raw';
import atr from './presets/interactive-atr.pine?raw';
import gaussian from './presets/gaussian-trend-filter.pine?raw';
import variation from './presets/volume-variation-index.pine?raw';
import dsl from './presets/dsl-oscillator.pine?raw';
import supertrend from './presets/supertrend-kivanc.pine?raw';
import fixedProfile from './presets/fixed-range-volume-profile.pine?raw';
import mtf from './presets/support-resistance-mtf.pine?raw';
import boxes from './presets/high-volume-boxes.pine?raw';
import powertrend from './presets/powertrend.pine?raw';
import chandelierExit from './presets/chandelier-exit.pine?raw';
import squeezeMomentum from './presets/squeeze-momentum-lazybear.pine?raw';
import donchianChannel from './presets/donchian-channel-rafaelpiccolo.pine?raw';
import rsi2 from './presets/rsi-2-tomazetti.pine?raw';

const published: readonly Preset[] = [
  {
    id: 'interactive-atr', category: '风险', topics: ['波动'], aliases: ['ATR Stop', 'ATR 止损'], name: '交互式 ATR 止损', kind: 'indicator', source: atr, author: 'TanHef',
    sourceUrl: 'https://www.tradingview.com/script/gUXnDioT-Interactive-ATR-Stop-Loss-TANHEF/',
    anchor: { price: 'in_0', time: 'in_1' }, minBars: 15,
  },
  {
    id: 'gaussian-trend', category: '趋势', aliases: ['Gaussian Filter'], name: '平滑高斯趋势滤波', kind: 'indicator', source: gaussian, author: 'AlgoAlpha',
    sourceUrl: 'https://www.tradingview.com/script/mCGycOyz-Smoothed-Gaussian-Trend-Filter-AlgoAlpha/',
    hint: '5 分钟演示可查看默认的全部周期；较粗的行情无法生成细周期',
  },
  {
    id: 'volume-variation', category: '量价', aliases: ['Volume Variation'], name: '成交量变化指数', kind: 'indicator', source: variation, author: 'The Quant Science',
    sourceUrl: 'https://www.tradingview.com/script/ZfAEZqOJ-Volume-Variation-Index-Indicator/', volume: true,
  },
  {
    id: 'dsl-oscillator', category: '动量', aliases: ['DSL Oscillator'], name: 'DSL 振荡器', kind: 'indicator', source: dsl, author: 'BigBeluga',
    sourceUrl: 'https://www.tradingview.com/script/bVMgRGq8-DSL-Oscillator-BigBeluga/',
  },
  {
    id: 'supertrend-kivanc', category: '趋势', aliases: ['超级趋势策略'], name: 'SuperTrend STRATEGY', kind: 'strategy', source: supertrend, author: 'KivancOzbilgic',
    sourceUrl: 'https://www.tradingview.com/script/P5Gu6F8k/', hint: '由原版 Pine v4 迁移到 v5',
  },
  {
    id: 'volume-profile', category: '量价', aliases: ['Volume Profile', '筹码分布', 'FRVP'], name: '固定区间成交量分布', kind: 'indicator', source: fixedProfile, author: 'LonesomeTheBlue',
    sourceUrl: 'https://www.tradingview.com/script/kIY0znXs-Volume-Profile-Fixed-Range/', volume: true, minBars: 150,
  },
  {
    id: 'support-resistance-mtf', category: '支撑阻力', aliases: ['MTF', 'Support Resistance', '支撑位', '压力位'], name: '多周期支撑阻力', kind: 'indicator', source: mtf, author: 'Flux Charts',
    sourceUrl: 'https://www.tradingview.com/script/3WgfGErN-Support-and-Resistance-MTF-Flux-Charts/',
    hint: '默认显示当前周期，日线和周线可在脚本参数启用',
  },
  {
    id: 'high-volume-boxes', category: '支撑阻力', topics: ['量价'], aliases: ['放量支撑', 'Support Resistance', '压力位'], name: '高成交量支撑阻力区', kind: 'indicator', source: boxes, author: 'ChartPrime',
    sourceUrl: 'https://www.tradingview.com/script/Uz2AJ0i4-Support-and-Resistance-High-Volume-Boxes-ChartPrime/', volume: true,
  },
  {
    id: 'powertrend', category: '量价', topics: ['趋势'], name: 'Powertrend 量能区间策略', kind: 'strategy', source: powertrend, author: 'wbburgin',
    sourceUrl: 'https://www.tradingview.com/script/45FlB2qH-Powertrend-Volume-Range-Filter-Strategy-wbburgin/',
    volume: true, minBars: 599, hint: '默认双重平滑需要约 599 根 K 线；可用 5 分钟演示',
  },
  {
    id: 'chandelier-exit-everget', category: '风险', topics: ['趋势'], aliases: ['CE', 'ATR 止损', '跟踪止损', '移动止损', 'Trailing Stop'], name: 'Chandelier Exit 吊灯止损', kind: 'indicator', source: chandelierExit, author: 'everget',
    sourceUrl: 'https://www.tradingview.com/script/AqXxNS7j-Chandelier-Exit-everget/',
    license: 'GPL-3.0', minBars: 22,
  },
  {
    id: 'squeeze-momentum-lazybear', category: '动量', topics: ['波动'], aliases: ['SQZMOM', 'Squeeze Momentum', '挤压动量'], name: 'Squeeze Momentum 波动挤压', kind: 'indicator', source: squeezeMomentum, author: 'LazyBear',
    sourceUrl: 'https://www.tradingview.com/script/nqQ1DT5a-Squeeze-Momentum-Indicator-LazyBear/', minBars: 39,
  },
  {
    id: 'donchian-channel-rafaelpiccolo', category: '突破', aliases: ['唐奇安通道', 'Donchian Channel'],
    name: 'Donchian Channel 通道突破', kind: 'strategy', source: donchianChannel, author: 'RafaelPiccolo',
    sourceUrl: 'https://www.tradingview.com/script/ZZ0T9Wc7-Donchian-Channel-Strategy/', minBars: 21,
  },
  {
    id: 'rsi-2-tomazetti', category: '均值回归', topics: ['动量'], aliases: ['RSI-2', 'RSI2'],
    name: 'RSI-2 均值回归', kind: 'strategy', source: rsi2, author: 'Tomazetti',
    sourceUrl: 'https://www.tradingview.com/script/iHSFQFog/', minBars: 200,
  },
  {
    id: 'halftrend', category: '趋势', name: 'HalfTrend 半趋势', kind: 'indicator', aliases: ['HalfTrend', '半趋势'], source: halftrend,
    author: 'everget', sourceUrl: 'https://www.tradingview.com/script/U1SJ8ubc-HalfTrend-everget/',
    license: 'GPL-3.0', minBars: 100, description: '沿局部高低点跟踪转势。上下轨与箭头需预热 100 根 ATR。',
  },
];

export const communityPresets: readonly Preset[] = published.map((preset) => ({ license: 'MPL 2.0', ...preset }));
