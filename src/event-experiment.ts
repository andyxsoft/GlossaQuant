import { examples } from './examples';

export const eventPreset = examples.find((p) => p.id === 'supertrend-strategy')!;
export const gates = ['off', 'inside', 'outside'] as const;
export const directions = ['仅做多', '仅做空', '双向'] as const;

// The stable third input of the built-in Supertrend preset. Checked against the
// public Pine inspection response by the event integration test.
export function eventPlan(args: {
  project_id: string;
  event_snapshot_id: string;
  event_hash: string;
  snapshot_id: string;
  draft_id: string;
  revision: number;
  score_from: string;
  score_to: string;
  warmup_bars: number;
  request_id: string;
}) {
  const {
    project_id,
    event_snapshot_id,
    event_hash,
    snapshot_id,
    draft_id,
    revision,
    score_from,
    score_to,
    warmup_bars,
    request_id,
  } = args;
  return {
    request_id,
    name: 'Supertrend · ' + score_from + ' — ' + score_to,
    snapshot_id,
    draft_id,
    revision,
    event_sample: { project_id, event_snapshot_id, event_hash },
    evaluation: { score_from, score_to, warmup_bars },
    parameter_sets: directions.flatMap((side) =>
      gates.map((entry_gate, i) => ({
        name: side + ' · ' + ['关闭过滤', '仅窗口内', '仅窗口外'][i],
        inputs: { in_2: side },
        entry_gate,
      })),
    ),
    cost_cases: [0.1, 0.2].map((commission_value) => ({
      name: commission_value + '%',
      trade_properties: {
        commission_type: 'percent',
        commission_value,
        slippage: 0,
      },
    })),
  };
}
