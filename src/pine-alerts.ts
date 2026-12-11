import type { Context, Indicator, PineTS } from 'pinets';
import type { Candle, Dataset } from './data';
import type { PineAlertEvent, PineResult, Plot } from './pine';

type AlertResult = Pick<PineResult, 'alertConditions' | 'hasAlertCalls' | 'alertEvents'>;
type PlotSite = { id: string; size: number };
type RuntimePlot = Plot & { title?: string; _callsiteId?: string };

function callsiteId(tokens: string[], start: number) {
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '(') depth++;
    if (token === ')' && --depth === 0) return;
    if (token === '__callsiteId' && depth === 1 && tokens[index + 1] === ':') {
      return /^["']([\w#]+)["']$/.exec(tokens[index + 2])?.[1];
    }
  }
}

function inspectAlertCalls(fn: Function, indicator: boolean) {
  // PineTS does not export its AST. Scan the prepared JS tokens for its built-ins and
  // injected callsite IDs, with literals and comments consumed as whole tokens.
  const tokens = fn.toString().match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[$\w]+|[^\s]/g)
    ?.filter((token) => !token.startsWith('//') && !token.startsWith('/*')) ?? [];
  let depth = 0;
  let conditions = 0;
  let hasAlertCalls = false;
  const plots: PlotSite[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token === '{') depth++;
    if (token === '}') depth--;
    const [link, method, open] = [tokens[index + 1], tokens[index + 2], tokens[index + 3]];
    if (!hasAlertCalls && token === 'alert' && link === '.' && method === 'any' && open === '(') {
      hasAlertCalls = /^alert_\d+$/.test(callsiteId(tokens, index + 3) ?? '');
    }
    if (!indicator) continue;
    if (token === 'alertcondition' && link === '(') {
      if (depth !== 1) throw new Error('alertcondition() 只能在指标的全局作用域中声明');
      conditions++;
    }
    const plot = token === 'plot' && link === '.' && method === 'any' && open === '(';
    const alternate = link === '(' && /^(plotshape|plotchar|plotarrow|plotbar|plotcandle)$/.test(token);
    if (plot || alternate) {
      const id = callsiteId(tokens, index + (plot ? 3 : 1));
      if (id) plots.push({ id, size: token === 'plotbar' || token === 'plotcandle' ? 4 : 1 });
    }
  }
  return { conditions, hasAlertCalls, plots };
}

function conditionTitle(context: Context, args: unknown[]) {
  const last = args.at(-1);
  const named = last && typeof last === 'object' && Object.getPrototypeOf(last) === Object.prototype
    ? last as { title?: unknown } : undefined;
  const positional = args.length - Number(Boolean(named)) > 1 ? args[1] : undefined;
  const title = context.get(named?.title ?? positional, 0);
  return typeof title === 'string' && title ? title : 'Alert';
}

