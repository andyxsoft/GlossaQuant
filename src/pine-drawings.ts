import type { IChartApi, IPrimitivePaneView, ISeriesPrimitive, Logical, Time, UTCTimestamp } from 'lightweight-charts';
import type { Dataset } from './data';
import type { Plot } from './pine';
import { chartPalette, pineColor } from './theme';

type Point = { x: number; y: number };
type Vertical = 'price' | 'above' | 'below' | 'top' | 'bottom';
type Extend = 'none' | 'left' | 'right' | 'both';
type TextSize = string | number;

interface Stroke {
  color: string;
  width: number;
  style: string;
}

interface Segment {
  first: Point;
  last: Point;
  extend: Extend;
}

export type Drawing =
  | (Segment & { kind: 'line'; stroke: Stroke })
  | { kind: 'box'; first: Point; last: Point; extend: Extend; stroke: Stroke; fill: string;
    text: string; textColor: string; size: TextSize; align: string; valign: string }
  | { kind: 'polyline'; points: Point[]; curved: boolean; closed: boolean; stroke: Stroke; fill: string }
  | { kind: 'linefill'; lines: [Segment, Segment]; fill: string }
  | { kind: 'label'; point: Point; vertical: Vertical; text: string; glyph: string; color: string;
    textColor: string; size: TextSize; style: string; align: string };

type PriceScale = { priceToCoordinate(price: number): number | null };

const drawingStyles = new Set(['drawing_line', 'drawing_box', 'drawing_polyline', 'linefill', 'label']);
const locations: Record<string, Vertical> = {
  ab: 'above', bl: 'below', pr: 'price', AboveBar: 'above', BelowBar: 'below', Top: 'top', Bottom: 'bottom', Absolute: 'price',
};
const sizes: Record<string, number> = { tiny: 9, small: 11, normal: 13, large: 16, huge: 20, auto: 12 };
const glyphs: Record<string, string> = {
  triangle_up: '▲', triangle_down: '▼', triangleup: '▲', triangledown: '▼', arrow_up: '↑', arrow_down: '↓',
  arrowup: '↑', arrowdown: '↓', circle: '●', square: '■', diamond: '◆', cross: '+', xcross: '×', flag: '⚑',
};
const dash: Record<string, number[]> = { style_dashed: [5, 4], style_dotted: [1, 3], dashed: [5, 4], dotted: [1, 3] };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown, fallback = '') => typeof value === 'string' && value ? value : fallback;
const color = (value: unknown, fallback: string) => value === null || (typeof value === 'number' && !finite(value))
  ? 'transparent' : pineColor(value, fallback);
const textSize = (value: unknown): TextSize => finite(value) || typeof value === 'string' ? value : 'normal';
const extend = (value: unknown): Extend => value === 'l' || value === 'left' ? 'left'
  : value === 'r' || value === 'right' ? 'right' : value === 'b' || value === 'both' ? 'both' : 'none';
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function isDrawingPlot(style: string) {
  return drawingStyles.has(style);
}

function logicalAt(dataset: Dataset, time: number) {
  const bars = dataset.candles;
  const first = bars[0].time;
  const last = bars[bars.length - 1].time;
  if (time <= first) return (time - first) / dataset.interval;
  if (time >= last) return bars.length - 1 + (time - last) / dataset.interval;

  let left = 0;
  let right = bars.length - 1;
  while (right - left > 1) {
    const middle = (left + right) >>> 1;
    if (bars[middle].time <= time) left = middle;
    else right = middle;
  }
  return left + (time - bars[left].time) / (bars[right].time - bars[left].time);
}

function segment(value: unknown, dataset: Dataset): Segment | undefined {
  const line = object(value);
  if (!line || line._deleted) return;
  const { x1, y1, x2, y2 } = line;
  if (!finite(x1) || !finite(y1) || !finite(x2) || !finite(y2)) return;
  const x = (position: number) => line.xloc === 'bt' ? logicalAt(dataset, position / 1000) : position;
  return { first: { x: x(x1), y: y1 }, last: { x: x(x2), y: y2 }, extend: extend(line.extend) };
}

