import type { CandlestickData, IChartApi, ISeriesPrimitive, Time, UTCTimestamp, WhitespaceData } from 'lightweight-charts';
import { getLocale, translateLabel, type Locale } from './i18n';
import type { Plot } from './pine';
import { chartPalette, pineColor } from './theme';

interface TableCell {
  row: number;
  column: number;
  endRow: number;
  endColumn: number;
  lines: string[];
  font: string;
  size: number;
  width: number;
  height: number;
  horizontal: CanvasTextAlign;
  vertical: CanvasTextBaseline;
  color: string;
  background: string;
}

interface PineTable {
  position: string;
  background: string;
  border: string;
  borderWidth: number;
  frame: string;
  frameWidth: number;
  cells: TableCell[];
}

type CandlePoint = CandlestickData<Time> | WhitespaceData<Time>;

const fontSizes: Record<string, number> = { tiny: 9, small: 11, normal: 13, large: 16, huge: 20, auto: 12 };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown, fallback = '') => typeof value === 'string' && value ? value : fallback;
const asNumber = (value: unknown) => finite(value) && value > 0 ? value : 0;
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function candlePoints(plot: Plot): CandlePoint[] {
  const { rising, falling } = chartPalette();
  return plot.data.map((point) => {
    const time = Math.floor(point.time / 1000) as UTCTimestamp;
    if (!Array.isArray(point.value) || point.value.length !== 4 || !point.value.every(finite)) return { time };
    const [open, high, low, close] = point.value;
    const options = { ...plot.options, ...point.options } as Record<string, unknown>;
    const body = options.color === undefined ? (close >= open ? rising : falling) : pineColor(options.color, 'transparent');
    const wick = options.wickcolor === undefined ? body : pineColor(options.wickcolor, 'transparent');
    const border = options.bordercolor === undefined ? body : pineColor(options.bordercolor, 'transparent');
    return { time, open, high: Math.max(open, high, low, close), low: Math.min(open, high, low, close), close,
      color: body, wickColor: wick, borderColor: border };
  });
}

export function backgroundPrimitive(chart: IChartApi, plot: Plot): ISeriesPrimitive<Time> {
  const points = plot.data.flatMap((point) => {
    const color = pineColor(point.options ? point.options.color : plot.options.color, '');
    return point.value && color ? [{ time: Math.floor(point.time / 1000) as UTCTimestamp, color }] : [];
  });
  return {
    paneViews: () => [{
      zOrder: () => 'bottom',
      renderer: () => ({
        draw(target) {
          const scale = chart.timeScale();
          const range = scale.getVisibleRange();
          if (!range) return;
          const visibleStart = Number(range.from);
          const visibleEnd = Number(range.to);
          const spacing = scale.options().barSpacing;
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            context.save();
            for (const { time, color } of points) {
              if (time < visibleStart) continue;
              if (time > visibleEnd) break;
              const x = scale.timeToCoordinate(time);
              if (x === null) continue;
              context.fillStyle = color;
              context.fillRect(x - spacing / 2, 0, spacing, mediaSize.height);
            }
            context.restore();
          });
        },
      }),
    }],
  };
}

