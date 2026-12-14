import { maxBars } from '../src/data.ts';
import { fields, parseDate } from './request-fields.mjs';

// One definition of the scoring window for new runs, experiments and archive checks.
export function parseEvaluationRequest(request) {
  const { score_from, score_to, training_from, training_to, warmup_bars = 0 } = fields(request,
    ['score_from', 'score_to', 'training_from', 'training_to', 'warmup_bars'], '研究评价窗口');
  const scoreFrom = parseDate(score_from, 'score_from');
  const scoreTo = parseDate(score_to, 'score_to');
  const trainFrom = parseDate(training_from, 'training_from');
  const trainTo = parseDate(training_to, 'training_to');
  if (scoreFrom === null || (scoreTo !== null && scoreTo <= scoreFrom)) throw new Error('计分区间须有有效起点，且起点在终点之前。');
  if ((trainFrom === null) !== (trainTo === null) || (trainFrom !== null && !(trainFrom < trainTo && trainTo <= scoreFrom))) {
    throw new Error('训练区间须同时提供起止时间，且整体位于计分区间之前。');
  }
  if (!Number.isSafeInteger(warmup_bars) || warmup_bars < 0 || warmup_bars > maxBars) throw new Error('预热根数无效。');
  const requested = { score_from, ...(score_to !== undefined && { score_to }),
    ...(training_from !== undefined && { training_from, training_to }), warmup_bars };
  return { requested, scoreFrom, scoreTo };
}

export function selectEvaluation(dataset, request) {
  if (request === undefined) return { dataset };
  const { requested, scoreFrom, scoreTo } = parseEvaluationRequest(request);
  const { warmup_bars } = requested;
  const candles = dataset.candles;
  const from = candles.findIndex(bar => bar.time >= scoreFrom);
  const end = scoreTo === null ? -1 : candles.findIndex(bar => bar.time >= scoreTo);
  const to = end === -1 ? candles.length : end;
  if (from < 0 || to - from < 2) throw new Error('计分区间内至少需要两根冻结 K 线。');
  if (warmup_bars > from) {
    throw new Error('预热根数须为非负整数，且冻结快照须包含足够的计分前 K 线。');
  }
  const scope = {
    requested,
    scoring: { from: candles[from].time, through: candles[to - 1].time, bars: to - from },
    ...(warmup_bars && { warmup: { from: candles[from - warmup_bars].time, through: candles[from - 1].time, bars: warmup_bars } }),
  };
  return { dataset: { ...dataset, candles: candles.slice(from - warmup_bars, to) }, evaluation: scope, warmupBars: warmup_bars };
}

export function scoringStrategy(strategy, evaluation) {
  if (!evaluation) return strategy;
  const { from, through, bars } = evaluation.scoring;
  const equity = strategy.equity.filter(point => point.time >= from && point.time <= through);
  if (equity.length !== bars || [...strategy.openTrades, ...strategy.closedTrades].some(trade => trade.entryTime < from || trade.entryTime > through)) {
    throw new Error('引擎输出超出保存的评价区间。');
  }
  return { ...strategy, equity, scoringWindow: { from, through } };
}

export function verifyEvaluation(run, dataset = run.dataset) {
  const { evaluation } = run;
  const { scoringWindow, equity } = run.result?.strategy ?? {};
  if (evaluation === undefined && scoringWindow === undefined) return;
  const expected = selectEvaluation(dataset, evaluation?.requested).evaluation;
  if (!expected || JSON.stringify(expected) !== JSON.stringify(evaluation)
    || scoringWindow?.from !== expected.scoring.from || scoringWindow?.through !== expected.scoring.through
    || !Array.isArray(equity) || equity.length !== expected.scoring.bars
    || equity[0].time !== scoringWindow.from || equity.at(-1).time !== scoringWindow.through) {
    throw new Error('回测归档与保存的计分窗口不一致。');
  }
}