export function snapshotDrawings(plot: Plot, dataset: Dataset, main: boolean): Drawing[] {
  const snapshot: unknown = plot.data.at(-1)?.value;
  if (!Array.isArray(snapshot)) return [];
  const drawings: Drawing[] = [];
  for (const value of snapshot) {
    const item = object(value);
    if (!item || item._deleted) continue;
    const x = (value: number) => item.xloc === 'bt' ? logicalAt(dataset, value / 1000) : value;
    if (plot.options.style === 'drawing_line') {
      const edge = segment(item, dataset);
      if (!edge) continue;
      drawings.push({ kind: 'line', ...edge, stroke: { color: color(item.color, '#2962ff'), width: finite(item.width) ? item.width : 1,
          style: text(item.style) } });
    } else if (plot.options.style === 'drawing_box') {
      if (!finite(item.left) || !finite(item.right) || !finite(item.top) || !finite(item.bottom)) continue;
      drawings.push({ kind: 'box', first: { x: x(item.left), y: item.top }, last: { x: x(item.right), y: item.bottom },
        extend: extend(item.extend), stroke: { color: color(item.border_color, '#2962ff'), width: finite(item.border_width) ? item.border_width : 1,
          style: text(item.border_style) }, fill: color(item.bgcolor, '#2962ff'), text: text(item.text),
        textColor: color(item.text_color, '#000000'), size: textSize(item.text_size), align: text(item.text_halign), valign: text(item.text_valign) });
    } else if (plot.options.style === 'linefill') {
      const first = segment(item.line1, dataset);
      const second = segment(item.line2, dataset);
      if (first && second) drawings.push({ kind: 'linefill', lines: [first, second], fill: color(item.color, 'transparent') });
    } else if (plot.options.style === 'drawing_polyline') {
      if (!Array.isArray(item.points) || item.points.length < 2) continue;
      const points = item.points.flatMap((raw) => {
        const point = object(raw);
        const position = item.xloc === 'bt' ? point?.time : point?.index;
        return point && finite(position) && finite(point.price) ? [{ x: x(position), y: point.price }] : [];
      });
      if (points.length !== item.points.length) continue;
      drawings.push({ kind: 'polyline', points, curved: item.curved === true, closed: item.closed === true,
        stroke: { color: color(item.line_color, '#2962ff'), width: finite(item.line_width) ? item.line_width : 1,
          style: text(item.line_style) }, fill: color(item.fill_color, 'transparent') });
    } else {
      const vertical = locations[text(item.yloc)] ?? 'price';
      if (!finite(item.x) || (vertical === 'price' && !finite(item.y))) continue;
      const location = !main && vertical === 'above' ? 'top' : !main && vertical === 'below' ? 'bottom' : vertical;
      const style = text(item.style, 'style_label_down');
      drawings.push({ kind: 'label', point: { x: x(item.x), y: finite(item.y) ? item.y : 0 }, vertical: location,
        text: text(item.text), glyph: glyphs[style.replace(/^style_/, '')] ?? '', color: color(item.color, '#2962ff'),
        textColor: color(item.textcolor, '#ffffff'), style, align: text(item.textalign), size: textSize(item.size) });
    }
  }
  return drawings;
}

