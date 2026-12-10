export interface ChartLogicalRange { from: number; to: number }
export interface ChartNavigationBounds { first: number; last: number }
export type ChartNavigationAction = 'pan-left' | 'pan-right' | 'zoom-in' | 'zoom-out' | 'fit' | 'latest';

const leftPadding = 1;
const rightPadding = 3;
const minimumSpan = 6;
const panFraction = 0.25;
const zoomFraction = 0.8;
const selectionPadding = 0.75;

function outerRange({ first, last }: ChartNavigationBounds): ChartLogicalRange | undefined {
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first) return;
  return { from: first - leftPadding, to: last + rightPadding };
}

function rangeWidth(range?: ChartLogicalRange | null) {
  if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to)) return 0;
  const width = range.to - range.from;
  return Number.isFinite(width) && width > 0 ? width : 0;
}

function constrain(from: number, span: number, outer: ChartLogicalRange, { first, last }: ChartNavigationBounds) {
  // Reserve space for the endpoint candle when panning tightly against either edge.
  const margin = Math.min(0.5, span / 2);
  const lower = Math.max(outer.from, first + margin - span);
  const upper = Math.min(outer.to - span, last - margin);
  const left = Math.max(lower, Math.min(from, upper));
  return { from: left, to: left + span };
}

export function navigateChartRange(current: ChartLogicalRange | null | undefined, bounds: ChartNavigationBounds,
  action: ChartNavigationAction, { panStep }: { panStep?: number } = {}): ChartLogicalRange | undefined {
  const outer = outerRange(bounds);
  if (!outer || action === 'fit') return outer;
  const capacity = outer.to - outer.from;
  const currentWidth = rangeWidth(current);
  const span = currentWidth ? Math.min(currentWidth, capacity) : capacity;
  const range = constrain(currentWidth && current ? current.from + (currentWidth - span) / 2 : outer.from, span, outer, bounds);
  if (action === 'latest') return constrain(outer.to - span, span, outer, bounds);
  if (action === 'pan-left' || action === 'pan-right') {
    const direction = action === 'pan-left' ? -1 : 1;
    const step = typeof panStep === 'number' && Number.isFinite(panStep) && panStep > 0 ? panStep : Math.max(1, span * panFraction);
    return constrain(range.from + direction * step, span, outer, bounds);
  }

  const shortest = Math.min(minimumSpan, span);
  const nextSpan = Math.max(shortest, Math.min(capacity, action === 'zoom-in' ? span * zoomFraction : span / zoomFraction));
  if (nextSpan === span) return range;
  const atLatest = range.to >= bounds.last - Math.min(0.5, span / 16);
  const anchor = atLatest ? Math.min(range.to, bounds.last) : range.from + span / 2;
  const anchorFraction = (anchor - range.from) / span;
  return constrain(anchor - anchorFraction * nextSpan, nextSpan, outer, bounds);
}

export function fitChartNavigationRange(selection: ChartLogicalRange, bounds: ChartNavigationBounds,
  current?: ChartLogicalRange | null): ChartLogicalRange | undefined {
  const outer = outerRange(bounds);
  if (!outer || !Number.isFinite(selection.from) || !Number.isFinite(selection.to)) return;
  const first = Math.min(selection.from, selection.to);
  const last = Math.max(selection.from, selection.to);
  if (last < bounds.first || first > bounds.last) return;
  const start = Math.max(bounds.first, Math.floor(first));
  const end = Math.min(bounds.last, Math.ceil(last));
  const capacity = outer.to - outer.from;
  const allowed = Math.min(capacity, rangeWidth(current) || capacity);
  const span = Math.max(Math.min(minimumSpan, allowed), Math.min(allowed, end - start + selectionPadding * 2));
  return constrain(start + (end - start - span) / 2, span, outer, bounds);
}
