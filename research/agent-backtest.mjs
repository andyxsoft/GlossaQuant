import { DesktopError } from './agent-desktop.mjs';

const directionValues = { long: '仅做多', short: '仅做空', both: '双向' };

// Carry the requested calendar window across listings, not the first and last bars that happened to trade.
async function baselineRequest(args, dispatch) {
  const run = await dispatch('get_stored_run', { run_id: args.base_run_id });
  if(run.event_input)throw new Error('事件研究请按原 run_id 复跑，或在项目中选择新快照重新制定实验。');
  const snapshot = await dispatch('get_snapshot', { snapshot_id: run.snapshot_id });
  const provider = snapshot.source === 'cache' && !snapshot.price_basis ? 'longbridge' : snapshot.stock_data?.source;
  if (run.strategy_kind !== 'pine' || !run.pine_source || !provider || run.data_hash !== snapshot.data_hash) {
    throw new DesktopError('unsupported_baseline', '请使用可核对的在线 Pine 回测作为基线。离线、前复权或 Python 样本需单独选择。');
  }
  const { requested_from: start, requested_to: end } = snapshot.coverage;
  let dates;
  if (!args.range && !args.from) {
    if (!start?.endsWith('T00:00:00.000Z') || !end?.endsWith('T00:00:00.000Z')) {
      throw new DesktopError('dates_required', '原运行没有完整的整日起止日期，请指定目标区间。');
    }
    dates = { from: start.slice(0, 10), through: new Date(Date.parse(end) - 86400_000).toISOString().slice(0, 10) };
  }
  return { ...args, ...dates, symbol: args.symbol ?? snapshot.symbol, provider: args.provider ?? provider,
    period: args.period ?? snapshot.period,
    baseline: { source: run.pine_source, name: run.name, parameters: run.parameters, base_run_id: run.id, sessions: snapshot.trade_sessions } };
}

async function resolveStrategy(args, desktop, dispatch) {
  if (args.baseline) return args.baseline;
  if (args.source !== undefined) return { name: args.name, source: args.source };
  if (args.draft_id !== undefined) {
    return dispatch('get_draft', { draft_id: args.draft_id, revision: args.revision });
  }
  const query = args.strategy.trim();
  const { scripts } = await desktop('list_pine_scripts', { kind: 'strategy', query, limit: 12 });
  const byId = scripts.find(item => item.script_id === query);
  const matches = byId ? [byId] : scripts.filter(item => item.match === 'exact');
  if (matches.length !== 1) {
    return { status: scripts.length ? 'needs_selection' : 'not_found', field: 'strategy', query, candidates: scripts,
      next_action: '请用明确的策略 ID。没有对应策略时由客户端编写 Pine strategy()，不要把同名指标当作策略。' };
  }
  const script = await desktop('get_pine_script', { script_id: matches[0].script_id });
  if (script.kind !== 'strategy' || !script.source || script.compatibility_issue) {
    throw new DesktopError('script_unavailable', script.compatibility_issue || '缺少可运行的策略源码。');
  }
  return script;
}

export function strategyParameters(strategy, inputs, overrides, direction) {
  const changes = Object.create(null);
  for (const [name, value] of Object.entries(overrides ?? {})) {
    const byId = inputs.find(input => input.id === name);
    const exact = byId ? [byId] : inputs.filter(input => input.title === name);
    // Only use a known period label when both ID and exact title miss. A duplicate still blocks the run.
    const options = !exact.length && ['快线','慢线','ATR'].includes(name)
      ? inputs.filter(input => input.type === 'int' && input.title.replace(/\s+/g,'') === name+'周期') : exact;
    if (options.length !== 1 || Object.hasOwn(changes, options[0].id)) {
      throw new DesktopError('invalid_input', `参数「${name}」无法唯一确定，请用 inspect_pine_strategy 核对输入 ID。`);
    }
    const [input]=options;
    if ((input.type==='int'&&!Number.isSafeInteger(value))||(input.type==='float'&&!Number.isFinite(value))
      ||(input.type==='bool'&&typeof value!=='boolean')||(input.type==='string'&&typeof value!=='string')
      ||(input.options?.length&&!input.options.includes(value))) {
      throw new DesktopError('invalid_input', '输入值不符合 '+input.id+' 的声明，请用 inspect_pine_strategy 核对类型和选项。');
    }
    changes[options[0].id] = value;
  }
  // Only bind an explicit, declared selector. Never rewrite Pine or strip trades from a report.
  const selectors = inputs.filter(input => input.title === '交易方向' && input.type === 'string'
    && Object.values(directionValues).every(value => input.options?.includes(value)));
  if (direction && selectors.length === 1) {
    const id = selectors[0].id;
    if (Object.hasOwn(changes, id) && changes[id] !== directionValues[direction]) {
      throw new DesktopError('direction_conflict', '指定的方向与策略方向输入冲突。');
    }
    changes[id] = directionValues[direction];
  } else if (direction && (strategy.script_id || strategy.base_run_id)) {
    return { status: 'needs_strategy', script_id: strategy.script_id, base_run_id: strategy.base_run_id,
      next_action: '该策略没有标准方向输入。请用 get_pine_script 或 get_run_inputs 读取源码，按用户要求编写独立候选并提交 name 和 source。' };
  }
  return { parameters: { ...strategy.parameters, ...changes } };
}

