import { maxScriptSize } from '../src/pine.ts';
import { pineScriptKind } from '../src/pine-script-kind.ts';
import { parsePineTradeProperties } from '../src/pine-trade-properties.ts';
import { fields, page, parseDate, parseId, parseParameters, draftIdPattern, runIdPattern, snapshotIdPattern } from './request-fields.mjs';
import { hash, stored, verifyDraftParameters, verifyTradeProperties } from './run-archive.mjs';
import { parseEvaluationRequest, verifyEvaluation } from './evaluation.mjs';

export function strategyDraftSource(source) {
  if (typeof source !== 'string' || source.length > maxScriptSize || source.includes('\0')
    || !/^\/\/@version\s*=\s*[56][ \t\r]*$/m.test(source.trim()) || pineScriptKind(source) !== 'strategy') {
    throw new Error('草稿需要带有 //@version=5 或 //@version=6 的 strategy() 源码。');
  }
  return source;
}

export function strategyDraftName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error('草稿名称须为 1–80 个字符。');
  }
  return name.trim();
}

export function draftRevision(revision) {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('草稿修订号须为正整数。');
  return revision;
}

export function draftExecution(value = {}) {
  const { tick_size, trade_properties, evaluation } = fields(value, ['tick_size', 'trade_properties', 'evaluation'], '草稿交易配置');
  if (tick_size !== undefined && (!Number.isFinite(tick_size) || tick_size <= 0)) throw new Error('模拟最小变动价位须为正数。');
  const properties = parsePineTradeProperties(trade_properties);
  const evaluated = evaluation === undefined ? undefined : parseEvaluationRequest(evaluation).requested;
  if (tick_size === undefined && !properties && !evaluated) return null;
  return {
    ...(tick_size === undefined ? {} : { tick_size }),
    ...(properties && { trade_properties: Object.fromEntries(Object.entries(properties).sort()) }),
    ...(evaluated && { evaluation: evaluated }),
  };
}

function draftExecutionChanges(previous, current) {
  const before = { tick_size: previous?.tick_size, ...previous?.trade_properties, evaluation: previous?.evaluation };
  const after = { tick_size: current?.tick_size, ...current?.trade_properties, evaluation: current?.evaluation };
  const equal = (field) => {
    if (field !== 'evaluation' || !before.evaluation || !after.evaluation) return before[field] === after[field];
    return before.evaluation.warmup_bars === after.evaluation.warmup_bars
      && ['score_from', 'score_to', 'training_from', 'training_to'].every(key =>
        parseDate(before.evaluation[key], key) === parseDate(after.evaluation[key], key));
  };
  const changes = Object.keys({ ...before, ...after }).flatMap((field) => equal(field)
    ? [] : [{ field, draft_value: before[field] ?? null, run_override: after[field] ?? null }]);
  return changes.length ? { execution_override_changes: changes } : {};
}

