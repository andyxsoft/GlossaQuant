import { Console } from 'node:console';
import { pathToFileURL } from 'node:url';

globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });

const number = (value) => typeof value === 'number' && Number.isFinite(value);
const typeMap = { int: 'integer', float: 'float', bool: 'boolean', string: 'string', price: 'float' };
const commissionTypes = {
  'commission.percent': 'percent',
  'commission.cash_per_order': 'cash_per_order',
  'commission.cash_per_contract': 'cash_per_contract',
};
const quantityTypes = { fixed: 'strategy.fixed', cash: 'strategy.cash', percent_of_equity: 'strategy.percent_of_equity' };

function reject(message) { throw new Error(message); }

function checkedInputs(reference, discovered) {
  if (reference.length !== discovered.length) reject('两套引擎识别的输入数量不同。');
  return Object.fromEntries(reference.map((primary, index) => {
    const candidate = discovered[index];
    const explicitTitle = candidate.title && candidate.title !== candidate.id;
    if (primary.id !== `in_${index}` || candidate.id !== `input_${index}`
      || candidate.type !== typeMap[primary.type] || (explicitTitle && primary.title !== candidate.title)
      || primary.defaultValue !== candidate.default
      || (candidate.options?.length && !candidate.options.includes(primary.value))
      || (number(primary.value) && ((number(candidate.minval) && primary.value < candidate.minval)
        || (number(candidate.maxval) && primary.value > candidate.maxval)))) {
      reject(`无法在两套引擎间核对第 ${index + 1} 个输入的类型、默认值或范围。`);
    }
    return [candidate.id, primary.value];
  }));
}

function callArguments(syntax, from) {
  let depth = 1;
  const args = [];
  for (let index = from; index < syntax.length; index++) {
    const next = syntax[index];
    if ('([{'.includes(next)) depth++;
    if (')]}'.includes(next)) depth--;
    if ((depth === 1 && next === ',') || depth === 0) {
      args.push(syntax.slice(from, index).trim());
      from = index + 1;
    }
    if (!depth) return args;
  }
  return [];
}

function namedArgument(argument) {
  return /^(\w+)\s*=(?!=)\s*([\s\S]*)$/.exec(argument);
}

