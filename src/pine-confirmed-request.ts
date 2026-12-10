import type { Context, Indicator, Kline } from 'pinets';
import { parsePineMarketPeriod, type LocalPineMarket } from './pine-market';
import { pineRequestPriceSources } from './pine-strategy-requests';

const argumentNames = ['symbol', 'timeframe', 'expression', 'gaps', 'lookahead', 'ignore_invalid_symbol', 'currency', 'calc_bars_count'] as const;

function parameter(argument: unknown): argument is [unknown, string] {
  return Array.isArray(argument) && argument.length === 2 && typeof argument[1] === 'string';
}

function argumentAt(args: unknown[], name: typeof argumentNames[number]) {
  const last = args.at(-1);
  const named = last && typeof last === 'object' && Object.getPrototypeOf(last) === Object.prototype
    && argumentNames.some((key) => Object.hasOwn(last, key));
  if (named && Object.hasOwn(last as object, name)) return (last as Record<string, unknown>)[name];
  const index = argumentNames.indexOf(name);
  return index < args.length - Number(Boolean(named)) ? args[index] : undefined;
}

function confirmedIndex(length: number, time: number, closeAt: (index: number) => number) {
  let from = 0;
  let to = length;
  while (from < to) {
    const index = (from + to) >>> 1;
    if (closeAt(index) <= time) from = index + 1;
    else to = index;
  }
  return from - 1;
}

type PriceSource = typeof pineRequestPriceSources[number];

function priceSourceValue(bar: Kline, source: PriceSource) {
  switch (source) {
    case 'hl2': return (bar.high + bar.low) / 2;
    case 'hlc3': return (bar.high + bar.low + bar.close) / 3;
    case 'ohlc4': return (bar.open + bar.high + bar.low + bar.close) / 4;
    case 'hlcc4': return (bar.high + bar.low + 2 * bar.close) / 4;
    default: return bar[source];
  }
}

function collection(value: unknown): boolean {
  return Array.isArray(value) ? value.some(collection) : value !== null && typeof value === 'object';
}

interface SecondaryValues {
  data?: { closeTime?: { data?: number[] } };
  params?: Record<string, unknown[]>;
}

