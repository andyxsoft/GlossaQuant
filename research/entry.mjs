import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createResearchService, nativePeriods } from './service.mjs';
import { independentEngines } from './independent-engines.mjs';
import { setupAgent } from './agent-setup.mjs';
import { callDesktop, DesktopError, desktopAvailability } from './agent-desktop.mjs';
import { pineIsolationProfile, runResearchSandbox } from './execution-sandbox.mjs';
import { createScriptAlertMonitor } from '../src/script-alerts';

const worker = fileURLToPath(new URL('./pine-runner.mjs', import.meta.url));
const maxInputBytes = 8 * 1024 * 1024;
let activePineTasks = 0;
async function executePine(request, scriptAlert = false) {
  if (activePineTasks >= 2) throw new Error('已有回测正在运行，请稍后重试。');
  activePineTasks++;
  try {
    const { error, stdout } = await runResearchSandbox({
      macProfile: pineIsolationProfile,
      macParameters: { node: process.execPath, worker, data: dataDir },
      args: [process.execPath, '--permission', `--allow-fs-read=${worker}`, '--max-old-space-size=256', worker],
      files: [process.execPath, worker],
      timeout: 15_000,
    }, JSON.stringify({ ...request, scriptAlert }));
    let response;
    try { response = JSON.parse(stdout); } catch { /* A killed process may have no response. */ }
    if (typeof response?.error === 'string') throw new Error(response.error.slice(0, 520));
    if (!error && (scriptAlert ? response?.result?.plots : response?.result?.strategy)) return response.result;
    if (error?.killed || error?.code === 124) throw new Error('Pine 回测超时或超出资源上限。请缩短样本或简化策略。');
    throw new Error('Pine 隔离进程未返回有效的策略结果。');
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
  const monitor = createScriptAlertMonitor({
    list: () => call('list_script_alerts'),
    sample: (selection, from) => call('read_script_alert_sample', { ...selection, from }),
    commit: input => call('commit_script_alert_observations', input),
    run: (dataset, source, inputs) => executePine({ dataset, source, inputs }, true),
    onStatus: status => { void call('report_status', { status }).catch(() => {}); },
    onChange: () => { void call('report_change').catch(() => {}); },
  });
  monitor.refresh();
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
const revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const pineSource = z.string().min(1).max(160_000);
const strategyName = z.string().max(80);
const pineParameters = z.record(z.string().max(128), z.union([z.string().max(2000), z.number(), z.boolean()]));
const slot = z.number().int().min(0).max(3);
const scriptId = z.string().min(1).max(128).regex(/^[a-zA-Z0-9:_-]+$/);
const scriptKind = z.enum(['indicator', 'strategy']);
const desktopTools = {
  get_chart_workspace: {
    description: '读取 App 工作图、图槽编号、标的及脚本实例。需在 App 开启 Agent 本机控制。',
    inputSchema: z.strictObject({}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  set_chart_market: {
    description: '切换 App 指定工作图的标的和周期，主图 slot 为 0。沿用工作图联动，行情由 App 加载。',
    inputSchema: z.strictObject({slot, symbol: z.string().min(4).max(40), period, trade_sessions: tradeSessions}),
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
    inputSchema: z.strictObject({slot, action: z.enum(['show', 'hide']), script_id: scriptId, hide_instance_id: scriptId.optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  import_tradingview_script: {
    description: '将公开 TradingView 指标或策略发布保存到 App 个人库。可读时保留源码和来源资料，受保护时保存链接。',
    inputSchema: z.strictObject({url: z.string().min(10).max(2048)}),
    annotations: {openWorldHint: true, destructiveHint: false},
  },
  open_run: {
    description: '在 App 打开已归档运行的冻结回测报告。',
    inputSchema: z.strictObject({run_id: runId}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
};
const tools = {
  get_workbench_capabilities: {
    description: '查看当前工作台 MCP 的研究能力和桌面连接状态。',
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
  run_backtest: {
    description: '以冻结快照和一份 Pine v5/v6 strategy() 源码运行历史模拟，返回可在 App 打开的 run_id。',
    inputSchema: z.strictObject({
      snapshot_id: z.string().max(96),
      source: pineSource,
      name: strategyName.optional(),
      parameters: pineParameters.optional(),
      tick_size: z.number().positive().optional(),
    }),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  rerun_backtest: {
    description: '按已归档的 Pine 源码、参数和原行情快照重跑，生成新报告并保留原运行。',
    inputSchema: z.strictObject({run_id: z.string().max(96)}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  fork_draft: {
    description: '从已保存的 Pine 回测复制源码、参数和冻结样本引用，创建一个独立策略草稿。',
    inputSchema: z.strictObject({base_run_id: runId, name: strategyName.optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  create_draft: {
    description: '从 Pine v5/v6 strategy() 源码新建独立草稿。回测新草稿时提交指定修订和明确的 snapshot_id。',
    inputSchema: z.strictObject({name: strategyName.min(1), source: pineSource, parameters: pineParameters.optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  update_draft: {
    description: '用读取到的 expected_revision 保存新的草稿修订。parameters 若提供则整组替换。较早修订仍可查询和回测。',
    inputSchema: z.strictObject({draft_id: draftId, expected_revision: revision,
      name: strategyName.optional(), source: pineSource.optional(), parameters: pineParameters.optional()}),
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
    description: '回测指定草稿修订的已保存源码和参数。有基线才可省略 snapshot_id。返回带修订号的新 run_id。',
    inputSchema: z.strictObject({draft_id: draftId, revision, snapshot_id: z.string().max(96).optional(),
      tick_size: z.number().positive().optional()}),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
  list_runs: {
    description: '分页列出这台 Mac 工作台已保存的历史模拟报告。',
    inputSchema: z.strictObject({limit, offset}),
    annotations: {openWorldHint: false, readOnlyHint: true},
  },
  get_report: {
    description: '按 run_id 获取策略、快照和回测摘要，并分页读取模拟成交。',
    inputSchema: z.strictObject({run_id: z.string().max(96), limit, offset}),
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
  run_python_backtest: {
    description: '用 ML4T Backtest 在冻结行情上运行独立的 SMA 或 EMA 交叉模板，并归档模拟结果。手续费使用百分数。',
    inputSchema: z.strictObject({
      snapshot_id: z.string().max(96), template: z.enum(['sma-cross', 'ema-cross']),
      fast: z.number().int().min(2).max(499), slow: z.number().int().min(3).max(500),
      quantity: z.number().int().min(1).max(100_000), initial_capital: z.number().positive().max(10_000_000_000),
      commission_percent: z.number().min(0).max(10), name: z.string().max(80).optional(),
    }),
    annotations: {openWorldHint: false, destructiveHint: false},
  },
};

function message(error) {
  return error instanceof Error ? error.message : '研究请求失败。';
}

async function startMcp(dispatch) {
  const server = new McpServer({name: 'quant-workbench', version: '0.1.0'}, {
    instructions: '本机量化工作台。先用 get_workbench_capabilities 查询能力。验证策略时检查行情覆盖、冻结已确认样本，使用指定草稿修订与 snapshot_id 运行，报告 run_id、实际样本和成本。只有用户要求合成样本时使用 demo。研究工具可在界面关闭时使用。工作图操作须由用户在当前工作台界面开启。',
    maxToolInputElements: 300,
  });
  for (const [method, config] of Object.entries({ ...tools, ...desktopTools })) {
    server.registerTool(method, config, async (args) => {
      try {
        let result;
        if (method === 'get_workbench_capabilities') {
          result = { contract_version: 1, research_available: true, desktop: await desktopAvailability(dataDir),
            research_tools: Object.keys(tools).filter((name) => name !== method), desktop_tools: Object.keys(desktopTools) };
        } else if (Object.hasOwn(desktopTools, method)) result = await callDesktop(dataDir, method, args);
        else result = await dispatch(method, args);
        const structuredContent = result ?? { verification: null };
        return {structuredContent, content: [{type: 'text', text: JSON.stringify(structuredContent)}]};
      } catch (error) {
        const content = [{type: 'text', text: message(error)}];
        if (error instanceof DesktopError) {
          return {isError: true, structuredContent: { code: error.code, message: error.message }, content};
        }
        return {isError: true, content};
      }
    });
  }
  await server.connect(new StdioServerTransport());
}

const [mode, dataDir, host, executable, workspace] = process.argv.slice(2);
if (mode === 'agent-setup' && dataDir) {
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
  const dispatch = createResearchService({dataDir, executePine, independent: independentEngines(dataDir)});
  if (mode === 'mcp') {
    await startMcp(dispatch);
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
