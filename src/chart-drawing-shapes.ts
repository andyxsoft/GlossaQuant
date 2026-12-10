export interface DrawingPoint { x: number; y: number }
export type Polygon = readonly DrawingPoint[];
export interface DrawingRectangle { left: number; right: number; top: number; bottom: number }

export interface ShapeSegment {
  from: DrawingPoint;
  to: DrawingPoint;
  dashed?: boolean;
  fib?: { level: number; price: number };
}

const projectedEpsilon = 1e-7;

function finitePoint({ x, y }: DrawingPoint) {
  return Number.isFinite(x) && Number.isFinite(y);
}

export function parallelChannel(start: DrawingPoint, end: DrawingPoint, widthAnchor: DrawingPoint,
  includeMidpoint = true): { segments: ShapeSegment[]; polygon: Polygon } | undefined {
  if (!finitePoint(start) || !finitePoint(end) || !finitePoint(widthAnchor)) return;
  const elapsed = end.x - start.x;
  if (!Number.isFinite(elapsed) || Math.abs(elapsed) <= projectedEpsilon) return;
  const slope = (end.y - start.y) / elapsed;
  const verticalOffset = widthAnchor.y - (start.y + (widthAnchor.x - start.x) * slope);
  if (!Number.isFinite(verticalOffset) || Math.abs(verticalOffset) <= projectedEpsilon) return;
  const translate = ({ x, y }: DrawingPoint, offset: number) => ({ x, y: y + offset });
  const sideStart = translate(start, verticalOffset);
  const sideEnd = translate(end, verticalOffset);
  if (!finitePoint(sideStart) || !finitePoint(sideEnd)) return;
  const segments: ShapeSegment[] = [{ from: start, to: end }, { from: sideStart, to: sideEnd }];
  if (includeMidpoint) segments.push({ from: translate(start, verticalOffset / 2), to: translate(end, verticalOffset / 2), dashed: true });
  return { segments, polygon: [start, end, sideEnd, sideStart] };
}

export function pointInDrawingPolygon(point: DrawingPoint, polygon: Polygon) {
  if (polygon.length < 3 || !finitePoint(point) || polygon.some((vertex) => !finitePoint(vertex))) return false;
  let inside = false;
  for (let index = 0; index < polygon.length; index++) {
    const from = polygon[index];
    const to = polygon[(index + 1) % polygon.length];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const cross = (point.x - from.x) * dy - (point.y - from.y) * dx;
    if (Math.abs(cross) <= projectedEpsilon * Math.max(1, Math.abs(dx), Math.abs(dy))
      && point.x >= Math.min(from.x, to.x) - projectedEpsilon && point.x <= Math.max(from.x, to.x) + projectedEpsilon
      && point.y >= Math.min(from.y, to.y) - projectedEpsilon && point.y <= Math.max(from.y, to.y) + projectedEpsilon) return true;
    if ((from.y > point.y) !== (to.y > point.y)
      && point.x < from.x + dx * ((point.y - from.y) / dy)) inside = !inside;
  }
  return inside;
}

function segmentIntersectsRectangle({ from, to }: ShapeSegment, { left, right, top, bottom }: DrawingRectangle) {
  const start = Math.max(left, Math.min(from.x, to.x));
  const end = Math.min(right, Math.max(from.x, to.x));
  if (start > end) return false;
  const yAt = (x: number) => from.y + (to.y - from.y) * (x - from.x) / (to.x - from.x);
  const [a, b] = from.x === to.x ? [from.y, to.y] : [yAt(start), yAt(end)];
  return Math.min(a, b) <= bottom && Math.max(a, b) >= top;
}

export function drawingIntersectsRectangle(shape: {
  segments: readonly ShapeSegment[]; shade?: DrawingRectangle; text?: DrawingRectangle; polygon?: Polygon;
}, rectangle: DrawingRectangle) {
  const touches = (box?: DrawingRectangle) => box && box.left <= rectangle.right && box.right >= rectangle.left
    && box.top <= rectangle.bottom && box.bottom >= rectangle.top;
  if (touches(shape.shade) || touches(shape.text)
    || shape.segments.some((segment) => segmentIntersectsRectangle(segment, rectangle))) return true;
  const polygon = shape.polygon;
  if (!polygon?.length) return false;
  const center = { x: (rectangle.left + rectangle.right) / 2, y: (rectangle.top + rectangle.bottom) / 2 };
  return pointInDrawingPolygon(center, polygon) || polygon.some((from, index) => {
    const to = polygon[(index + 1) % polygon.length];
    return segmentIntersectsRectangle({ from, to }, rectangle);
  });
}

const trendFibRatios = [0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618] as const;
export const trendFibLabelPriority: readonly number[] = [0.618, 1, 1.618, 0, 0.382, 1.272, 2, 2.618];