export function prepareConfirmedMarketRequests(script: Indicator, market: LocalPineMarket, protectedRun: boolean) {
  const prepared = script.prepare();
  const { fn } = prepared;
  const contexts = new WeakSet<Context>();
  prepared.fn = Object.assign((context: Context) => {
    if (!context.isSecondaryContext && !contexts.has(context)) {
      contexts.add(context);
      const request = context.pine.request;
      const original = request.security as (...args: unknown[]) => Promise<unknown>;
      const param = request.param.bind(request);
      const offsets = new Map<string, { source: PriceSource; offset: number }>();
      // PineTS emits request.param(series, offset, id) for a history reference.
      // Use the original price series identity rather than its current value.
      const priceSeries = new Map<unknown, PriceSource>(pineRequestPriceSources
        .map((name) => [context.data[name], name] as const).filter(([series]) => series !== undefined));
      request.param = (series: unknown, offset: unknown, id?: string) => {
        const source = priceSeries.get(series);
        if (id && source && typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0) {
          offsets.set(id, { source, offset });
        } else if (id) offsets.delete(id);
        return param(series, offset, id);
      };
      const chartBars = context.marketData as Kline[];
      const base = parsePineMarketPeriod(context.timeframe);
      request.security = async (...args: unknown[]) => {
        const value = (name: typeof argumentNames[number]): unknown => {
          const input = argumentAt(args, name);
          return parameter(input) ? input[0] : input;
        };
        const ignore = value('ignore_invalid_symbol') === true;
        const unavailable = (error: unknown) => {
          if (!ignore || protectedRun) throw error;
          market.warnings.add(error instanceof Error ? error.message : String(error));
          return NaN;
        };
        const symbol = market.cacheSymbol(value('symbol'));
        if (!symbol) return unavailable(new Error('跨周期请求仅能读取当前长桥标的'));
        const requestedTimeframe = value('timeframe');
        if (typeof requestedTimeframe !== 'string') return unavailable(new Error('Pine 跨周期需要有效的周期字符串'));
        const timeframe = requestedTimeframe || context.timeframe;
        const target = parsePineMarketPeriod(timeframe);
        if (!target) return unavailable(new Error(`当前无法读取 ${timeframe} 周期`));
        const lookahead = value('lookahead');
        const historical = lookahead === true || lookahead === 'lookahead_on';
        if (target.key === base?.key) {
          if (protectedRun || historical) throw new Error('跨周期策略需要严格高于图表的目标周期');
          return original(...args);
        }
        if (!historical && lookahead !== undefined && lookahead !== false && lookahead !== 'lookahead_off') {
          return unavailable(new Error('跨周期策略请求须使用 barmerge.lookahead_off 或受支持的 barmerge.lookahead_on'));
        }
        const currency = value('currency');
        if (currency !== undefined && currency !== 'NONE' && currency !== '') {
          return unavailable(new Error('长桥跨周期请求暂不支持货币转换'));
        }
        const expression = argumentAt(args, 'expression');
        if (!parameter(expression)) throw new Error('无法识别 Pine 跨周期表达式');
        const id = expression[1];
        const current = chartBars[context.idx];
        const gaps = value('gaps');
        if (historical) {
          const input = offsets.get(id);
          if (!input) throw new Error('barmerge.lookahead_on 需要内置价量序列和正整数历史偏移，例如 close[1]');
          if (gaps !== undefined && gaps !== false && gaps !== 'gaps_off') throw new Error('跨周期策略请求须使用 barmerge.gaps_off');
          try {
            const higher = market.confirmedMarketSeries(timeframe);
            if (!higher.length) market.warnings.add(`当前长桥样本缺少完整的 ${timeframe} 周期 K 线。`);
            // [1] becomes available on the first chart bar after the previous
            // higher bar closes. No next higher bar is required in the sample.
            const index = confirmedIndex(higher.length, current.openTime, (index) => higher[index].closeTime) + 1 - input.offset;
            const bar = higher[index];
            return bar ? priceSourceValue(bar, input.source) : NaN;
          } catch (error) { return unavailable(error); }
        }
        // PineTS 0.13.1 evaluates the expression in a secondary context. Its
        // built-in merge returns na when no higher bar contains the chart open.
        // Reuse the evaluated series but align it by actual confirmed close.
        const key = `${symbol}_${timeframe}_${id}`;
        if (!context.cache[key]) {
          try {
            if (!market.confirmedMarketSeries(timeframe).length) {
              market.warnings.add(`当前长桥样本缺少完整的 ${timeframe} 周期 K 线。`);
              return NaN;
            }
            await original(...args);
          } catch (error) { return unavailable(error); }
        }
        const cached = context.cache[key] as { context?: SecondaryValues; failed?: boolean } | undefined;
        if (cached?.failed && ignore && !protectedRun) return NaN;
        const closes = cached?.context?.data?.closeTime?.data;
        const rows = cached?.context?.params?.[id];
        const close = current?.closeTime;
        if (!closes || !rows || close === undefined) throw new Error('无法对齐 Pine 跨周期收盘结果');
        const index = confirmedIndex(closes.length, close, (index) => closes[index]);
        if (index < 0) return NaN;
        if ((gaps === true || gaps === 'gaps_on') && closes[index] <= (chartBars[context.idx - 1]?.closeTime ?? -Infinity)) return NaN;
        const output = rows[index];
        if (protectedRun && output !== undefined && typeof output !== 'number') throw new Error('跨周期策略只支持标量行情值');
        if (collection(output)) market.warnings.add('跨周期集合对象由 PineTS 求值，其历史状态可能随样本变化。');
        return Array.isArray(output) ? [output] : output ?? NaN;
      };
    }
    return fn(context);
  }, fn);
}