export function signalDrawings(plot: Plot, dataset: Dataset, main: boolean, colors: { line: string; foreground: string }): Drawing[] {
  const drawings: Drawing[] = [];
  for (const point of plot.data) {
    const options = { ...plot.options, ...point.options };
    const isCircle = options.style === 'style_circles';
    const vertical = isCircle ? 'price' : locations[options.location ?? 'AboveBar'] ?? 'above';
    if (vertical === 'price' ? !finite(point.value) : point.value !== true && (!finite(point.value) || point.value === 0)) continue;
    const shape = options.shape ?? 'shape_xcross';
    const isChar = options.style === 'char';
    const glyph = isCircle ? glyphs.circle : isChar ? options.char ?? '' : glyphs[shape.replace(/^shape_/, '')] ?? '';
    const style = shape.startsWith('shape_label_') ? shape.replace(/^shape_/, 'style_') : '';
    const label = isChar ? '' : options.text ?? '';
    if (!glyph && !label && !style) continue;
    const location = !main && vertical === 'above' ? 'top' : !main && vertical === 'below' ? 'bottom' : vertical;
    drawings.push({ kind: 'label', point: { x: logicalAt(dataset, point.time / 1000) + (options.offset ?? 0),
      y: finite(point.value) ? point.value : 0 }, vertical: location, glyph, text: label, style, align: 'center',
      color: color(options.color, colors.line), textColor: color(options.textcolor, colors.foreground),
      size: isCircle ? Math.max(6, (options.linewidth ?? 2) * 2) : textSize(options.size) });
  }
  return drawings;
}

function strokeStyle(context: CanvasRenderingContext2D, stroke: Stroke) {
  context.strokeStyle = stroke.color;
  context.lineWidth = Math.min(100, Math.max(1, stroke.width));
  context.setLineDash(dash[stroke.style] ?? []);
}

function arrow(context: CanvasRenderingContext2D, tip: Point, other: Point, stroke: Stroke) {
  const angle = Math.atan2(tip.y - other.y, tip.x - other.x);
  const length = Math.max(6, Math.min(14, stroke.width * 3));
  context.fillStyle = stroke.color;
  context.beginPath();
  context.moveTo(tip.x, tip.y);
  for (const side of [-1, 1]) {
    const arm = angle + side * (Math.PI / 6);
    context.lineTo(tip.x - Math.cos(arm) * length, tip.y - Math.sin(arm) * length);
  }
  context.closePath();
  context.fill();
}

function drawLine(context: CanvasRenderingContext2D, line: Extract<Drawing, { kind: 'line' }>, first: Point, last: Point,
  width: number, height: number) {
  if (line.stroke.width <= 0 || line.stroke.color === 'transparent') return;
  const left = first.x <= last.x ? first : last;
  const right = first.x <= last.x ? last : first;
  const dx = right.x - left.x;
  const dy = right.y - left.y;
  if (dx === 0 && dy === 0) return;

  let lo = line.extend === 'left' || line.extend === 'both' ? -Infinity : 0;
  let hi = line.extend === 'right' || line.extend === 'both' ? Infinity : 1;
  const margin = Math.min(100, line.stroke.width) + 2;
  for (const [origin, delta, limit] of [[left.x, dx, width], [left.y, dy, height]]) {
    if (delta === 0) {
      if (origin < -margin || origin > limit + margin) return;
      continue;
    }
    const from = (-margin - origin) / delta;
    const to = (limit + margin - origin) / delta;
    lo = Math.max(lo, Math.min(from, to));
    hi = Math.min(hi, Math.max(from, to));
  }
  if (lo > hi) return;
  strokeStyle(context, line.stroke);
  context.beginPath();
  context.moveTo(left.x + dx * lo, left.y + dy * lo);
  context.lineTo(left.x + dx * hi, left.y + dy * hi);
  context.stroke();
  if (line.stroke.style === 'style_arrow_left' || line.stroke.style === 'style_arrow_both') arrow(context, first, last, line.stroke);
  if (line.stroke.style === 'style_arrow_right' || line.stroke.style === 'style_arrow_both') arrow(context, last, first, line.stroke);
}

function fontSize(size: TextSize) {
  return typeof size === 'number' ? Math.max(6, Math.min(48, size)) : sizes[size] ?? sizes.normal;
}

