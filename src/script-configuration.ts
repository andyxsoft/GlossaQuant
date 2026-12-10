import { examples } from './examples';
import { maxScriptSize, type PineInputValue, type Placement } from './pine';
import { readChartScriptPlotStyles, type ChartScriptPlotStyles } from './chart-script-style';

export interface WorkspaceScript {
  id: string;
  name: string;
  source: string;
  placement: Placement;
  visible: boolean;
  presetId?: string;
  originId?: string;
  kind?: 'indicator' | 'strategy';
  inputs?: Record<string, PineInputValue>;
  plotStyles?: ChartScriptPlotStyles;
}

const presets = new Map(examples.map((preset) => [preset.id, preset]));

export function readWorkspaceScripts(value: unknown): WorkspaceScript[] | undefined {
  if (!Array.isArray(value)) return;
  const ids = new Set<string>();
  const scripts: WorkspaceScript[] = [];
  for (const script of value) {
    if (typeof script?.id !== 'string' || !script.id || ids.has(script.id) || typeof script.name !== 'string'
      || typeof script.source !== 'string' || script.source.length > maxScriptSize
      || !['auto', 'main', 'pane'].includes(script.placement) || typeof script.visible !== 'boolean') continue;
    const preset = presets.get(script.presetId ?? script.id);
    const raw = script.inputs && typeof script.inputs === 'object' ? Object.entries(script.inputs) : [];
    const inputs = Object.fromEntries(raw.filter(([key, value]) => /^in_\d+$/.test(key)
      && (typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)))) as WorkspaceScript['inputs'];
    const kind = script.kind === 'indicator' || script.kind === 'strategy' ? script.kind : undefined;
    const originId = typeof script.originId === 'string' && script.originId.length <= 160 ? script.originId : undefined;
    scripts.push({ id: script.id, name: script.name, source: script.source, placement: script.placement,
      visible: script.visible, presetId: preset && preset.source === script.source ? preset.id : undefined,
      kind, originId, inputs, plotStyles: readChartScriptPlotStyles(script.plotStyles) });
    ids.add(script.id);
  }
  return scripts;
}
