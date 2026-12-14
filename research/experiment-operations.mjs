import { fields, page, parseId, parseParameters, experimentIdPattern, snapshotIdPattern } from './request-fields.mjs';
import { draftExecution, draftRevision, strategyDraftName } from './draft-operations.mjs';
import { identity, stored } from './run-archive.mjs';
import { selectEvaluation } from './evaluation.mjs';
import {eventBinding,gateMode} from './events/service.mjs';

const experimentCostFields = ['commission_type', 'commission_value', 'slippage'];

export function createExperimentOperations({ experiments, runs, getDraft, loadSnapshot, runExperimentCase, events }) {
  async function prepareExperiment(args) {
    const request = fields(args, ['request_id', 'name', 'draft_id', 'revision', 'snapshot_id', 'evaluation',
      'parameter_sets', 'cost_cases', 'event_sample'], '实验计划');
    const { request_id, evaluation } = request;
    if (typeof request_id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(request_id)) {
      throw new Error('请提供有效的实验请求 ID。');
    }
    const name = strategyDraftName(request.name);
    const draft = getDraft({ draft_id: request.draft_id, revision: draftRevision(request.revision) });
    const snapshotId = parseId(request.snapshot_id ?? draft.base_snapshot_id, snapshotIdPattern, '行情快照 ID');
    const snapshot = await loadSnapshot(snapshotId);
    const selection = selectEvaluation(snapshot.dataset,
      evaluation === null ? undefined : evaluation ?? draft.execution?.evaluation);

    const {evaluation:scope}=selection;
    const binding=request.event_sample===undefined?undefined:eventBinding.parse(request.event_sample);
    if(binding)events.gate({...binding,mode:'off'},snapshot,selection);

    function variants(values, group, valueOf) {
      if (!Array.isArray(values) || values.length < 1 || values.length > 12) throw new Error(`${group}须包含 1–12 项。`);
      const names = new Set();
      return values.map(value => {
        const variant = valueOf(value);
        const label = strategyDraftName(value.name);
        if (names.has(label)) throw new Error(`${group}名称须唯一。`);
        names.add(label);
        return { name: label, ...variant };
      });
    }
    const parameters = variants(request.parameter_sets, '参数组', value => {
      const {inputs}=fields(value,['name','inputs','entry_gate'],'参数组');
      if(Boolean(binding)!==(value.entry_gate!==undefined))throw Error('每个参数组必须明确事件开仓方式。');
      return { ...(binding&&{entry_gate:gateMode.parse(value.entry_gate)}), inputs: Object.fromEntries(Object.entries(parseParameters(inputs)).sort()) };
    });
    const costs = variants(request.cost_cases, '成本场景', value => {
      const { trade_properties, tick_size } = fields(value, ['name', 'trade_properties', 'tick_size'], '成本场景');
      const overrides = trade_properties === undefined ? undefined
        : fields(trade_properties, experimentCostFields, '实验交易成本');
      return draftExecution({ tick_size, trade_properties: overrides }) ?? {};
    });
    if (parameters.length * costs.length > 24) throw new Error('一个实验最多包含 24 个回测组合。');
    const plan = {
      name, draft_id: draft.draft_id, revision: draft.revision, draft_name: draft.name, source_hash: draft.source_hash,
      snapshot_id: snapshot.snapshot_id, data_hash: snapshot.data_hash, symbol: snapshot.symbol, period: snapshot.period,
      evaluation: scope ?? null, parameters, costs,
      ...(binding&&{event_sample:binding}),
    };
    if (Buffer.byteLength(JSON.stringify(plan)) > 128_000) throw new Error('实验参数超出大小上限。');
    return { request_id, plan };
  }
  function register({ request_id, plan }) {
    const { parameters, costs } = plan;
    const items = parameters.flatMap((parameter, index) => costs.map((cost, costIndex) => ({
      position: index * costs.length + costIndex + 1, parameter_set: parameter.name, cost_case: cost.name,
      run_id: identity('run').id,
    })));
    return experiments.create(identity('exp'), request_id, plan, items);
  }

  function experimentId(args, extra = []) {
    return parseId(fields(args, ['experiment_id', ...extra]).experiment_id, experimentIdPattern, '实验 ID');
  }

  async function experimentReceipt(plan, item) {
    const archived = await stored(runs, item.run_id, 'summary.json', '实验回测档案', { optional: true });
    if (!archived) return null;
    const gate=plan.parameters.find(p=>p.name===item.parameter_set)?.entry_gate;
    const expected=plan.event_sample?{...plan.event_sample,mode:gate}:undefined;
    if(JSON.stringify(archived.event_input)!==JSON.stringify(expected))throw Error('事件输入与原计划不一致。');
    if (archived.experiment_id !== plan.experiment_id || archived.experiment_position !== item.position
      || archived.draft_id !== plan.draft_id || archived.draft_revision !== plan.revision
      || archived.source_hash !== plan.source_hash || archived.snapshot_id !== plan.snapshot_id
      || archived.data_hash !== plan.data_hash || JSON.stringify(archived.evaluation ?? null) !== JSON.stringify(plan.evaluation)) {
      throw new Error('已发布的回测档案与实验计划不匹配。');
    }
    const { stats } = archived;
    return { performance: archived.performance, closed_trade_count: archived.closed_trade_count,
      open_trade_count: archived.open_trade_count, costs: { commission_type: stats.commissionType,
        commission_value: stats.commissionValue, slippage: stats.slippage, tick_size: stats.tickSize } };
  }

  function standalone(id) {
    if (experiments.get(id).task_owner) throw new Error('项目任务请使用 resume_research_task 或 cancel_research_task。');
    return id;
  }
  async function advanceExperiment(args, owner) {
    const id = experimentId(args);
    if (experiments.get(id).task_owner !== owner) throw new Error('实验属于项目任务，请从任务继续。');
    // A retry may find a published run whose lease expired before finish().
    // Verify that receipt before deciding whether to execute the case.
    const claimed = experiments.claim(id);
    if (!claimed) return experiments.get(id);
    const { item, plan, lease } = claimed;
    let result;
    let failure;
    try {
      result = await experimentReceipt(plan, item);
      if (!result) {
        const parameter = plan.parameters.find(group => group.name === item.parameter_set);
        const cost = plan.costs.find(group => group.name === item.cost_case);
        const draft = getDraft({ draft_id: plan.draft_id, revision: plan.revision });
        try {
          await runExperimentCase({
            draft_id: plan.draft_id, revision: plan.revision, snapshot_id: plan.snapshot_id,
            parameters: { ...draft.parameters, ...parameter.inputs }, trade_properties: cost.trade_properties,
            ...(plan.event_sample&&{event_input:{...plan.event_sample,mode:parameter.entry_gate}}),
            tick_size: cost.tick_size, evaluation: plan.evaluation?.requested ?? null,
          }, { experiment_id: id, position: item.position, run_id: item.run_id,
            source_hash: plan.source_hash, data_hash: plan.data_hash });
        } catch (error) {
          if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        }
        result = await experimentReceipt(plan, item);
        if (!result) throw new Error('实验回测尚未归档。');
      }
    } catch (error) {
      failure = error instanceof Error ? error.message.slice(0, 520) : '实验回测失败。';
    }
    return experiments.finish(id, item.position, lease, result, failure ?? null);
  }

  return { prepareExperiment, register, advanceExperiment, retry: id => experiments.retryFailed(id), methods: {
    create_experiment: async (args) => register(await prepareExperiment(args)),
    list_experiments: (args) => experiments.list(page(fields(args, ['limit', 'offset']), 20)),
    get_experiment: (args) => experiments.get(experimentId(args)),
    advance_experiment: args => advanceExperiment(args),
    set_experiment_stopped: (args) => {
      const id = experimentId(args, ['stopped']);
      if (typeof args.stopped !== 'boolean') throw new Error('stopped 须为布尔值。');
      return experiments.setStopped(standalone(id), args.stopped);
    },
    retry_experiment_failures: (args) => experiments.retryFailed(standalone(experimentId(args))),
  }};
}