function formatTime(milliseconds: number) {
  return new Date(milliseconds).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function plotText(plot: RuntimePlot | undefined, time: number, component?: number) {
  const latest = plot?.data.at(-1);
  if (!latest || latest.time !== time * 1000) return;
  const data = latest.value;
  const value = component !== undefined && Array.isArray(data) ? data[component] : data;
  if (typeof value === 'boolean') return value ? '1' : '0';
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

function alertMessage(message: string, candle: Candle, dataset: Dataset, timeframe: string,
  plots: RuntimePlot[], sites: PlotSite[], now: number) {
  const ticker = /^(\.?[A-Z0-9][A-Z0-9.-]{0,22})\.(US|HK|SH|SZ|SG)$/.exec(dataset.name)?.[1];
  const values: Record<string, string | undefined> = {
    ticker, interval: timeframe.replace(/^([DWM])$/, '1$1'),
    open: String(candle.open), high: String(candle.high), low: String(candle.low), close: String(candle.close),
    volume: dataset.hasVolume ? String(candle.volume) : undefined,
    time: formatTime(candle.time * 1000), timenow: formatTime(now),
  };
  const byCallsite = new Map(plots.map((plot) => [plot._callsiteId, plot]));
  const ordered = sites.flatMap(({ id, size }) => {
    const plot = byCallsite.get(id);
    return Array.from({ length: size }, (_, index) => ({ plot, component: size > 1 ? index : undefined }));
  });
  return message.replace(/\{\{([^{}]+)\}\}/g, (literal, key: string) => {
    if (Object.hasOwn(values, key)) return values[key] ?? literal;
    const indexed = /^plot_([0-9]|1[0-9])$/.exec(key);
    if (indexed) {
      const match = ordered[Number(indexed[1])];
      return plotText(match?.plot, candle.time, match?.component) ?? literal;
    }
    const named = /^plot\("(.+)"\)$/.exec(key);
    const match = named && ordered.slice(0, 20).find(({ plot, component }) => component === undefined && plot?.title === named[1]);
    return match ? plotText(match.plot, candle.time) ?? literal : literal;
  });
}

export function preparePineAlerts(engine: PineTS, script: Indicator, indicator: boolean, confirmedBars: boolean,
  realtimeAlert: boolean) {
  const prepared = script.prepare();
  const { conditions, hasAlertCalls, plots } = inspectAlertCalls(prepared.fn, indicator);
  const alertConditions: NonNullable<PineResult['alertConditions']> = [];
  if (conditions || hasAlertCalls) engine.setAlertMode('realtime');

  if (conditions || confirmedBars || realtimeAlert) {
    const { fn } = prepared;
    const contexts = new WeakSet<Context>();
    prepared.fn = Object.assign((context: Context) => {
      if (!context.isSecondaryContext && !contexts.has(context)) {
        contexts.add(context);
        if (confirmedBars) {
          // The native market reader proved this input closed. Preserve the original
          // timestamps exposed to the script, including time_close.
          Object.defineProperty(context.pine.barstate, 'isconfirmed', { value: true });
        } else if (realtimeAlert) {
          const barstate = context.pine.barstate;
          Object.defineProperties(barstate, {
            isconfirmed: { get: () => !barstate.islast },
            islastconfirmedhistory: { get: () => context.idx === context.length - 2 },
          });
        }
        if (conditions) {
          const original = context.pine.alertcondition;
          context.pine.alertcondition = (...args: unknown[]) => {
            if (alertConditions.length < conditions) {
              const id = `alertcondition:${alertConditions.length}`;
              alertConditions.push({ id, title: conditionTitle(context, args) });
            }
            original(...args);
          };
        }
      }
      return fn(context);
    }, fn);
  }

  return (context: Context, dataset: Dataset, timeframe: string): AlertResult => {
    if (!conditions && !hasAlertCalls) return {};
    const alertEvents: PineAlertEvent[] = [];
    const candle = dataset.candles.at(-1);
    if (candle && (realtimeAlert || context.pine.barstate.isconfirmed)) {
      const runtimePlots: RuntimePlot[] = Object.values(context.plots);
      const now = Date.now();
      for (const event of context.alerts) {
        const time = Math.floor(event.time / 1000);
        if (time !== candle.time) continue;
        const message = typeof event.message === 'string' ? event.message : '';
        if (event.type === 'alert' && hasAlertCalls) alertEvents.push({ type: 'alert', time, message });
        if (event.type === 'alertcondition' && conditions) {
          const index = /^alertcondition_(\d+)$/.exec(event.id)?.[1];
          const registered = index === undefined ? undefined : alertConditions[Number(index)];
          if (registered) alertEvents.push({ type: 'alertcondition', conditionId: registered.id, time,
            message: alertMessage(message, candle, dataset, timeframe, runtimePlots, plots, now) });
        }
      }
    }
    return { alertConditions, hasAlertCalls, alertEvents };
  };
}
