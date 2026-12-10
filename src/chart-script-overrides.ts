import { readChartScriptPlotStyles, type ChartScriptPlotStyles } from './chart-script-style';
import { maxScriptSize, type PineInputValue, type Placement } from './pine';

export interface ChartScriptOverride {
  sourceIdentity?: string;
  placement?: Placement;
  inputs?: Record<string, PineInputValue>;
  plotStyles?: ChartScriptPlotStyles;
}

export type ChartScriptOverrideMap = Record<string, ChartScriptOverride>;

const maxScripts = 512;
const maxInputs = 512;

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

function readInputs(value: unknown): ChartScriptOverride['inputs'] {
  const source = record(value);
  if (!source) return;
  const entries = Object.entries(source);
  const valid = entries.filter((entry): entry is [string, PineInputValue] => {
    const [key, input] = entry;
    return /^in_\d{1,12}$/.test(key) && (typeof input === 'boolean'
      || (typeof input === 'number' && Number.isFinite(input))
      || (typeof input === 'string' && input.length <= maxScriptSize && !input.includes('\0')));
  });
  if (entries.length && !valid.length) return;
  return Object.fromEntries(valid.slice(0, maxInputs).sort(([first], [second]) => first.localeCompare(second, 'en')));
}

export function readChartScriptOverride(value: unknown): ChartScriptOverride | undefined {
  const source = record(value);
  if (!source) return;
  const placement = source.placement === 'auto' || source.placement === 'main' || source.placement === 'pane'
    ? source.placement : undefined;
  const inputs = readInputs(source.inputs);
  const styleSource = record(source.plotStyles);
  const styleValues = styleSource && readChartScriptPlotStyles(styleSource);
  const plotStyles = styleSource && styleValues && (Object.keys(styleValues).length || !Object.keys(styleSource).length)
    ? styleValues : undefined;
  const sourceIdentity = typeof source.sourceIdentity === 'string' && /^v1:[0-9a-f]{1,8}:[0-9a-f]{16}$/.test(source.sourceIdentity)
    ? source.sourceIdentity : undefined;
  if (placement === undefined && inputs === undefined && plotStyles === undefined) return;
  return { sourceIdentity, placement, inputs, plotStyles };
}

export function readChartScriptOverrides(value: unknown): ChartScriptOverrideMap {
  const overrides: ChartScriptOverrideMap = Object.create(null);
  const source = record(value);
  if (!source) return overrides;
  let count = 0;
  for (const [id, entry] of Object.entries(source)) {
    if (id.length === 0 || id.length > 120 || id.trim() !== id || /\p{Cc}/u.test(id)) continue;
    const override = readChartScriptOverride(entry);
    if (override) {
      overrides[id] = override;
      if (++count === maxScripts) break;
    }
  }
  return overrides;
}

export function chartScriptSourceIdentity(source: string): string {
  // Positional Pine input IDs can change meaning when their source is edited.
  // Store a stable fingerprint instead of another copy of the source.
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < source.length; index++) {
    const code = source.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  const hex = (value: number) => (value >>> 0).toString(16).padStart(8, '0');
  return `v1:${source.length.toString(16)}:${hex(first)}${hex(second)}`;
}

export function resolveChartScriptOverride(override: ChartScriptOverride | undefined, source: string) {
  return override?.sourceIdentity && override.sourceIdentity === chartScriptSourceIdentity(source) ? override : undefined;
}
