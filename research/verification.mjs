const signalTitle = /^(?:decision|signal|entry signal|exit signal|信号|决策|买入信号|卖出信号)$/i;
const closeEnough = (left, right) => left === right
  || (Number.isFinite(left) && Number.isFinite(right)
    && Math.abs(left - right) <= 1e-6 + 1e-10 * Math.max(Math.abs(left), Math.abs(right)));

function compareRows(field, left, right, keys) {
  const checked = Math.min(left.length, right.length);
  for (let index = 0; index < checked; index++) {
    const key = keys.find((key) => !closeEnough(left[index][key], right[index][key]));
    if (key) return {
      field, status: 'difference', checked: index + 1, first_difference: {
        index, key, time: left[index].time ?? left[index].entryTime,
        primary: left[index][key], secondary: right[index][key],
      },
    };
  }
  if (left.length !== right.length) {
    return {
      field, status: 'difference', checked,
      first_difference: { index: checked, key: 'count', primary: left.length, secondary: right.length },
    };
  }
  return { field, status: 'matched', checked };
}

function sharedPlots(primary, candidate) {
  const results = [];
  const titles = new Map();
  for (const [key, plot] of Object.entries(primary.plots ?? {})) {
    const title = plot.title || key;
    titles.set(title, titles.has(title) ? undefined : plot);
  }
  for (const [title, plot] of Object.entries(candidate.plots ?? {})) {
    const original = titles.get(title);
    if (!Array.isArray(original?.data) || original.data.some(({ value }) =>
      value != null && !['number', 'boolean'].includes(typeof value))) continue;
    const left = new Map(original.data.map(({ time, value }) => [time, value == null ? null : +value]));
    if (!plot.data.some(({ time }) => left.has(time))) continue;
    const primaryPoints = plot.data.map(({ time }) => ({ time: time / 1000, value: left.get(time) ?? null }));
    const secondaryPoints = plot.data.map(({ time, value }) => ({ time: time / 1000, value }));
    results.push({
      ...compareRows(`plot:${title}`, primaryPoints, secondaryPoints, ['value']),
      kind: signalTitle.test(title) ? 'signal' : 'indicator',
    });
  }
  return results;
}

export function compareIndependentResults(primary, candidate) {
  const original = primary.strategy;
  const second = candidate.strategy;
  const entry = ['entryTime', 'entryPrice', 'size', 'commission'];
  const exit = [...entry, 'exitTime', 'exitPrice', 'profit'];
  const plots = sharedPlots(primary, candidate);
  const comparisons = [
    compareRows('closed_trades', original.closedTrades, second.closedTrades, exit),
    compareRows('open_trades', original.openTrades, second.openTrades, entry),
    compareRows('equity', original.equity, second.equity, ['time', 'value']),
    compareRows('position_size', [original], [second], ['positionSize']),
    ...plots,
  ];
  const coverage = ['已平仓逐笔记录', '未平仓记录', '逐根账户净值', '期末仓位'];
  if (plots.some(({ kind }) => kind === 'indicator')) coverage.push('两边同名数值指标');
  if (plots.some(({ kind }) => kind === 'signal')) coverage.push('两边同名显式信号');
  const notes = [
    '逐笔记录比较冻结 K 线标签、成交价、数量、合计费用与盈亏。',
    '量价金额容差为绝对 0.000001 加相对 1e-10。',
    '原始委托、盘口、实际交易所成交时点、日历与公司行动未纳入本次核对。',
    ...(plots.some(({ kind }) => kind === 'signal') ? [] : ['没有同名显式信号输出，内部信号未核对。']),
  ];
  return {
    status: comparisons.some(({ status }) => status === 'difference') ? 'difference' : 'matched',
    coverage,
    comparisons,
    notes,
  };
}
