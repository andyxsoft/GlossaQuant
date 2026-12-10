export type ChartScriptLineWidth = 1 | 2 | 3 | 4;

export interface ChartScriptPlotStyle {
  visible?: false;
  width?: ChartScriptLineWidth;
}

export type ChartScriptPlotStyles = Record<string, ChartScriptPlotStyle>;

export interface ChartScriptStyleField {
  key: string;
  label: string;
  defaultWidth?: ChartScriptLineWidth;
}

export function readChartScriptPlotStyles(value: unknown): ChartScriptPlotStyles | undefined {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return;
  const styles: ChartScriptPlotStyles = Object.create(null);
  let size = 0;
  for (const [key, candidate] of Object.entries(value)) {
    if (!key.trim() || key.length > 240 || /\p{Cc}/u.test(key)
      || typeof candidate !== 'object' || !candidate || Array.isArray(candidate)) continue;
    const { visible, width } = candidate as Record<string, unknown>;
    const style: ChartScriptPlotStyle = {};
    if (visible === false) style.visible = false;
    if (width === 1 || width === 2 || width === 3 || width === 4) style.width = width;
    if (style.visible === undefined && style.width === undefined) continue;
    styles[key] = style;
    if (++size >= 256) break;
  }
  return styles;
}