function executableSyntax(source) {
  const strings = new Map();
  return source.replace(/("""|''')[\s\S]*?(?:\1|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (token) => {
    if (token.startsWith('/')) return token.replace(/[^\r\n]/g, ' ');
    const contents = token.slice(1, -1);
    if (!strings.has(contents)) strings.set(contents, strings.size);
    return `"${strings.get(contents)}"`;
  });
}

const literalOrderId = (value) => /^"\d+"$/.test(value);
const literalPrice = (value) => /^\d+(?:\.\d+)?$/.test(value) && number(Number(value)) && Number(value) > 0;

function commonOrders(syntax) {
  if (/\bstrategy\s*\.\s*(?:order|cancel|cancel_all|risk|oca)\b/.test(syntax)) return false;
  let entryCount = 0;
  let marketExits = 0;
  let conditionalEntry = false;
  let lastEntry;
  let bracket;
  for (const call of syntax.matchAll(/\bstrategy\s*\.\s*(entry|exit|close|close_all)\s*\(/g)) {
    const [, order] = call;
    const entry = order === 'entry';
    const exit = order === 'exit';
    if (entry) entryCount++;
    const args = callArguments(syntax, call.index + call[0].length);
    const metadata = ['comment', 'alert_message', 'disable_alert'];
    const positional = entry ? ['id', 'direction', 'qty', 'limit', 'stop'] : exit ? ['id', 'from_entry'] : ['id', 'comment'];
    const common = entry ? [...positional, ...metadata]
      : exit ? ['id', 'from_entry', 'limit', 'stop', ...metadata] : ['id', ...metadata];
    const values = new Map();
    for (const [index, argument] of args.entries()) {
      const named = namedArgument(argument);
      const parameter = named?.[1] ?? positional[index];
      if (!common.includes(parameter) || values.has(parameter)) return false;
      values.set(parameter, named?.[2] ?? argument);
    }
    const id = values.get('id');
    const limit = values.get('limit');
    const stop = values.get('stop');
    if (entry) {
      const prices = [limit, stop].filter((price) => price !== undefined && price !== 'na');
      if (prices.length > 1 || (prices.length && !literalOrderId(id))) return false;
      conditionalEntry ||= prices.length > 0;
      lastEntry = { id, direction: values.get('direction')?.replace(/\s/g, '') };
    } else if (exit) {
      const from = values.get('from_entry');
      if (bracket || !literalOrderId(id) || !literalOrderId(from) || !literalPrice(limit) || !literalPrice(stop)) return false;
      bracket = { id, from, limit: Number(limit), stop: Number(stop) };
    } else {
      marketExits++;
    }
  }
  if (!conditionalEntry && !bracket) return true;
  if (bracket) {
    if (!lastEntry || conditionalEntry || marketExits || bracket.from !== lastEntry.id || bracket.id === lastEntry.id) return false;
    const { direction } = lastEntry;
    if (direction !== 'strategy.long' && direction !== 'strategy.short') return false;
    if (direction === 'strategy.long' ? bracket.limit <= bracket.stop : bracket.limit >= bracket.stop) return false;
  }
  const declaration = /^\s*strategy\s*\(/m.exec(syntax);
  if (entryCount !== 1 || !declaration) return false;
  // The independent compiler omits limit queue settings from its metadata.
  // Check the source and reserve later positional settings for a separate audit.
  return callArguments(syntax, declaration.index + declaration[0].length).every((argument, index) => {
    const named = namedArgument(argument);
    return named ? named[1] !== 'backtest_fill_limits_assumption' || named[2] === '0' : index < 3;
  });
}

function verifySettings(source, reference, metadata) {
  const syntax = executableSyntax(source);
  const otherData = /\b(?:request|syminfo|barstate|session)\s*\.|\btime_close\b|\btime\s*\(|^\s*import\s+/m;
  if (!commonOrders(syntax) || otherData.test(syntax)) {
    reject('独立复核支持市价单、单个固定 ID 的限价或止损入场，以及固定价格的整仓止盈止损。多组委托、排队假设、部分退出和额外行情或时钟信息未覆盖。');
  }
  if (metadata.kind !== 'strategy' || reference.processOrdersOnClose || reference.calcOnOrderFills
    || metadata.calc_on_every_tick || metadata.calc_on_order_fills || metadata.calc_on_every_history_tick
    || metadata.process_orders_on_close || metadata.calc_bars_count
    || (metadata.pyramiding ?? 0) > 1 || /\buse_bar_magnifier\s*=\s*true\b/.test(syntax)) {
    reject('当前复核使用确认 K 线、下一根起生效的委托与单笔持仓。');
  }
  const commission = commissionTypes[metadata.commission_type];
  if (!commission || commission !== reference.commissionType || (metadata.commission_value ?? 0) !== reference.commissionValue) {
    reject('两套引擎的手续费类型或数值不一致。');
  }
  if (metadata.currency && metadata.currency !== reference.currency) {
    reject('两套引擎的账户币种不一致。');
  }
  if (reference.overrides?.default_qty_type !== undefined && metadata.default_qty_type !== quantityTypes[reference.overrides.default_qty_type]
    || reference.overrides?.default_qty_value !== undefined && metadata.default_qty_value !== reference.overrides.default_qty_value) {
    reject('独立引擎没有应用本次覆盖的下单设置。');
  }
}

function validateSlippage(dataset, reference, metadata) {
  const { slippage, tickSize } = reference;
  if (!Number.isSafeInteger(slippage) || slippage < 0 || slippage !== (metadata.slippage ?? 0)) {
    reject('两套引擎的滑点 tick 数不同或无效。');
  }
  if (tickSize !== undefined && (!number(tickSize) || tickSize <= 0)) reject('模拟最小变动价位须为正数。');
  if (!slippage) return;
  if (tickSize === undefined) reject('非零滑点复核需要显式的模拟最小变动价位。');
  const aligned = (price) => {
    const units = price / tickSize;
    const nearest = Math.round(units);
    return Number.isSafeInteger(nearest) && Math.abs(units - nearest) <= Math.min(1e-5, Math.abs(units) * Number.EPSILON * 4);
  };
  if (dataset.candles.some(({ open, high, low, close }) => ![open, high, low, close].every(aligned))) {
    reject('冻结行情的开高低收不符合指定的最小变动价位，无法复核滑点。');
  }
}

function tradeTime(time, barsByTime) {
  const seconds = time / 1000;
  if (!barsByTime.has(seconds)) reject('独立引擎报告了无法对应冻结 K 线的成交时间。');
  return seconds;
}

function normalizeResult(result, dataset, reference, inputs) {
  if (result.errors?.length || result.droppedArguments?.length || result.derivedRequests?.length
    || result.warnings?.length || result.barsProcessed !== dataset.candles.length
    || result.performance?.initialCapital !== reference.initialCapital) {
    reject('独立引擎无法完整处理相同行情、资金和脚本设置。');
  }
  const { trades, position, meta } = result;
  const barsByTime = new Set(dataset.candles.map(({ time }) => time));
  let peak = reference.initialCapital;
  let maxDrawdown = 0;
  let maxDrawdownPercent = 0;
  if (result.equity.length !== dataset.candles.length) reject('独立引擎未返回完整逐根净值。');
  const equity = result.equity.map((item, index) => {
    const time = tradeTime(item.time, barsByTime);
    if (time !== dataset.candles[index].time || !number(item.equity)) reject('独立引擎净值时间或数值无效。');
    peak = Math.max(peak, item.equity);
    maxDrawdown = Math.max(maxDrawdown, peak - item.equity);
    if (peak > 0) maxDrawdownPercent = Math.max(maxDrawdownPercent, (peak - item.equity) / peak * 100);
    return { time, value: item.equity };
  });
  const closedTrades = trades.map((trade, index) => ({
    id: `openpine-closed-${index}`, entryId: trade.entryId ?? trade.id,
    entryTime: tradeTime(trade.entryTime, barsByTime), entryPrice: trade.entryPrice,
    size: Math.abs(trade.qty) * (trade.direction === 'short' ? -1 : 1), commission: trade.commission ?? 0,
    exitId: trade.exitId ?? trade.id, exitTime: tradeTime(trade.exitTime, barsByTime),
    exitPrice: trade.exitPrice, profit: trade.pnl,
  }));
  const openEntries = position.size
    ? (position.entries?.length ? position.entries : [{
      id: position.entryId, qty: position.size, time: position.entryTime,
      price: position.avgPrice, commission: position.entryCommission,
    }])
    : [];
  const openTrades = openEntries.map((entry, index) => ({
    id: `openpine-open-${index}`, entryId: entry.id ?? '',
    entryTime: tradeTime(entry.time, barsByTime), entryPrice: entry.price,
    size: Math.abs(entry.qty) * Math.sign(position.size), commission: entry.commission ?? 0,
  }));
  if ([...closedTrades, ...openTrades].some((trade) =>
    ![trade.entryPrice, trade.size, trade.commission].every(number)
    || ('exitPrice' in trade && ![trade.exitPrice, trade.profit].every(number)))) {
    reject('独立引擎成交记录缺少价格、数量、费用或盈亏。');
  }
  const plots = Object.create(null);
  for (const series of result.series.filter(({ type }) => type === 'line').slice(0, 60)) {
    const title = series.title || series.id;
    if (Object.hasOwn(plots, title)) continue;
    plots[title] = {
      data: dataset.candles.map((bar, index) => ({
        time: bar.time * 1000, value: number(series.data[index]?.value) ? series.data[index].value : null,
      })),
      options: { color: series.color, linewidth: series.linewidth, overlay: series.pane === 'main' },
    };
  }
  const netProfit = closedTrades.reduce((sum, trade) => sum + trade.profit, 0);
  const finalEquity = equity.at(-1).value;
  return {
    overlay: Boolean(meta.overlay), plots, inputs,
    strategy: {
      initialCapital: result.performance.initialCapital, finalEquity, netProfit,
      openProfit: position.size ? finalEquity - result.performance.initialCapital - netProfit : 0,
      maxDrawdown, maxDrawdownPercent, currency: reference.currency,
      wins: closedTrades.filter(({ profit }) => profit > 0).length, positionSize: position.size,
      processOrdersOnClose: false, calcOnOrderFills: false, slippage: reference.slippage,
      ...(reference.tickSize !== undefined ? { tickSize: reference.tickSize } : {}),
      commissionType: commissionTypes[meta.commission_type], commissionValue: meta.commission_value ?? 0,
      equity, closedTrades, openTrades, warnings: ['独立引擎的最大回撤按逐根收盘净值统计。'],
    },
  };
}

async function run(request, modulePath) {
  const { Session } = await import(pathToFileURL(modulePath).href);
  const { dataset, source, inputs, reference } = request;
  if (!dataset.hasVolume) reject('此验收需要两个引擎共同使用的成交量字段。');
  const session = new Session();
  const timeframe = dataset.pineTimeframe ?? (dataset.interval === 86400 ? 'D'
    : dataset.interval % 60 === 0 ? String(dataset.interval / 60) : `${dataset.interval}S`);
  session.setChart({ symbol: 'LOCAL:CSV', timeframe, timezone: 'Etc/UTC', currency: reference.currency,
    ...(reference.tickSize !== undefined ? { mintick: reference.tickSize } : {}) });
  const compiled = session.compile(source);
  const issue = compiled.errors?.find(({ severity }) => severity === 'error');
  if (issue || !compiled.meta) reject(`OpenPineScript 无法编译该源码。${issue ? ` ${issue.message.slice(0, 260)}` : ''}`);
  if (!commonOrders(executableSyntax(source))) reject('该策略的委托类型不在独立复核范围内。');
  session.setInputs(checkedInputs(inputs, compiled.inputs));
  if (reference.overrides) {
    const properties = { ...reference.overrides };
    if (properties.commission_type) {
      properties.commission_type = Object.keys(commissionTypes).find(key => commissionTypes[key] === properties.commission_type);
    }
    if (properties.default_qty_type) properties.default_qty_type = quantityTypes[properties.default_qty_type];
    if (Object.keys(properties).some(key => !compiled.properties.some(property => property.key === key))) {
      reject('独立引擎不支持本次覆盖的交易设置。');
    }
    session.setProperties(properties);
  }
  const frozenBars = dataset.candles.map(({ time, open, high, low, close, volume }) =>
    ({ time: time * 1000, open, high, low, close, volume }));
  const result = session.runHistory(frozenBars);
  verifySettings(source, reference, result.meta);
  validateSlippage(dataset, reference, result.meta);
  return normalizeResult(result, dataset, reference, inputs);
}

try {
  let input = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) {
    input += chunk;
    if (Buffer.byteLength(input) > 20 * 1024 * 1024) reject('独立复核输入过大。');
  }
  const result = await run(JSON.parse(input), process.argv[2]);
  const output = JSON.stringify({ result });
  if (Buffer.byteLength(output) > 24 * 1024 * 1024) reject('独立复核输出过大，请缩短样本。');
  process.stdout.write(output);
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error instanceof Error ? error.message.slice(0, 520) : '独立引擎运行失败。' }));
}
