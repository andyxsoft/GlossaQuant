import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createResearchService, nativePeriods } from './service.mjs';
import { onlineBatchPattern, onlineHistorySources } from './history-library.mjs';
import { independentEngines } from './independent-engines.mjs';
import { pythonRiskFields, pythonRiskKeys } from '../src/python-backtest-execution.ts';
import { getInstallation, setupAgent } from './agent-setup.mjs';
import { workspaceTools } from './workspace-tools.mjs';
import { projectTools } from './project-contract.mjs';
import { researchTools } from './project-research.mjs';
import { factorTools } from './factor-operations.mjs';
import { outputFor, recovery } from './mcp-output.mjs';
import { projectId } from './project-contract.mjs';
import { eventTools, eventBinding, gateMode, eventInput } from './events/service.mjs';
import { viewTools, viewTarget } from './view-tools.mjs';
import { createMarketTasks } from './market-tasks.mjs';
import { runMarketBacktest, strategyParameters } from './agent-backtest.mjs';
import { callDesktop, DesktopError, desktopAvailability } from './agent-desktop.mjs';
import { pineIsolationProfile, runResearchSandbox } from './execution-sandbox.mjs';
import { createScriptAlertMonitor } from '../src/script-alerts';
import { createRealtimeScriptAlertMonitor } from '../src/realtime-script-alerts';
import { pineCommissionTypes, pineQuantityTypes } from '../src/pine-trade-properties';
import agentContract from '../src/agent-contract.json' with { type: 'json' };

const worker = fileURLToPath(new URL('./pine-runner.mjs', import.meta.url));
const maxInputBytes = 8 * 1024 * 1024;
let activePineTasks = 0;
async function executePine(request, purpose = 'strategy') {
  if (activePineTasks >= 2) throw new Error('已有 Pine 任务正在运行，请稍后重试。');
  activePineTasks++;
  try {
    const { error, stdout } = await runResearchSandbox({
      macProfile: pineIsolationProfile,
      macParameters: { node: process.execPath, worker, data: dataDir },
      args: [process.execPath, '--permission', `--allow-fs-read=${worker}`, '--max-old-space-size=256', worker],
      files: [process.execPath, worker],
      timeout: 15_000,
    }, JSON.stringify({ ...request, scriptAlert: purpose === 'alert', inspect: purpose === 'inspect' }));
    let response;
    try { response = JSON.parse(stdout); } catch { /* A killed process may have no response. */ }
    if (typeof response?.error === 'string') throw new Error(response.error.slice(0, 520));
    if (!error) {
      if (purpose === 'inspect' && Array.isArray(response?.inspection?.inputs)) return response.inspection;
      if (purpose === 'alert' ? response?.result?.plots : response?.result?.strategy) return response.result;
    }
    if (error?.killed || error?.code === 124) throw new Error('Pine 任务超时或超出资源上限。请缩短样本或简化策略。');
    throw new Error('Pine 隔离进程未返回有效结果。');
  } finally {
    activePineTasks--;
  }
}