export function snapshotTables(plot: Plot): PineTable[] {
  const snapshot = plot.data.at(-1)?.value;
  if (!Array.isArray(snapshot)) return [];
  const tables: PineTable[] = [];
  for (const raw of snapshot) {
    const table = object(raw);
    if (!table || table._deleted || !Array.isArray(table.cells)) continue;
    const mergeByStart = new Map<string, { row: number; column: number }>();
    if (Array.isArray(table.merges)) {
      for (const rawMerge of table.merges) {
        const merge = object(rawMerge);
        if (!merge || !finite(merge.startRow) || !finite(merge.startCol) || !finite(merge.endRow) || !finite(merge.endCol)) continue;
        mergeByStart.set(`${merge.startRow}:${merge.startCol}`, { row: merge.endRow, column: merge.endCol });
      }
    }
    const cells: TableCell[] = [];
    table.cells.forEach((values, row) => {
      if (!Array.isArray(values)) return;
      values.forEach((rawCell, column) => {
        const cell = object(rawCell);
        if (!cell || cell._merged) return;
        const merge = mergeByStart.get(`${row}:${column}`);
        const size = finite(cell.text_size) ? Math.max(6, Math.min(48, cell.text_size || 12))
          : fontSizes[text(cell.text_size, 'normal')] ?? 13;
        const family = cell.text_font_family === 'monospace' ? 'monospace' : 'system-ui, sans-serif';
        const formatting = text(cell.text_formatting);
        const weight = formatting.includes('bold') ? 'bold ' : '';
        const slant = formatting.includes('italic') ? 'italic ' : '';
        cells.push({ row, column, endRow: merge?.row ?? row, endColumn: merge?.column ?? column,
          lines: text(cell.text).split('\n'), font: `${slant}${weight}${size}px ${family}`, size,
          width: Math.min(asNumber(cell.width), 100), height: Math.min(asNumber(cell.height), 100),
          color: pineColor(cell.text_color, chartPalette().foreground), background: pineColor(cell.bgcolor, 'transparent'),
          horizontal: cell.text_halign === 'left' || cell.text_halign === 'right' ? cell.text_halign : 'center',
          vertical: cell.text_valign === 'top' || cell.text_valign === 'bottom' ? cell.text_valign : 'middle',
        });
      });
    });
    if (cells.length) tables.push({ cells, position: text(table.position, 'top_right'),
      background: pineColor(table.bgcolor, 'transparent'), border: pineColor(table.border_color, 'transparent'),
      frame: pineColor(table.frame_color, 'transparent'),
      borderWidth: Math.min(10, asNumber(table.border_width)), frameWidth: Math.min(10, asNumber(table.frame_width)),
    });
  }
  return tables;
}

function starts(sizes: number[]) {
  const positions = [0];
  for (const size of sizes) positions.push((positions.at(-1) ?? 0) + size);
  return positions;
}

function distribute(sizes: number[], first: number, last: number, space: number) {
  const current = sizes.slice(first, last + 1).reduce((sum, size) => sum + size, 0);
  const each = (space - current) / (last - first + 1);
  if (each <= 0) return;
  for (let index = first; index <= last; index++) sizes[index] += each;
}

