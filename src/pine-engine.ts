import { Indicator, PineTS } from 'pinets';
import { preparePineAlerts } from './pine-alerts';
import { prepareConfirmedMarketRequests } from './pine-confirmed-request';
import { candleData, LocalPineMarket, localTicker, localTimeframe } from './pine-market';
import { readPineMarketRequests, readPineSource } from './pine-runtime-source';
import { runStrategy } from './pine-strategy';
import { pineRiskFields } from './pine-trade-properties';
import { declaredStrategyMargins, validateStrategyMarketRequests } from './pine-strategy-requests';
import { readPineTradeProperties } from './pine-trade-properties';
import { pineCandleSources, type PineInput, type PineInputValue, type PineRequest, type PineResult, type PineStrategyInspection } from './pine';

function isInputValue(type: PineInput['type'], value: unknown): value is PineInputValue {
  if (type === 'bool') return typeof value === 'boolean';
  if (type === 'color') return typeof value === 'string' && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value);
  if (type === 'source') return pineCandleSources.some((source) => source === value);
  if (type === 'string' || type === 'timeframe' || type === 'session') return typeof value === 'string';
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (type === 'time') return Number.isInteger(value) && !Number.isNaN(new Date(value).getTime());
  return type !== 'int' || Number.isInteger(value);
}

function applyInputs(script: Indicator, overrides: PineRequest['inputs']): PineInput[] {
  const inputs: PineInput[] = [];
  for (const metadata of script.getInputsMeta()) {
    const { id, name, type, defval, varId, minval, maxval, step, tooltip, group } = metadata;
    if (type !== 'int' && type !== 'float' && type !== 'bool' && type !== 'string'
      && type !== 'time' && type !== 'price' && type !== 'timeframe' && type !== 'session'
      && type !== 'color' && type !== 'source') continue;
    if (!isInputValue(type, defval)) continue;
    const title = metadata.title || (type === 'time' && metadata.confirm ? '锚点时间' : varId || name || id);
    const options = (metadata.options ?? (type === 'source' ? pineCandleSources : undefined))
      ?.filter((option) => isInputValue(type, option));
    let value = defval;
    if (overrides && Object.hasOwn(overrides, id)) {
      const override = overrides[id];
      if (!isInputValue(type, override)
        || (options?.length && !options.includes(override))
        || (typeof override === 'number' && ((minval !== undefined && override < minval)
          || (maxval !== undefined && override > maxval)))) {
        throw new Error('参数「' + title + '」的值超出可用范围');
      }
      script.input[id] = override;
      value = override;
    }
    inputs.push({ id, title, type, defaultValue: defval, value, min: minval, max: maxval, step, options, tooltip, group });
  }
  return inputs;
}

export function requirePineStrategy(source: string) {
  if (readPineSource(source).declaration !== 'strategy') throw new Error('研究回测只运行 strategy() 策略脚本');
}

export function inspectPineStrategy(input: string): PineStrategyInspection {
  const scriptSource = readPineSource(input);
  if (scriptSource.declaration !== 'strategy') throw new Error('研究回测只运行 strategy() 策略脚本');
  readPineMarketRequests(scriptSource);
  const script = new Indicator(scriptSource.source);
  const inputs = applyInputs(script, undefined);
  const properties = script.prop;
  const { currency, process_orders_on_close, calc_on_order_fills } = properties;
  const tradeProperties = readPineTradeProperties(properties);
  if (scriptSource.pineVersion === 5) {
    const declared = declaredStrategyMargins(scriptSource.source);
    for (const key of ['margin_long', 'margin_short'] as const) {
      if (!declared.has(key)) tradeProperties[key] = 0;
    }
  }
  return { inputs, tradeProperties, pineVersion: scriptSource.pineVersion,
    currency: typeof currency === 'string' ? currency : undefined,
    processOrdersOnClose: typeof process_orders_on_close === 'boolean' ? process_orders_on_close : undefined,
    calcOnOrderFills: typeof calc_on_order_fills === 'boolean' ? calc_on_order_fills : undefined };
}

export async function executePine(data: PineRequest): Promise<PineResult> {
  const scriptSource = readPineSource(data.source);
  const { source, syntax, declaration } = scriptSource;
  const requests = readPineMarketRequests(scriptSource);
  const { dataset, tickSize, tradeProperties } = data;
  if (data.preview && (declaration !== 'indicator' || data.confirmedBars)) {
    throw new Error('盘中图表预览仅适用于指标。');
  }
  const forming = data.realtimeAlert === true || data.preview === true;
  const csv = dataset.source === 'csv';
  const timeframe = dataset.pineTimeframe ?? localTimeframe(dataset.interval);
  const market = requests.length || tickSize !== undefined || csv ? new LocalPineMarket(dataset, timeframe, tickSize, forming) : undefined;
  const usesMarketRequests = Boolean(requests.length && market?.longbridge);
  const protectedRun = declaration === 'strategy' || data.confirmedBars === true || data.realtimeAlert === true;
  if (requests.length && declaration === 'strategy' && !market?.longbridge) {
    throw new Error('跨周期策略需要长桥图表或冻结的长桥行情样本');
  }
  if (usesMarketRequests && protectedRun) validateStrategyMarketRequests(source);
  // A provider without a fixed end time keeps the paginated strategy engine polling for live bars.
  const end = market?.longbridge || tickSize !== undefined || csv ? market?.lastCloseTime : undefined;
  const engine = new PineTS(market ?? candleData(dataset), market ? localTicker : 'LOCAL:CSV', timeframe, undefined, undefined, end);
  const script = new Indicator(source);
  const inputs = applyInputs(script, data.inputs);
  const readAlerts = preparePineAlerts(engine, script, declaration === 'indicator',
    data.confirmedBars === true, forming);
  if (requests.length && market?.longbridge) prepareConfirmedMarketRequests(script, market, protectedRun);
  if (declaration === 'strategy') {
    for (const [name, value] of Object.entries(tradeProperties ?? {})) {
      if (!pineRiskFields.some((field) => field === name)) script.prop[name] = value;
    }
    const { context, strategy } = await runStrategy(engine, script, dataset.candles, syntax, usesMarketRequests,
      csv && tickSize === undefined, data.warmupBars, tradeProperties, data.entryGate);
    strategy.dailyCloseDrawdownPercent = dataset.interval === 86400 && /^(1)?D$/.test(timeframe)
      ? strategy.maxCloseDrawdownPercent ?? null : null;
    if (tickSize !== undefined) strategy.tickSize = tickSize;
    if (market?.warnings.size) strategy.warnings = [...market.warnings, ...strategy.warnings];
    return { overlay: Boolean(context.strategy?.config.overlay), plots: context.plots, inputs, strategy,
      ...readAlerts(context, dataset, timeframe) };
  }

  const context = await engine.run(script);
  if (context.indicator.timeframe) throw new Error('本地只计算数据集的原始周期');
  const result: PineResult = { overlay: Boolean(context.indicator.overlay), plots: context.plots, inputs,
    ...readAlerts(context, dataset, timeframe) };
  const warnings = new Set(market?.warnings);
  for (const warning of context.warnings) {
    if (warnings.size >= 6) break;
    warnings.add(warning.message.replaceAll('__WORKBENCH_CSV__, ', '当前标的, ').slice(0, 240));
  }
  if (warnings.size) result.warnings = [...warnings];
  return result;
}