export function createDraftOperations({ drafts, runs, loadSnapshot, runBacktest }) {
  async function forkDraft(args) {
    const { base_run_id, name } = fields(args, ['base_run_id', 'name']);
    const id = parseId(base_run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    if (run.event_input || run.event_input_hash || run.result?.strategy?.eventSignals) throw new Error('事件运行不能脱离原输入派生普通草稿。请按运行 ID 复跑或从项目重新创建实验。');
    if (run.strategy_kind === 'python' || typeof run.pine_source !== 'string') {
      throw new Error('请选择已有 Pine 源码的回测作为草稿基线。');
    }
    const source = strategyDraftSource(run.pine_source);
    if (hash(source) !== run.source_hash) throw new Error('已保存的 Pine 源码与运行摘要不符。');
    verifyDraftParameters(run);
    verifyTradeProperties(run);
    const base_snapshot_id = parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID');
    const snapshot = await loadSnapshot(base_snapshot_id);
    if (snapshot.data_hash !== run.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    verifyEvaluation(run, snapshot.dataset);
    const title = name === undefined ? `${run.name.trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 76)}（草稿）` : name;
    return drafts.fork({ base_run_id: id, base_snapshot_id, name: strategyDraftName(title), source,
      parameters: parseParameters(run.parameters),
      execution: draftExecution({ tick_size: run.result?.strategy?.tickSize,
        trade_properties: run.trade_properties, evaluation: run.evaluation?.requested }) });
  }

  function createDraft(args) {
    const { name, source, parameters, execution } = fields(args, ['name', 'source', 'parameters', 'execution']);
    return drafts.create({ name: strategyDraftName(name), source: strategyDraftSource(source),
      parameters: parseParameters(parameters), execution: draftExecution(execution) });
  }

  function updateDraft(args) {
    const { draft_id, expected_revision, name, source, parameters, execution } = fields(args,
      ['draft_id', 'expected_revision', 'name', 'source', 'parameters', 'execution']);
    const id = parseId(draft_id, draftIdPattern, '草稿 ID');
    if (name === undefined && source === undefined && parameters === undefined && execution === undefined) {
      throw new Error('请提供要修改的草稿内容。');
    }
    return drafts.update({ draft_id: id, expected_revision: draftRevision(expected_revision),
      ...(name === undefined ? {} : { name: strategyDraftName(name) }),
      ...(source === undefined ? {} : { source: strategyDraftSource(source) }),
      ...(parameters === undefined ? {} : { parameters: parseParameters(parameters) }),
      ...(execution === undefined ? {} : { execution: draftExecution(execution) }),
    });
  }

  function getDraft(args) {
    const { draft_id, revision } = fields(args, ['draft_id', 'revision']);
    return drafts.get({ draft_id: parseId(draft_id, draftIdPattern, '草稿 ID'),
      ...(revision === undefined ? {} : { revision: draftRevision(revision) }) });
  }

  function listDrafts(args) {
    return drafts.list(page(fields(args, ['limit', 'offset']), 20));
  }

  function listDraftRevisions(args) {
    const paging = page(fields(args, ['draft_id', 'limit', 'offset']), 20);
    return drafts.revisions({ draft_id: parseId(args.draft_id, draftIdPattern, '草稿 ID'), ...paging });
  }

  async function runRevision(args, { allowOverrides = false, experiment } = {}) {
    const { draft_id, revision, snapshot_id, tick_size, parameters, trade_properties, evaluation } = fields(args,
      ['draft_id', 'revision', 'snapshot_id', 'tick_size', 'evaluation', 'event_input', ...(allowOverrides ? ['parameters', 'trade_properties'] : [])]);
    const draft = getDraft({ draft_id, revision: draftRevision(revision) });
    if (hash(draft.source) !== draft.source_hash) throw new Error('草稿源码与保存的指纹不符。');
    const snapshotId = snapshot_id === undefined ? draft.base_snapshot_id : snapshot_id;
    if (snapshotId === null) throw new Error('请在回测工作区选择行情样本后运行此草稿。');
    if (experiment && (experiment.source_hash !== draft.source_hash || experiment.data_hash !== (await loadSnapshot(snapshotId)).data_hash)) {
      throw new Error('实验固定的源码或行情指纹不匹配。');
    }
    const inherited = draftExecution(draft.execution);
    const overrides = parsePineTradeProperties(trade_properties);
    const execution = draftExecution({
      tick_size: tick_size === undefined ? inherited?.tick_size : tick_size ?? undefined,
      trade_properties: trade_properties === undefined ? inherited?.trade_properties
        : overrides && { ...inherited?.trade_properties, ...overrides },
      evaluation: evaluation === undefined ? inherited?.evaluation : evaluation ?? undefined,
    });
    // A single run takes a complete input map. Experiment patches are resolved
    // by the experiment planner before they reach this boundary.
    return runBacktest({ snapshot_id: snapshotId, name: draft.name, source: draft.source,
      event_input:args.event_input,
      parameters: parameters === undefined ? draft.parameters : parameters, ...execution,
    }, undefined, {
      draft_id: draft.draft_id, draft_revision: draft.revision, base_run_id: draft.base_run_id,
      ...draftExecutionChanges(inherited, execution),
    }, experiment);
  }

  const methods = {
    create_draft: createDraft,
    fork_draft: forkDraft,
    update_draft: updateDraft,
    get_draft: getDraft,
    list_drafts: listDrafts,
    list_draft_revisions: listDraftRevisions,
    run_draft_backtest: (args) => runRevision(args),
    run_workspace_draft_backtest: (args) => runRevision(args, { allowOverrides: true }),
  };
  return {
    methods,
    getDraft,
    runExperimentCase: (args, experiment) => runRevision(args, { allowOverrides: true, experiment }),
  };
}