function paintTable(context: CanvasRenderingContext2D, table: PineTable, width: number, height: number) {
  const columns = new Array<number>(1 + table.cells.reduce((max, cell) => Math.max(max, cell.endColumn), 0)).fill(0);
  const rows = new Array<number>(1 + table.cells.reduce((max, cell) => Math.max(max, cell.endRow), 0)).fill(0);
  const measured = table.cells.map((cell) => {
    context.font = cell.font;
    const fittedWidth = cell.width ? width * cell.width / 100
      : cell.lines.reduce((max, line) => Math.max(max, context.measureText(line).width), 0) + 14;
    const fittedHeight = cell.height ? height * cell.height / 100 : (cell.size + 3) * cell.lines.length + 8;
    return { cell, fittedWidth, fittedHeight };
  });
  for (const { cell, fittedWidth, fittedHeight } of measured) {
    if (cell.column === cell.endColumn) columns[cell.column] = Math.max(columns[cell.column], fittedWidth);
    if (cell.row === cell.endRow) rows[cell.row] = Math.max(rows[cell.row], fittedHeight);
  }
  for (const { cell, fittedWidth, fittedHeight } of measured) {
    if (cell.column < cell.endColumn) distribute(columns, cell.column, cell.endColumn, fittedWidth);
    if (cell.row < cell.endRow) distribute(rows, cell.row, cell.endRow, fittedHeight);
  }
  const x = starts(columns);
  const y = starts(rows);
  const totalWidth = x[x.length - 1];
  const totalHeight = y[y.length - 1];
  if (!totalWidth || !totalHeight) return;
  const margin = 8;
  const scale = Math.min(1, (width - margin * 2) / totalWidth, (height - margin * 2) / totalHeight);
  if (scale <= 0) return;
  const [vertical, horizontal] = table.position.split('_');
  const left = horizontal === 'left' ? margin : horizontal === 'center' ? (width - totalWidth * scale) / 2
    : width - totalWidth * scale - margin;
  const top = vertical === 'top' ? margin : vertical === 'middle' ? (height - totalHeight * scale) / 2
    : height - totalHeight * scale - margin;
  context.save();
  context.translate(left, top);
  context.scale(scale, scale);
  context.fillStyle = table.background;
  context.fillRect(0, 0, totalWidth, totalHeight);
  for (const cell of table.cells) {
    const cellX = x[cell.column];
    const cellY = y[cell.row];
    const cellWidth = x[cell.endColumn + 1] - cellX;
    const cellHeight = y[cell.endRow + 1] - cellY;
    context.fillStyle = cell.background;
    context.fillRect(cellX, cellY, cellWidth, cellHeight);
    if (table.borderWidth) {
      context.strokeStyle = table.border;
      context.lineWidth = table.borderWidth;
      context.strokeRect(cellX, cellY, cellWidth, cellHeight);
    }
    context.save();
    context.beginPath();
    context.rect(cellX, cellY, cellWidth, cellHeight);
    context.clip();
    context.font = cell.font;
    context.fillStyle = cell.color;
    context.textAlign = cell.horizontal;
    context.textBaseline = 'middle';
    const step = cell.size + 3;
    const textX = cell.horizontal === 'left' ? cellX + 7 : cell.horizontal === 'right' ? cellX + cellWidth - 7 : cellX + cellWidth / 2;
    const textY = cell.vertical === 'top' ? cellY + 4 : cell.vertical === 'bottom' ? cellY + cellHeight - cell.lines.length * step - 4
      : cellY + (cellHeight - cell.lines.length * step) / 2;
    cell.lines.forEach((line, index) => context.fillText(line, textX, textY + (index + 0.5) * step));
    context.restore();
  }
  if (table.frameWidth) {
    context.strokeStyle = table.frame;
    context.lineWidth = table.frameWidth;
    context.strokeRect(0, 0, totalWidth, totalHeight);
  }
  context.restore();
}

const gaussianTrendLabels = new Map<string, readonly [string, string]>([
  ['Time Frame', ['周期', 'Time Frame']],
  ['Signal', ['趋势信号', 'Signal']],
  ['暂无数据', ['暂无数据', 'No data']],
  ['Bullish', ['趋向上涨', 'Bullish']],
  ['Bearish', ['趋向下跌', 'Bearish']],
  ['Ranging', ['横盘震荡', 'Ranging']],
  ['Note', ['说明', 'Note']],
  ["Mid-trend signals disabled, 'Ranging' signals won't appear.",
    ['震荡信号已关闭，不显示横盘状态。', "Mid-trend signals disabled, 'Ranging' signals won't appear."]],
]);

export function tablePrimitive(tables: PineTable[], presetId?: string): ISeriesPrimitive<Time> {
  const contents = [...new Map(tables.map((table) => [table.position, table])).values()];
  let display = contents;
  let displayLocale: Locale | undefined;
  return {
    paneViews: () => [{
      zOrder: () => 'top',
      renderer: () => ({
        draw(target) {
          const locale = getLocale();
          if (presetId === 'gaussian-trend' && locale !== displayLocale) {
            displayLocale = locale;
            display = contents.map((table) => ({ ...table, cells: table.cells.map((cell) => ({ ...cell,
              lines: cell.lines.map((line) => {
                const label = gaussianTrendLabels.get(line);
                return label ? translateLabel(label, locale) : line;
              }),
            })) }));
          }
          target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
            for (const table of display) paintTable(context, table, width, height);
          });
        },
      }),
    }],
  };
}