function observedDirections({ closedTrades, openTrades }) {
  const counts = { long: 0, short: 0 };
  for (const trade of [...closedTrades, ...openTrades]) {
    if (!Number.isFinite(trade.size) || !trade.size) throw new Error('成交缺少有效方向。');
    counts[trade.size > 0 ? 'long' : 'short']++;
  }
  return counts;
}

// The authorized window owns market data and display. Only the local research service sees client Pine.
export async function runMarketBacktest(args, { desktop, dispatch, inspect, task }) {
  const progress = { stage: 'baseline' };
  try {
    const pin = (key, read) => task ? task.pin(key, read) : read();
    if (args.base_run_id) args = await pin('baseline', () => baselineRequest(args, dispatch));
    const { symbol, market, direction, period, provider, range, from, through, trade_sessions,
      trade_properties, tick_size, open_report = true } = args;
    progress.stage = 'symbol';
    const instrument = await pin('instrument', () => desktop('resolve_market_symbol', { query: symbol, market }));
    if (instrument.status !== 'resolved') return instrument;
    progress.stage = 'strategy';
    const strategy = await pin('strategy', () => resolveStrategy(args, desktop, dispatch));
    if (strategy.status) return strategy;
    const binding = await pin('inputs', async () => {
      const { inputs } = await inspect(strategy.source);
      return strategyParameters(strategy, inputs, args.parameters, direction);
    });
    if (binding.status) return binding;
    const { parameters } = binding;
    progress.stage = 'sample';
    const intradayUS = instrument.symbol.endsWith('.US') && /[mh]$/.test(period ?? '');
    const session = trade_sessions ?? (intradayUS ? args.baseline?.sessions : undefined);
    const sampleRequest = {
      symbol: instrument.symbol, period, provider, range, from, through, trade_sessions: session,
      ...(args.target && {target:args.target}),
      ...((args.selection || instrument.catalog_version) && {selection:args.selection ?? {symbol:instrument.symbol,
        catalog_version:instrument.catalog_version,previous_symbol:instrument.previous_symbol}}),
    };
    const sample = task ? await task.sample(sampleRequest) : await desktop('prepare_market_sample',sampleRequest);
    const { snapshot_id, requested, provider_notices } = sample;
    const snapshot = await dispatch('get_snapshot', { snapshot_id });
    if (snapshot.symbol !== instrument.symbol || snapshot.period !== requested.period
      || (snapshot.trade_sessions ?? 'intraday') !== (session ?? 'intraday')
      || (requested.provider === 'longbridge' ? snapshot.source !== 'cache' : snapshot.stock_data?.source !== requested.provider)) {
      throw new DesktopError('sample_mismatch', '冻结行情与请求不一致，未运行策略。');
    }
    progress.snapshot_id = snapshot_id;
    progress.stage = 'draft';
    let draft;
    if (args.source !== undefined) {
      draft = await dispatch('create_draft', { name: strategy.name, source: strategy.source, parameters,
        execution: { trade_properties, tick_size } });
    } else if (args.base_run_id) {
      draft = await dispatch('fork_draft', { base_run_id: args.base_run_id, name: strategy.name });
    } else if (strategy.draft_id) draft = strategy;
    if (draft) Object.assign(progress, { draft_id: draft.draft_id, revision: draft.revision });
    progress.stage = 'run';
    const options = { snapshot_id, parameters, trade_properties, tick_size };
    const summary = draft
      ? await dispatch('run_workspace_draft_backtest', { ...options, draft_id: draft.draft_id, revision: draft.revision })
      : await dispatch('run_backtest', { ...options, name: strategy.name, source: strategy.source });
    const { run_id } = summary;
    progress.run_id = run_id;
    progress.stage = 'verify';
    const { result } = await dispatch('get_stored_run', { run_id });
    const entries = observedDirections(result.strategy);
    const mismatch = (direction === 'short' && entries.long) || (direction === 'long' && entries.short);
    const output = { ...summary, instrument, requested, provider_notices, script_id: strategy.script_id,
      requested_direction: direction, entries, inputs: result.inputs.map(({ id, title, value }) => ({ id, title, value })),
      report_opened: false };
    if (mismatch) return { ...output, status: 'direction_mismatch',
      next_action: '归档包含反向成交，本次结果不符合要求。请修订草稿并在原快照重跑，不得过滤成交后当作单向回测。' };
    if (open_report) {
      task?.stage('display');
      try {
        const opened = await desktop('open_run', { run_id, ...(args.target && { target: args.target }) });
        if (opened.run_id !== run_id || opened.snapshot_id !== snapshot_id) throw new Error('展示的报告与运行不一致。');
        output.report_opened = true;
      } catch (error) {
        output.display_error = { code: error.code ?? 'display_failed', message: error.message,
          next_action: '回测已经归档。检查工作台状态后，仅用 open_run 打开此 run_id。' };
      }
    }
    return { status: 'completed', ...output };
  } catch (error) {
    error.progress = progress;
    throw error;
  }
}