function startAlertMonitor() {
  const endpoint = process.env.WORKBENCH_MONITOR_ENDPOINT;
  const token = process.env.WORKBENCH_MONITOR_TOKEN;
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(endpoint ?? '') || !/^[a-f0-9]{32}$/.test(token ?? '')) {
    throw new Error('缺少本机脚本提醒服务的受限会话。');
  }
  async function call(command, args = {}) {
    let response;
    try {
      response = await fetch(`${endpoint}/_workbench/monitor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ command, args }),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      if (error?.cause?.code === 'ECONNREFUSED') process.exit(0);
      throw error;
    }
    if (response.status === 403) process.exit(0);
    const body = await response.json();
    if (Object.hasOwn(body, 'error')) throw body.error;
    return body.result;
  }
  const statusByMonitor = { close: 'idle', realtime: 'idle' };
  function reportStatus(mode, status) {
    if (statusByMonitor[mode] === status) return;
    statusByMonitor[mode] = status;
    const states = Object.values(statusByMonitor);
    const combined = states.includes('unavailable') ? 'unavailable' : states.includes('watching') ? 'watching' : 'idle';
    void call('report_status', { status: combined }).catch(() => {});
  }
  const changed = () => { void call('report_change').catch(() => {}); };
  const list = () => call('list_script_alerts');
  const commit = input => call('commit_script_alert_observations', input);
  const monitor = createScriptAlertMonitor({
    list,
    sample: (selection, from) => call('read_script_alert_sample', { ...selection, from }),
    commit,
    run: (dataset, source, inputs) => executePine({ dataset, source, inputs }, 'alert'),
    onStatus: status => reportStatus('close', status),
    onChange: changed,
  });
  const live = createRealtimeScriptAlertMonitor({
    list,
    commit,
    subscribe: selections => call('configure_script_alert_stream', { selections }),
    sample: (selection, limit) => call('read_script_alert_sample', { ...selection, limit }),
    run: (dataset, source, inputs, confirmed) => executePine({ dataset, source, inputs, realtimeAlert: !confirmed }, 'alert'),
    onStatus: status => reportStatus('realtime', status),
    onChange: changed,
  });
  async function watchStream() {
    for (;;) {
      try {
        const response = await fetch(`${endpoint}/_workbench/monitor/events`, {
          headers: { Authorization: `Bearer ${token}` },
          redirect: 'error',
        });
        if (response.status === 403) process.exit(0);
        if (!response.ok || !response.body) throw new Error('行情事件流不可用');
        live.reset(true);
        let buffer = '';
        for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
          buffer += chunk;
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (!frame.startsWith('data: ')) continue;
            const { name, payload } = JSON.parse(frame.slice(6));
            if (name === 'market-candle') await live.push(payload);
            if (name === 'script-alert-configuration-changed') { live.refresh(); monitor.refresh(); }
            if (name === 'monitor-stream-gap' || name === 'market-stream-recovered' || name === 'market-authorization-changed') live.reset(true);
          }
        }
      } catch (error) {
        if (error?.cause?.code === 'ECONNREFUSED') process.exit(0);
      }
      live.reset(false);
      await new Promise(resolve => setTimeout(resolve, 1_000));
    }
  }
  monitor.refresh();
  setInterval(live.refresh, 15_000).unref();
  void watchStream();
}

async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxInputBytes) throw new Error('研究请求超过大小上限。');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const period = z.union([z.enum(nativePeriods), z.string().regex(/^[1-9]\d{0,2}m$/)]);
const limit = z.number().int().min(1).max(100).optional();
const offset = z.number().int().min(0).optional();
const dateBound = z.string().max(40).optional();
const tradeSessions = z.enum(['intraday', 'all']).optional();
const runId = z.string().max(96);
const draftId = z.string().max(96);
const snapshotId = z.string().max(96);
const symbol = z.string().min(4).max(40);
const priceBasis = z.enum(['unadjusted', 'forward']);
const historySources = ['longbridge', ...onlineHistorySources, 'csv'];
const historyRef = z.union([
  z.strictObject({source: z.literal('longbridge'), kind: z.literal('cache'), symbol, period, trade_sessions: tradeSessions}),
  z.strictObject({source: z.literal('longbridge'), kind: z.literal('forward'), id: z.string().regex(/^[0-9a-f]{32}$/)}),
  z.strictObject({source: z.enum(onlineHistorySources), kind: z.literal('online'), id: z.string().regex(onlineBatchPattern)}),
  z.strictObject({source: z.literal('csv'), kind: z.literal('csv'), id: z.string().regex(/^csv_[0-9a-f]{64}$/)}),
]);
const revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const pineSource = z.string().min(1).max(160_000);
const plotKey = z.string().min(1).max(160_000);
const strategyName = z.string().max(80);
const pineParameters = z.record(z.string().max(128), z.union([z.string().max(2000), z.number(), z.boolean()]));
const tradeProperties = z.strictObject({
  initial_capital: z.number().positive().optional(),
  default_qty_type: z.enum(pineQuantityTypes).optional(),
  default_qty_value: z.number().positive().optional(),
  commission_type: z.enum(pineCommissionTypes).optional(),
  commission_value: z.number().nonnegative().optional(),
  slippage: z.number().int().nonnegative().optional(),
  margin_long: z.number().nonnegative().optional(),
  margin_short: z.number().nonnegative().optional(),
  stop_loss_pct: z.number().min(0).max(100).optional(),
  take_profit_pct: z.number().nonnegative().optional(),
  max_drawdown_pct: z.number().min(0).max(100).optional(),
  margin_warning_pct: z.number().min(0).max(100).optional(),
});
const evaluationWindow = z.strictObject({score_from: z.string().max(40), score_to: dateBound,
  training_from: dateBound, training_to: dateBound, warmup_bars: z.number().int().min(0).max(30_000).optional()});
const draftExecution = z.strictObject({tick_size: z.number().positive().optional(), trade_properties: tradeProperties.optional(),
  evaluation: evaluationWindow.optional()});
const experimentId = z.string().max(96);
const experimentRequest = z.strictObject({
  request_id: z.string().min(1).max(96), name: strategyName, draft_id: draftId, revision,
  snapshot_id: snapshotId.optional(), evaluation: evaluationWindow.nullable().optional(),
  event_sample:eventBinding.optional(),
  parameter_sets: z.array(z.strictObject({name: strategyName, inputs: pineParameters,entry_gate:gateMode.optional()})).min(1).max(12),
  cost_cases: z.array(z.strictObject({name: strategyName, tick_size: z.number().positive().optional(),
    trade_properties: tradeProperties.pick({commission_type: true, commission_value: true, slippage: true}).optional()})).min(1).max(12),
});
const slot = z.number().int().min(0).max(3);
const scriptId = z.string().min(1).max(128).regex(/^[a-zA-Z0-9:_-]+$/);
const scriptKind = z.enum(['indicator', 'strategy']);
const instrumentQuery = z.string().trim().min(1).max(100);
const market = z.enum(['US', 'HK', 'CN', 'SG']).optional();
const sampleFields = {
  period: period.optional().describe('K 线周期。天级、日线传 1D，周线 1W，月线 1M，分钟用小写 m。'),
  provider: z.enum(['longbridge', ...onlineHistorySources]).optional(),
  trade_sessions: tradeSessions,
  range: z.enum(['1M', '3M', '6M', '1Y', '3Y']).optional().describe('回测长度。用户未指定时省略，沿用在线回测设置。'),
  from: z.iso.date().optional(), through: z.iso.date().optional(),
};
function validDates({ range, from, through }) {
  return (!from && !through) || Boolean(from && through && !range && from <= through);
}
const dateError = '日期须成对指定，from 和 through 均包含，不能和 range 同传。';
const taskId=z.string().regex(/^[A-Za-z0-9:_-]{1,128}$/);
const taskArgs=z.strictObject({request_id:taskId});
const listingChoice = z.strictObject({symbol, catalog_version:z.string().regex(/^[0-9.-]{1,40}$/),
  previous_symbol:symbol.optional()}).optional().describe('回传已选择的代码、目录版本及跨市场时的原代码，变更时重新选择。');
const projectResearch=researchTools(experimentRequest.omit({request_id:true}).extend({snapshot_id:snapshotId}));
const desktopTools = {
  get_project_context:{description:'只读授权窗口当前打开的项目、版本、分区及固定资产。closed 时没有隐含项目。',inputSchema:z.strictObject({target:viewTarget}),annotations:{readOnlyHint:true,openWorldHint:false}},
  open_project:{description:'在已授权页打开指定研究项目和分区。先取 get_workbench_views 的 target。保留未保存编辑。',inputSchema:z.strictObject({project_id:projectId,target:viewTarget.unwrap(),section:z.enum(['activity','scripts','datasets','materials','factors','studies','links','notes','signals','tasks']).optional()}),annotations:{destructiveHint:false,openWorldHint:false}},
  ...viewTools,
  ...workspaceTools,
  resolve_market_symbol: {
    description: '按证券代码、名称、别名或市场查找证券。「这个」等代词需先重新读取 get_workbench_views，若当前 active_slot 与前文图槽指向不同公司，先问选哪张。纠正市场时传上一完整代码和目标 market，例如 query=9988.HK、market=US。非唯一精确命中返回候选。标的名称中的做多或做空保留在 query 中。',
    inputSchema: z.strictObject({ query: instrumentQuery, market }),
    annotations: {openWorldHint: true, readOnlyHint: true},
  },
  prepare_market_sample: {
    description: '在授权窗口按已确认的完整代码补齐并冻结在线行情，返回 snapshot_id、实际覆盖和默认值。自定义日期 from、through 均含。可用同一快照运行多种策略。',
    inputSchema: z.strictObject({ symbol, selection: listingChoice, target: viewTarget, ...sampleFields }).refine(validDates, dateError),
    annotations: {openWorldHint: true, destructiveHint: false},
  },
  run_market_backtest: {
    description: '普通在线回测入口。已有事件或因子条件时，仅提供 event_input、snapshot_id、draft_id、revision 及可选 evaluation、parameters、trade_properties、tick_size，按固定快照离线执行，返回 run_id，不开窗。审批被拒绝时停止写入，不得用全部缓存替代默认区间。使用唯一 request_id 支持断线查询和去重，background=true 必须带此字段，本地 MCP 进程退出后可显式恢复。解析标的、按设置准备真实行情、运行 Pine、打开冻结图和报告。策略四选一：strategy 为库名称或 ID，name + source 是新策略，draft_id + revision 为已有修订，base_run_id 继承原策略和设置。用户纠正为美股，可只传 base_run_id 和 market=US。例：symbol=3倍中国做多, strategy=超级趋势, direction=short, period=1D，省略回测长度。需授权工作台。检查 status、实际覆盖、entries 和 report_opened。',
    inputSchema: z.strictObject({
      event_input:eventInput.optional(),snapshot_id:snapshotId.optional(),evaluation:evaluationWindow.nullable().optional(),
      request_id:taskId.optional(), background:z.boolean().optional(),
      symbol: instrumentQuery.optional(), market, selection: listingChoice, target: viewTarget, ...sampleFields,
      base_run_id: runId.min(1).optional().describe('沿用指定 Pine 运行，按目标市场、标的或周期重新取数。原运行不变。'),
      strategy: z.string().trim().min(1).max(160).optional(),
      name: strategyName.min(1).optional(), source: pineSource.optional(),
      draft_id: draftId.min(1).optional(), revision: revision.optional(),
      direction: z.enum(['long', 'short', 'both']).optional().describe('仅做多、仅做空、双向。省略沿用策略。自编 Pine 须已实现该方向。'),
      parameters: pineParameters.optional().describe('输入 ID、唯一标题或唯一整数周期简称（快线、慢线、ATR），只覆盖给定字段。'),
      trade_properties: tradeProperties.optional(), tick_size: z.number().positive().optional(),
      open_report: z.boolean().optional().describe('默认打开运行归档，保留原工作图。'),
    }).refine(validDates, dateError).refine(args =>
      args.event_input ? Boolean(args.snapshot_id && args.draft_id && args.revision && Object.keys(args).every(k=>['draft_id','revision','snapshot_id','evaluation','parameters','trade_properties','tick_size','event_input'].includes(k)))
      : args.snapshot_id===undefined && args.evaluation===undefined &&
      (!args.background || args.request_id) && (args.symbol || args.base_run_id) && [args.strategy, args.source, args.draft_id, args.base_run_id].filter(value => value !== undefined).length === 1
      && (args.source !== undefined) === (args.name !== undefined)
      && (args.draft_id !== undefined) === (args.revision !== undefined),
    '请选择一项：strategy、name 和 source、draft_id 和 revision、base_run_id。除继承旧运行外必须提供 symbol。'),
    annotations: {openWorldHint: true, destructiveHint: false},
  },
  return_to_chart: {
    description: '退出指定的当前回测归档，恢复原工作图。用 get_chart_workspace 核对当前 run_id。',
    inputSchema: z.strictObject({run_id: runId, target: viewTarget}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  get_chart_workspace: {
    description: '本轮指代图表时先读当前状态，active_slot 与上文冲突要先问。读取 App 工作图、图槽编号、标的、脚本实例、归档和在线回测默认值。需在 App 开启 Agent 本机控制。',
    inputSchema: z.strictObject({}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  list_watchlist_scopes: {
    description: '分页读取授权 App 窗口的自选列表及颜色范围，返回范围 ID 和标的数。',
    inputSchema: z.strictObject({limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  read_watchlist: {
    description: '从授权 App 的自选范围分页读取标的和名称。省略 scope_id 时读取当前范围。',
    inputSchema: z.strictObject({scope_id: scriptId.optional(), limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  read_screener_result: {
    description: '读取授权 App 的最近一次已完成的 stock 选股或 pine 筛选及其状态。按返回结果分页，不发起筛选。',
    inputSchema: z.strictObject({kind: z.enum(['stock', 'pine']), limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  list_observations: {
    description: '读取授权 App 的草稿前向观察规则和最近触发状态。仅返回观察身份、标的、时间及状态。',
    inputSchema: z.strictObject({limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  set_chart_market: {
    description: '切换 App 指定工作图的标的和周期，主图 slot 为 0。每轮跨市场纠正先重新读图。若「这个」的当前 active_slot 与前文图槽不同且未指定公司，必须先问选哪张。传 target 和 expected_symbol 防止改错图。沿用联动，submitted 后用 get_chart_workspace 复查代码、周期和 data_ready。',
    inputSchema: z.strictObject({slot, symbol, selection: listingChoice, target: viewTarget, expected_symbol: symbol.optional(), period, trade_sessions: tradeSessions}),
    annotations: {openWorldHint: true, destructiveHint: false},
  },
  list_pine_scripts: {
    description: '分页查找 App 的 Pine 指标和策略库，返回脚本标识与来源。',
    inputSchema: z.strictObject({kind: scriptKind.optional(), query: z.string().max(160).optional(), limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_pine_script: {
    description: '读取 App 库中指定 Pine 脚本的源码与来源。',
    inputSchema: z.strictObject({script_id: scriptId}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  save_pine_indicator: {
    description: '以新 ID 保存 Pine 指标候选到个人库。图表预览请另用 set_chart_script。',
    inputSchema: z.strictObject({name: strategyName.min(1), source: pineSource}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  set_chart_script: {
    description: '在指定图槽显示库脚本（action=show，script_id 为库 ID）或隐藏实例（action=hide，script_id 为实例 ID）。可选 hide_instance_id 指定显示成功后同图需要隐藏的旧实例。',
    inputSchema: z.strictObject({slot, target: viewTarget, action: z.enum(['show', 'hide']), script_id: scriptId, hide_instance_id: scriptId.optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  import_tradingview_script: {
    description: '将公开 TradingView 指标或策略发布保存到 App 个人库。可读时保留源码和来源资料，受保护时保存链接。',
    inputSchema: z.strictObject({url: z.string().min(10).max(2048)}),
    annotations: {openWorldHint: true, destructiveHint: false},
  },
  open_run: {
    description: '在 App 打开已归档运行的冻结回测报告。',
    inputSchema: z.strictObject({run_id: runId, target: viewTarget}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
};
const taskTools = {
  get_market_backtest_task:{description:'按工作区请求号只读查询单次回测进度、产物与结果，不会续跑。',inputSchema:taskArgs,annotations:{readOnlyHint:true,openWorldHint:false}},
  list_market_backtest_tasks:{description:'只读分页查看当前工作区的单次回测。多项匹配时让用户选择。',inputSchema:z.strictObject({limit,offset}),annotations:{readOnlyHint:true,openWorldHint:false}},
  stop_market_backtest_task:{description:'请求在当前阶段结束后停止单次任务，保留产物。',inputSchema:taskArgs,annotations:{destructiveHint:false,openWorldHint:false}},
  resume_market_backtest_task:{description:'用户明确要求继续时，按原请求和已固定证据领取剩余阶段。需要更换授权页时显式提交新 target。',inputSchema:z.strictObject({request_id:taskId,background:z.boolean().optional(),target:viewTarget}),annotations:{destructiveHint:false,openWorldHint:true}},
};
const tools = {
  ...projectTools,
  ...projectResearch, ...factorTools,
  ...eventTools,
  ...taskTools,
  get_workbench_capabilities: {
    description: '查看当前工作台的安装与文档位置、研究工作区、可用工具和桌面连接状态。',
    inputSchema: z.strictObject({}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  inspect_market_coverage: {
    description: '只读检查本机已确认的长桥缓存，查看实际区间、交易日历已核验范围和缺失交易日期。from 含、to 不含，日历按交易所当地日期。',
    inputSchema: z.strictObject({symbol: z.string().max(40), period, from: dateBound, to: dateBound, trade_sessions: tradeSessions}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  freeze_snapshot: {
    description: '冻结本机已确认的长桥缓存。from 含、to 不含，日期按 UTC。可显式选 5m 或 1h 合成演示。',
    inputSchema: z.strictObject({
      source: z.enum(['cache', 'demo']).optional(), symbol: z.string().max(40).optional(), period,
      from: dateBound, to: dateBound, trade_sessions: tradeSessions,
    }),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  list_history_datasets: {
    description: '按来源分页查找工作台保存过的行情，返回可直接用于 freeze_history_dataset 的 ref。长桥可选 price_basis，其他来源使用各自保存的价格口径。',
    inputSchema: z.strictObject({source: z.enum(historySources), price_basis: priceBasis.optional(),
      query: z.string().max(64).optional(), limit, offset})
      .refine((args) => args.source === 'longbridge' || args.price_basis === undefined, {
        path: ['price_basis'], message: '仅长桥支持选择价格口径。',
      }),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  freeze_history_dataset: {
    description: '从工作台已保存的具体行情 ref 冻结新快照，可按 UTC 区间截取。返回实际覆盖、行情指纹和 snapshot_id。',
    inputSchema: z.strictObject({ref: historyRef, from: dateBound, to: dateBound}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  list_snapshots: {
    description: '分页列出可复用的冻结快照。最近创建优先，返回来源、日期覆盖与指纹。',
    inputSchema: z.strictObject({limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_snapshot: {
    description: '读取指定冻结快照的来源、覆盖和指纹。include_candles 为 true 时按升序分页返回冻结 K 线。',
    inputSchema: z.strictObject({snapshot_id: snapshotId, include_candles: z.boolean().optional(), limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  inspect_pine_strategy: {
    description: '在隔离进程中静态检查 Pine 策略，读取 input ID、类型、默认值和声明的交易配置。无需行情。',
    inputSchema: z.strictObject({source: pineSource}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  run_backtest: {
    description: '在冻结快照上运行 Pine v5/v6 strategy()。可覆盖仓位、资金、费用、滑点、保证金与止盈止损，返回 run_id。',
    inputSchema: z.strictObject({
      snapshot_id: snapshotId,
      event_input:eventInput.optional(),
      source: pineSource,
      name: strategyName.optional(),
      parameters: pineParameters.optional(),
      tick_size: z.number().positive().optional(),
      trade_properties: tradeProperties.optional(),
      evaluation: evaluationWindow.optional(),
    }),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  rerun_backtest: {
    description: '按已归档的 Pine 源码或 Python 模板、实际参数和原快照重跑，返回新 run_id。',
    inputSchema: z.strictObject({run_id: z.string().max(96)}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  fork_draft: {
    description: '从已保存的 Pine 回测复制源码、参数、交易配置及冻结样本引用，创建独立策略草稿。',
    inputSchema: z.strictObject({base_run_id: runId, name: strategyName.optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  create_draft: {
    description: '从 Pine v5/v6 strategy() 源码新建独立草稿。回测新草稿时提交指定修订和明确的 snapshot_id。',
    inputSchema: z.strictObject({name: strategyName.min(1), source: pineSource, parameters: pineParameters.optional(), execution: draftExecution.optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  update_draft: {
    description: '用读取到的 expected_revision 保存新的草稿修订。parameters 若提供则整组替换。较早修订仍可查询和回测。',
    inputSchema: z.strictObject({draft_id: draftId, expected_revision: revision,
      name: strategyName.optional(), source: pineSource.optional(), parameters: pineParameters.optional(),
      execution: draftExecution.optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  get_draft: {
    description: '读取指定草稿修订的源码、参数及基线。省略 revision 时返回最新修订。',
    inputSchema: z.strictObject({draft_id: draftId, revision: revision.optional()}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  list_drafts: {
    description: '分页查看本机候选策略草稿的名称、基线和当前修订。',
    inputSchema: z.strictObject({limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  list_draft_revisions: {
    description: '按草稿 ID 分页查看该草稿的修订历史和指纹。',
    inputSchema: z.strictObject({draft_id: draftId, limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  run_draft_backtest: {
    description: '回测指定草稿修订。有基线才可省略 snapshot_id。默认沿用修订的交易配置。可替换当次输入组及覆盖交易参数，返回相对修订的覆盖变化。',
    inputSchema: z.strictObject({draft_id: draftId, revision, snapshot_id: snapshotId.optional(),
      event_input:eventInput.optional(),
      parameters: pineParameters.optional(), tick_size: z.number().positive().nullable().optional(),
      trade_properties: tradeProperties.optional(), evaluation: evaluationWindow.nullable().optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  create_experiment: {
    description: '保存固定草稿修订、样本与计分窗口的参数组 × 成本场景实验。最多 24 项。相同 request_id 和计划返回原实验；创建时不运行。',
    inputSchema: experimentRequest,
    annotations: {openWorldHint: false, destructiveHint: false, idempotentHint: true},
  },
  list_experiments: {
    description: '分页列出工作区实验与完成数量，可在 App 关闭时使用。',
    inputSchema: z.strictObject({limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_experiment: {
    description: '读取完整实验计划、逐项状态及绩效。仅使用 succeeded 项的 run_id 打开回测档案。',
    inputSchema: z.strictObject({experiment_id: experimentId}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  advance_experiment: {
    description: '领取一个待运行或中断的组合并归档模拟结果。每次最多运行一项。返回全局进度，查询不推进实验。',
    inputSchema: z.strictObject({experiment_id: experimentId}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  set_experiment_stopped: {
    description: '停止领取新项目（正在执行的项目可以结束），或取消停止。继续运行时再调用 advance_experiment。',
    inputSchema: z.strictObject({experiment_id: experimentId, stopped: z.boolean()}),
    annotations: {openWorldHint: false, destructiveHint: false, idempotentHint: true},
  },
  retry_experiment_failures: {
    description: '把该实验的失败组合重新排队。保留既有运行 ID，成功项不受影响。',
    inputSchema: z.strictObject({experiment_id: experimentId}),
    annotations: {openWorldHint: false, destructiveHint: false, idempotentHint: true},
  },
  list_runs: {
    description: '分页查找已保存的模拟报告。可按标的、策略名关键词、创建时间 UTC（起点含、终点不含）及实验 ID 联合筛选。',
    inputSchema: z.strictObject({limit, offset, symbol: symbol.optional(), query: z.string().max(160).optional(),
      created_from: dateBound, created_to: dateBound, experiment_id: experimentId.optional()}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_report: {
    description: '按 run_id 获取策略、快照和回测摘要，按同一 limit、offset 独立分页读取 trades 成交和 orders 开仓委托。orders 为 null 表示未记录，需核对 stats.orderAudit.omitted。',
    inputSchema: z.strictObject({run_id: z.string().max(96), limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_run_inputs: {
    description: '按 run_id 读取原始 Pine 源码或 Python 模板参数、本次生效输入和模拟交易设置。缺少旧版 Pine 源码时会返回 null。',
    inputSchema: z.strictObject({run_id: runId}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_run_equity: {
    description: '按 run_id 分页读取归档逐根净值，返回图表 K 线时间、时间口径和币种。offset 从零起，limit 每页最多 100，下一页从 equity.offset + equity.items.length 开始，到 equity.total 停止。',
    inputSchema: z.strictObject({run_id: runId, limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_run_performance: {
    description: '读取归档策略收益、买入持有、超额收益、收盘回撤、可得的 Pine 柱内回撤、峰谷及收盘恢复时间和模拟手续费。可按交易日、周、月、季或年分页读取同一计分窗口的分期绩效。',
    inputSchema: z.strictObject({run_id: runId, period: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional(), limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_run_plots: {
    description: '分页列出归档的显式 Pine 数值或布尔输出。传入列表返回的 plot_key 可分页读取该输出的时间和值。',
    inputSchema: z.strictObject({run_id: runId, plot_key: plotKey.optional(), limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  compare_runs: {
    description: '比较两份已归档的基线与候选回测。核对冻结行情、币种和运行设置。行情和币种一致时返回候选相对基线的指标变化、成交与逐根净值首次差异。',
    inputSchema: z.strictObject({baseline_run_id: runId, candidate_run_id: runId}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  create_comparison_page: {
    description: '为两份已保存的回测生成可在这台 Mac 离线查看的对照报告，返回本机 HTML 路径。',
    inputSchema: z.strictObject({baseline_run_id: runId, candidate_run_id: runId, locale: z.enum(['zh-CN', 'en']).optional()}),
    annotations: {openWorldHint: false, destructiveHint: false, idempotentHint: true},
  },
  create_report_page: {
    description: '按已保存的 run_id 生成可在这台 Mac 用浏览器打开的交互式 HTML 报告，返回本机文件路径。报告含该次冻结行情和模拟成交。',
    inputSchema: z.strictObject({run_id: z.string().max(96), locale: z.enum(['zh-CN', 'en']).optional()}),
    annotations: {openWorldHint: false, destructiveHint: false, idempotentHint: true},
  },
  get_research_engines: {
    description: '检查本机是否安装了固定版本的 OpenPineScript 与 ML4T Backtest。',
    inputSchema: z.strictObject({}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  run_verification: {
    description: '用本机 OpenPineScript 独立执行指定已归档 PineTS 策略的相同源码与冻结行情。报告共同覆盖、首处分歧与实际结果。',
    inputSchema: z.strictObject({run_id: z.string().max(96)}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  get_verification: {
    description: '读取指定 PineTS 运行最近保存的独立复核。没有报告时返回 verification:null。',
    inputSchema: z.strictObject({run_id: z.string().max(96)}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_observation_eligibility: {
    description: '读取归档 Pine 草稿运行的前向观察资格、有效参数与标的范围，或返回受阻原因。启用需在 App 中确认。',
    inputSchema: z.strictObject({run_id: runId}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  run_python_backtest: {
    description: '在冻结行情上运行 ML4T 的 SMA 或 EMA 交叉模板，可设股数、金额或净值比例。收盘确认止盈、止损和账户回撤后，下一根开盘撮合。',
    inputSchema: z.strictObject({
      snapshot_id: z.string().max(96), template: z.enum(['sma-cross', 'ema-cross']),
      fast: z.number().int().min(2).max(499), slow: z.number().int().min(3).max(500),
      quantity: z.number().min(0.01).max(10_000_000_000), quantity_type: z.enum(pineQuantityTypes).optional(),
      initial_capital: z.number().positive().max(10_000_000_000),
      commission_percent: z.number().min(0).max(10), name: z.string().max(80).optional(), evaluation: evaluationWindow.optional(),
      ...Object.fromEntries(pythonRiskKeys.map(key => [key, z.number().min(0).max(pythonRiskFields[key].max).optional()])),
    }),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
};

const toolGroups = {
  research_projects: Object.keys(projectTools),
  research_tasks:Object.keys(projectResearch), factors:Object.keys(factorTools),
  event_research: Object.keys(eventTools),
  market_tasks: Object.keys(taskTools),
  samples: ['inspect_market_coverage', 'freeze_snapshot', 'list_history_datasets', 'freeze_history_dataset',
    'list_snapshots', 'get_snapshot'],
  drafts: ['inspect_pine_strategy', 'create_draft', 'fork_draft', 'update_draft', 'get_draft', 'list_drafts', 'list_draft_revisions'],
  backtests: ['run_backtest', 'run_draft_backtest', 'run_python_backtest', 'rerun_backtest', 'get_research_engines'],
  experiments: ['create_experiment', 'list_experiments', 'get_experiment', 'advance_experiment',
    'set_experiment_stopped', 'retry_experiment_failures'],
  reports: ['list_runs', 'get_report', 'get_run_inputs', 'get_run_equity', 'get_run_performance', 'get_run_plots', 'compare_runs',
    'create_report_page', 'create_comparison_page', 'run_verification', 'get_verification', 'get_observation_eligibility'],
  desktop: Object.keys(desktopTools),
};

function message(error) {
  return error instanceof Error ? error.message : '研究请求失败。';
}

async function startMcp(dispatch, executable) {
  const installation = await getInstallation(executable);
  const desktop = (method, args) => callDesktop(dataDir, method, args, method === 'prepare_market_sample' ? 48_000 : undefined);
  const inspect = source => executePine({source},'inspect');
  const tasks = createMarketTasks({dataDir, desktop, dispatch, inspect,
    service: publication => createResearchService({dataDir,executePine,publication})});
  const server = new McpServer({name: 'quant-workbench', version: agentContract.mcp_version}, {
    instructions: '本机量化工作台。用 get_workbench_capabilities 发现各场景工具。一句话在线回测优先 run_market_backtest，按意图区分标的名称和交易方向，省略未指定的区间。自定义规则由客户端编写 Pine 再提交。离线研究用本机缓存、已保存批次或指定 snapshot_id。Pine 参数 ID 可先静态检查。回测报告用 run_id 核对实际样本、输入和成本。只有用户接受合成样本时使用 demo。研究工具可在界面关闭时使用，工作图与脚本库须在界面开启本机控制。',
    maxToolInputElements: 300,
  });
  for (const [method, config] of Object.entries({ ...tools, ...desktopTools })) {
    server.registerTool(method, {...config,outputSchema:outputFor(method)}, async (args) => {
      try {
        let result;
        if (method === 'get_workbench_capabilities') {
          result = { ...agentContract, research_available: true, desktop: await desktopAvailability(dataDir),
            research_projects: await dispatch('project_permissions').then(p=>({version:2,...p})).catch(()=>({available:false})),
            research_tools: Object.keys(tools).filter((name) => name !== method), desktop_tools: toolGroups.desktop,
            workflows:{project:['get_project_context','get_project_overview','get_source_coverage'],tasks:['validate_research_task','create_research_task','start_research_task','get_research_task','resume_research_task'],factor:['compute_factor','combine_factors','evaluate_factor','prepare_factor_gate'],event:['prepare_event_sample','run_event_study','create_research_task'],score_to:'exclusive',max_task_cases:96},
            tool_groups: toolGroups, history_sources: historySources, installation, workspace_directory: dataDir };
        } else if (method==='run_market_backtest' && args.event_input) {
          const draft=await dispatch('get_draft',{draft_id:args.draft_id,revision:args.revision});
          const {inputs}=await inspect(draft.source);
          const {parameters}=strategyParameters(draft,inputs,args.parameters);
          const summary=await dispatch('run_workspace_draft_backtest',{...args,parameters});
          result={...summary,status:'completed',report_opened:false,route:'frozen_event'};
        } else if (method === 'run_market_backtest') {
          result = args.request_id ? await tasks.start(args) : await runMarketBacktest(args, { desktop, dispatch, inspect });
        } else if (Object.hasOwn(taskTools,method)) {
          result = await tasks[method.split('_')[0]](args);
        } else if (Object.hasOwn(desktopTools, method)) {
          result = await desktop(method, args);
        } else if (method === 'inspect_pine_strategy') {
          result = await executePine(args, 'inspect');
        } else {
          // Use the same per-experiment override path as the workbench form.
          result = await dispatch(method === 'run_draft_backtest' ? 'run_workspace_draft_backtest' : method, args);
        }
        const structuredContent = result ?? { verification: null };
        return {structuredContent, content: [{type: 'text', text: JSON.stringify(structuredContent)}]};
      } catch (error) {
        const code = error instanceof DesktopError ? error.code : error.projectCode ?? 'research_error';
        const structuredContent = { code, message: message(error), ...recovery(code), ...error.progress };
        const text = error.progress ? JSON.stringify(structuredContent) : structuredContent.message;
        return {isError: true, structuredContent, content: [{ type: 'text', text }]};
      }
    });
  }
  await server.connect(new StdioServerTransport());
}

const [mode, dataDir, ...args] = process.argv.slice(2);
if (mode === 'agent-setup' && dataDir) {
  const [host, executable, workspace] = args;
  try {
    process.exitCode = await setupAgent(dataDir, host, executable, workspace);
  } catch (error) {
    process.stderr.write(`无法安装工作台 Skill：${message(error)}\n`);
    process.exitCode = 1;
  }
} else if (mode === 'alert-monitor' && dataDir) {
  startAlertMonitor();
} else if (!dataDir || !['mcp', 'invoke'].includes(mode)) {
  process.stderr.write('量化工作台研究服务需要受支持的本机启动参数。\n');
  process.exitCode = 1;
} else {
  const dispatch = createResearchService({dataDir, actor:mode==='mcp'?'agent':'host', executePine, independent: independentEngines(dataDir)});
  if (mode === 'mcp') {
    const [executable] = args;
    await startMcp(dispatch, executable);
  } else {
    try {
      const {method, args} = await readRequest();
      const result = await dispatch(method, args);
      process.stdout.write(JSON.stringify({result}));
    } catch (error) {
      process.stdout.write(JSON.stringify({error: message(error)}));
    }
  }
}