function drawBox(context: CanvasRenderingContext2D, box: Extract<Drawing, { kind: 'box' }>, first: Point, last: Point,
  width: number, height: number) {
  const margin = Math.min(100, Math.max(1, box.stroke.width)) + 2;
  const left = box.extend === 'left' || box.extend === 'both' ? -margin : Math.min(first.x, last.x);
  const right = box.extend === 'right' || box.extend === 'both' ? width + margin : Math.max(first.x, last.x);
  const top = Math.min(first.y, last.y);
  const bottom = Math.max(first.y, last.y);
  if (left > width || right < 0 || top > height || bottom < 0) return;
  const x = Math.max(-margin, left);
  const y = Math.max(-margin, top);
  const w = Math.max(1, Math.min(width + margin, right) - x);
  const h = Math.min(height + margin, bottom) - y;
  context.fillStyle = box.fill;
  context.fillRect(x, y, w, h);
  if (box.stroke.width > 0) {
    strokeStyle(context, box.stroke);
    context.strokeRect(x, y, w, h);
  }
  if (!box.text) return;
  const size = fontSize(box.size);
  const lines = box.text.split('\n');
  const step = size + 2;
  context.save();
  context.beginPath();
  context.rect(x, y, w, h);
  context.clip();
  context.font = `${size}px system-ui, sans-serif`;
  context.fillStyle = box.textColor;
  context.textAlign = box.align === 'left' || box.align === 'right' ? box.align : 'center';
  context.textBaseline = 'top';
  const tx = box.align === 'left' ? left + 3 : box.align === 'right' ? right - 3 : (left + right) / 2;
  const ty = box.valign === 'top' ? top + 3 : box.valign === 'bottom' ? bottom - 3 - lines.length * step
    : (top + bottom - lines.length * step) / 2;
  lines.forEach((line, index) => context.fillText(line, tx, ty + index * step));
  context.restore();
}