export function trendFibLevels(startPrice: number, endPrice: number, originPrice: number): [number, number][] {
  const move = endPrice - startPrice;
  if (!Number.isFinite(move) || !Number.isFinite(originPrice) || move === 0) return [];
  const levels: [number, number][] = [];
  for (const ratio of trendFibRatios) {
    const price = originPrice + ratio * move;
    if (Number.isFinite(price)) levels.push([ratio, price]);
  }
  return levels;
}

export const maxChartTextLength = 240;
export const maxChartTextLines = 6;
const textFont = '600 12px system-ui, sans-serif';
const lineHeight = 16;
const padX = 6;
const padY = 5;
const gap = 7;
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const invisible = /^[\p{White_Space}\p{Cf}]*$/u;
const invalidText = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|\p{Surrogate}/u;

export function normalizeChartText(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const lines = value.replace(/\r\n?|\u2028|\u2029/g, '\n').split('\n');
  const first = lines.findIndex((line) => !invisible.test(line));
  if (first === -1) return;
  let end = lines.length;
  while (invisible.test(lines[end - 1])) end--;
  if (end - first > maxChartTextLines) return;
  const text = lines.slice(first, end).join('\n');
  if (invalidText.test(text) || Array.from(text).length > maxChartTextLength) return;
  return text;
}

export interface ChartTextLayout {
  left: number;
  top: number;
  right: number;
  bottom: number;
  lines: readonly string[];
}

interface ChartTextColors { text: string; background: string; border?: string }
let measureContext: CanvasRenderingContext2D | null | undefined;

function defaultTextWidth(text: string) {
  if (measureContext === undefined && typeof document !== 'undefined') {
    measureContext = document.createElement('canvas').getContext('2d');
    if (measureContext) measureContext.font = textFont;
  }
  return measureContext?.measureText(text).width ?? Array.from(text).length * 7;
}

function fitChartText(line: string, width: number, measure: (text: string) => number) {
  if (measure(line) <= width) return line;
  const ellipsis = '…';
  if (measure(ellipsis) > width) return '';
  const parts = graphemes ? Array.from(graphemes.segment(line), ({ segment }) => segment) : Array.from(line);
  let low = 0;
  let high = parts.length;
  while (low < high) {
    const middle = Math.floor((low + high + 1) / 2);
    if (measure(parts.slice(0, middle).join('') + ellipsis) <= width) low = middle;
    else high = middle - 1;
  }
  return parts.slice(0, low).join('') + ellipsis;
}

function boxOrigin(anchor: number, size: number, span: number) {
  if (anchor + gap + size <= span) return anchor + gap;
  if (anchor - gap - size >= 0) return anchor - gap - size;
  return Math.min(Math.max(0, anchor), span - size);
}

export function layoutChartText(anchor: DrawingPoint, text: string, view: { width: number; height: number },
  measureWidth = defaultTextWidth): ChartTextLayout | undefined {
  const { width, height } = view;
  if (!finitePoint(anchor) || !Number.isFinite(width) || !Number.isFinite(height)
    || anchor.x < 0 || anchor.x >= width || anchor.y < 0 || anchor.y >= height
    || width <= padX * 2 || height < lineHeight + padY * 2) return;
  const normalized = normalizeChartText(text);
  if (!normalized) return;
  const availableLines = Math.floor((height - padY * 2) / lineHeight);
  const fullLines = normalized.split('\n').map((line) => line.replace(/\t/g, '    '));
  const measure = (value: string) => {
    const pixels = measureWidth(value);
    return Number.isFinite(pixels) && pixels >= 0 ? pixels : defaultTextWidth(value);
  };
  const lines = fullLines.slice(0, availableLines).map((line, index) => {
    const remaining = index + 1 === availableLines && index + 1 < fullLines.length;
    return fitChartText(remaining ? `${line}…` : line, width - padX * 2, measure);
  });
  if (lines.every((line) => invisible.test(line))) return;
  const wide = Math.min(width, Math.ceil(Math.max(...lines.map(measure))) + padX * 2);
  const tall = lines.length * lineHeight + padY * 2;
  const left = boxOrigin(anchor.x, wide, width);
  const top = boxOrigin(anchor.y, tall, height);
  return { left, top, right: left + wide, bottom: top + tall, lines };
}

export function drawChartText(context: CanvasRenderingContext2D, layout: ChartTextLayout, colors: ChartTextColors) {
  const { left, top, right, bottom, lines } = layout;
  const width = right - left;
  const height = bottom - top;
  context.save();
  context.beginPath();
  context.rect(left, top, width, height);
  context.clip();
  context.fillStyle = colors.background;
  context.fillRect(left, top, width, height);
  if (colors.border) {
    context.strokeStyle = colors.border;
    context.setLineDash([]);
    context.lineWidth = 1;
    context.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
  }
  context.font = textFont;
  context.fillStyle = colors.text;
  context.textAlign = 'left';
  context.textBaseline = 'top';
  lines.forEach((line, index) => context.fillText(line, left + padX, top + padY + index * lineHeight));
  context.restore();
}
