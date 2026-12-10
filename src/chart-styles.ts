export const chartStyleOptions = [
  { value: 'candles', label: 'K 线' },
  { value: 'hollow-candles', label: '空心 K 线' },
  { value: 'volume-candles', label: '成交量 K 线' },
  { value: 'heikin-ashi', label: '平均 K 线' },
  { value: 'bars', label: 'OHLC 棒形图' },
  { value: 'high-low', label: '最高最低图' },
  { value: 'line', label: '折线图' },
  { value: 'line-markers', label: '带点折线' },
  { value: 'step-line', label: '阶梯线' },
  { value: 'area', label: '面积图' },
  { value: 'hlc-area', label: '高低收面积图' },
  { value: 'columns', label: '价格柱状图' },
  { value: 'baseline', label: '基准线图' },
] as const;
export type ChartStyle = typeof chartStyleOptions[number]['value'];

export function readChartStyle(value: unknown): ChartStyle {
  return chartStyleOptions.find((style) => style.value === value)?.value ?? 'candles';
}