function drawLabel(context: CanvasRenderingContext2D, label: Extract<Drawing, { kind: 'label' }>, x: number, y: number) {
  const size = fontSize(label.size);
  context.font = `${size}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  if (label.glyph) {
    context.fillStyle = label.color;
    context.fillText(label.glyph, x, y);
  }
  if (!label.text) {
    if (label.style === 'style_label_up' || label.style === 'style_label_down') {
      const halfWidth = size / 2;
      const direction = label.style === 'style_label_up' ? 1 : -1;
      const shoulder = y + direction * size / 3;
      const edge = y + direction * size;
      context.fillStyle = label.color;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x - halfWidth, shoulder);
      context.lineTo(x - halfWidth, edge);
      context.lineTo(x + halfWidth, edge);
      context.lineTo(x + halfWidth, shoulder);
      context.closePath();
      context.fill();
    }
    return;
  }
  const lines = label.text.split('\n');
  const step = size + 2;
  const width = lines.reduce((max, line) => Math.max(max, context.measureText(line).width), 0) + 10;
  const height = lines.length * step + 6;
  const left = label.style === 'style_label_left' ? x + 5 : label.style === 'style_label_right' ? x - width - 5
    : label.style.endsWith('_left') ? x : label.style.endsWith('_right') ? x - width : x - width / 2;
  const top = label.style.includes('_upper_') || label.style === 'style_label_down' ? y - height - 4
    : label.style.includes('_lower_') || label.style === 'style_label_up' ? y + 4
      : label.glyph && (label.vertical === 'top' || label.vertical === 'above') ? y - size - height / 2 : y - height / 2;
  if (label.style.startsWith('style_label_')) {
    context.fillStyle = label.color;
    context.beginPath();
    context.roundRect(left, top, width, height, 3);
    context.fill();
  }
  context.fillStyle = label.textColor;
  context.textAlign = label.align === 'left' || label.align === 'right' ? label.align : 'center';
  const tx = label.align === 'left' ? left + 5 : label.align === 'right' ? left + width - 5 : left + width / 2;
  lines.forEach((line, index) => context.fillText(line, tx, top + 3 + step * (index + 0.5)));
}

function drawPolyline(context: CanvasRenderingContext2D, line: Extract<Drawing, { kind: 'polyline' }>, points: Point[]) {
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  const last = points.length - 1;
  const at = (index: number) => points[line.closed
    ? (index + points.length) % points.length : Math.max(0, Math.min(last, index))];
  for (let index = 1; index <= last + Number(line.closed); index++) {
    const end = at(index);
    if (line.curved && points.length > 2) {
      const before = at(index - 2);
      const start = at(index - 1);
      const after = at(index + 1);
      context.bezierCurveTo(
        start.x + (end.x - before.x) / 6, start.y + (end.y - before.y) / 6,
        end.x - (after.x - start.x) / 6, end.y - (after.y - start.y) / 6, end.x, end.y,
      );
    } else context.lineTo(end.x, end.y);
  }
  if (line.closed) {
    context.closePath();
    context.fillStyle = line.fill;
    context.fill();
  }
  if (line.stroke.width > 0 && line.stroke.color !== 'transparent') {
    strokeStyle(context, line.stroke);
    context.stroke();
  }
}

function drawLineFill(
  context: CanvasRenderingContext2D, drawing: Extract<Drawing, { kind: 'linefill' }>,
  project: (point: Point) => Point | null, width: number,
) {
  const extendLeft = drawing.lines.every(({ extend }) => extend === 'left' || extend === 'both');
  const extendRight = drawing.lines.every(({ extend }) => extend === 'right' || extend === 'both');
  const edges: [Point, Point][] = [];
  for (const line of drawing.lines) {
    const start = project(line.first);
    const end = project(line.last);
    if (!start || !end) return;
    const [left, right] = start.x <= end.x ? [start, end] : [end, start];
    const dx = right.x - left.x;
    if (!dx) {
      edges.push([left, right]);
      continue;
    }
    const at = (x: number): Point => ({ x, y: left.y + (right.y - left.y) * (x - left.x) / dx });
    edges.push([extendLeft && left.x > 0 ? at(0) : left, extendRight && right.x < width ? at(width) : right]);
  }
  const [first, second] = edges;
  context.beginPath();
  context.moveTo(first[0].x, first[0].y);
  for (const point of [first[1], second[1], second[0]]) context.lineTo(point.x, point.y);
  context.closePath();
  context.fillStyle = drawing.fill;
  context.fill();
}

function drawingPoints(drawing: Drawing) {
  if (drawing.kind === 'label') return drawing.vertical === 'price' ? [drawing.point] : [];
  if (drawing.kind === 'polyline') return drawing.points;
  if (drawing.kind === 'linefill') return drawing.lines.flatMap(({ first, last }) => [first, last]);
  return [drawing.first, drawing.last];
}

export function drawingPrice(drawing: Drawing) {
  return drawingPoints(drawing)[0]?.y ?? 0;
}

export function drawingPrimitive(chart: IChartApi, series: PriceScale, dataset: Dataset, drawings: Drawing[]): ISeriesPrimitive<Time> {
  const xAt = (logical: number) => {
    const scale = chart.timeScale();
    const start = Math.floor(logical);
    const first = scale.logicalToCoordinate(start as Logical);
    if (start === logical || first === null) return first;
    const second = scale.logicalToCoordinate((start + 1) as Logical);
    return second === null ? null : first + (second - first) * (logical - start);
  };
  const project = (point: Point): Point | null => {
    const x = xAt(point.x);
    const y = series.priceToCoordinate(point.y);
    return x === null || y === null ? null : { x, y };
  };
  const fills = drawings.filter((drawing) => drawing.kind === 'linefill');
  const shapes = drawings.filter((drawing) => drawing.kind !== 'linefill');
  const views: IPrimitivePaneView[] = [{
    zOrder: () => 'bottom',
    renderer: () => ({
      draw(target) {
        target.useMediaCoordinateSpace(({ context, mediaSize: { width } }) => {
          context.save();
          for (const fill of fills) drawLineFill(context, fill, project, width);
          context.restore();
        });
      },
    }),
  }, {
    zOrder: () => 'top',
    renderer: () => ({
      draw(target) {
        target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
          context.save();
          for (const drawing of shapes) {
            if (drawing.kind === 'label') {
              const x = xAt(drawing.point.x);
              if (x === null || x < -60 || x > width + 60) continue;
              const margin = fontSize(drawing.size) + 3;
              const bar = dataset.candles[Math.round(drawing.point.x)];
              let y: number | null;
              if (drawing.vertical === 'top') y = margin;
              else if (drawing.vertical === 'bottom') y = height - margin;
              else if (drawing.vertical === 'above' || drawing.vertical === 'below') {
                if (!bar) continue;
                const above = drawing.vertical === 'above';
                const priceY = series.priceToCoordinate(above ? bar.high : bar.low);
                y = priceY === null ? null : priceY + (above ? -margin : margin);
              } else y = series.priceToCoordinate(drawing.point.y);
              if (y !== null) drawLabel(context, drawing, x, y);
              continue;
            }
            if (drawing.kind === 'polyline') {
              const points = drawing.points.map(project).filter((point): point is Point => point !== null);
              if (points.length === drawing.points.length) drawPolyline(context, drawing, points);
              continue;
            }
            const first = project(drawing.first);
            const last = project(drawing.last);
            if (!first || !last) continue;
            if (drawing.kind === 'line') drawLine(context, drawing, first, last, width, height);
            else drawBox(context, drawing, first, last, width, height);
          }
          context.restore();
        });
      },
    }),
  }];

  return {
    paneViews: () => views,
    autoscaleInfo(from, to) {
      let minValue = Infinity;
      let maxValue = -Infinity;
      for (const drawing of drawings) {
        const points = drawingPoints(drawing).filter((point) => drawing.kind !== 'polyline' || (point.x >= from - 1 && point.x <= to + 1));
        if (!points.length) continue;
        const extendsLeft = 'extend' in drawing && (drawing.extend === 'left' || drawing.extend === 'both');
        const extendsRight = 'extend' in drawing && (drawing.extend === 'right' || drawing.extend === 'both');
        if ((!extendsLeft && points.every(({ x }) => x > to)) || (!extendsRight && points.every(({ x }) => x < from))) continue;
        for (const point of points) {
          minValue = Math.min(minValue, point.y);
          maxValue = Math.max(maxValue, point.y);
        }
      }
      return minValue <= maxValue ? { priceRange: { minValue, maxValue } } : null;
    },
  };
}

export function brokenLinePrimitive(chart: IChartApi, series: PriceScale, plot: Plot): ISeriesPrimitive<Time> {
  const points = plot.data.map((point) => ({
    time: Math.floor(point.time / 1000) as UTCTimestamp,
    value: point.value,
    color: color(point.options ? point.options.color ?? null : plot.options.color, chartPalette().line),
  }));
  const views: IPrimitivePaneView[] = [{
    renderer: () => ({
      draw(target) {
        const scale = chart.timeScale();
        const visible = scale.getVisibleRange();
        if (!visible) return;
        const from = Number(visible.from);
        const to = Number(visible.to);
        const first = points.findIndex((point) => point.time >= from);
        if (first < 0) return;
        target.useMediaCoordinateSpace(({ context }) => {
          context.save();
          let previous: Point | undefined;
          let previousColor = '';
          let open = false;
          for (let i = Math.max(0, first - 1); i < points.length; i++) {
            const point = points[i];
            const x = scale.timeToCoordinate(point.time);
            const y = finite(point.value) ? series.priceToCoordinate(point.value) : null;
            if (x === null || y === null || point.color === 'transparent') {
              if (open) context.stroke();
              open = false;
              previous = undefined;
            } else {
              if (previous) {
                if (!open || point.color !== previousColor) {
                  if (open) context.stroke();
                  strokeStyle(context, { color: point.color, width: plot.options.linewidth ?? 1, style: plot.options.linestyle ?? '' });
                  context.beginPath();
                  context.moveTo(previous.x, previous.y);
                  open = true;
                }
                context.lineTo(x, y);
              }
              previous = { x, y };
              previousColor = point.color;
            }
            if (point.time > to) break;
          }
          if (open) context.stroke();
          context.restore();
        });
      },
    }),
  }];
  return { paneViews: () => views };
}
