import { workspaceStorage } from './workspace-storage';
import {
  CrosshairMode, type IChartApi, type IPrimitivePaneView, type ISeriesApi, type ISeriesPrimitive,
  type CandlestickData, type MouseEventParams, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import { anchoredVwap, vwapAnchorBar, type AnchoredVwapValues } from './chart-anchored-vwap';
import { canMoveDrawingGroup, drawingGroupName, maxDrawingGroups, pruneDrawingGroups, readDrawingGroups,
  type ChartDrawingGroup } from './chart-drawing-groups';
import { drawingBarAt, usesMarketCalendar } from './chart-drawing-time';
import {
  drawChartText, drawingIntersectsRectangle, layoutChartText, normalizeChartText, parallelChannel, pointInDrawingPolygon,
  trendFibLevels, trendFibLabelPriority, type ChartTextLayout, type DrawingRectangle as Box, type Polygon,
} from './chart-drawing-shapes';
import { drawingVisibleAt, readDrawingVisibility, sameDrawingVisibility, type DrawingVisibility } from './chart-drawing-visibility';
import { measureChartTimeRange } from './chart-measurement';
import { chartPriceTimeBound } from './chart-prices';
import { isPositionTool, positionLabels, positionMetrics, positionZones, validPositionTarget,
  type PositionPrices, type PositionTool } from './chart-position-drawing';
import type { ChartTextDraft } from './chart-text-prompt';
import type { Dataset } from './data';
import { chartTimeLabel, chartTimeValue, exchangeClock, utcClock } from './exchange-time';
import { getLocale, onLocaleChange, t } from './i18n';
import { drawingMessages } from './locales/chart-tools';
import { chartPalette, onAppearanceChange } from './theme';

type PriceAnchorTool = 'trend' | 'rectangle' | 'fib' | 'range' | 'date-price-range';
type TwoPointTool = PriceAnchorTool | 'date-range';
type ThreePointTool = 'channel' | 'fib-extension' | PositionTool;
type DrawTool = 'horizontal' | 'ray' | 'vertical' | 'text' | 'anchored-vwap' | TwoPointTool | ThreePointTool;
export type ChartDrawingTool = DrawTool;
export type ChartDrawingBatchAction = 'hide' | 'show' | 'lock' | 'unlock' | 'remove' | 'duplicate';
export type { ChartDrawingGroup } from './chart-drawing-groups';
type Tool = 'cursor' | DrawTool;
type MagnetMode = 'weak' | 'strong';
type TimeAnchor = { time: number; calendar?: true };
type Anchor = TimeAnchor & { price: number };
type Point = { x: number; y: number };
type DragPart = 'body' | 'start' | 'end' | 'third';
export interface ChartDrawingObjectPatch {
  name?: string;
  text?: string;
  position?: PositionPrices;
  color?: string;
  hidden?: boolean;
  visibility?: DrawingVisibility | null;
  locked?: boolean;
  lineWidth?: 1 | 2 | 3 | 4 | null;
  lineStyle?: 'solid' | 'dashed' | 'dotted' | null;
  showCaption?: boolean;
}
type DrawingStyle = Omit<ChartDrawingObjectPatch, 'lineWidth' | 'lineStyle' | 'text' | 'position' | 'visibility'> & {
  groupId?: string;
  visibility?: DrawingVisibility;
  lineWidth?: NonNullable<ChartDrawingObjectPatch['lineWidth']>;
  lineStyle?: NonNullable<ChartDrawingObjectPatch['lineStyle']>;
};
type ThreePointAnchors = { start: Anchor; end: Anchor; third: Anchor };
type Drawing = DrawingStyle & (
  | { id: string; kind: 'horizontal'; price: number }
  | { id: string; kind: 'vertical'; start: TimeAnchor }
  | { id: string; kind: 'anchored-vwap'; start: TimeAnchor }
  | { id: string; kind: 'ray'; start: Anchor }
  | { id: string; kind: 'text'; start: Anchor; text: string }
  | { id: string; kind: 'date-range'; start: TimeAnchor; end: TimeAnchor }
  | ({ id: string; kind: ThreePointTool } & ThreePointAnchors)
  | { id: string; kind: PriceAnchorTool; start: Anchor; end: Anchor });

export interface ChartDrawingObject {
  id: string;
  groupId?: string;
  kind: DrawTool;
  label: string;
  name?: string;
  text?: string;
  position?: PositionPrices;
  color?: string;
  lineWidth?: DrawingStyle['lineWidth'];
  lineStyle?: DrawingStyle['lineStyle'];
  showCaption?: boolean;
  hidden: boolean;
  visibility?: DrawingVisibility;
  outsidePeriod?: boolean;
  locked: boolean;
  selected: boolean;
}

export interface ChartDrawingObjectSnapshot {
  items: ChartDrawingObject[];
  groups: ChartDrawingGroup[];
  editable: boolean;
  canUndo: boolean;
  canRedo: boolean;
  symbol?: string;
  interval?: number;
}

type DrawingContents = { items: Drawing[]; groups: ChartDrawingGroup[] };
type ScopeDrawings = DrawingContents & { hidden: boolean; locked: boolean };
type Segment = { from: Point; to: Point; dashed?: boolean; fib?: { level: number; price: number } };
type Geometry = { segments: Segment[]; shade?: Box; anchors?: Point[]; measure?: Point; polygon?: Polygon; text?: ChartTextLayout;
  paths?: Point[][]; position?: NonNullable<ReturnType<typeof positionZones>> };
type VwapDrawing = Extract<Drawing, { kind: 'anchored-vwap' }>;
type PlotArea = { left: number; top: number; width: number; height: number };
type DrawingSelectionGesture = { pointerId: number; area: PlotArea; origin: Point; clickId?: string; box?: Box };
type DrawingDrag = {
  pointerId: number;
  pointer: Point;
  area: PlotArea;
  originals: readonly Drawing[];
  part: DragPart;
  restoreChart: () => void;
  previews?: ReadonlyMap<Drawing, Drawing>;
};

const storageKey = 'local-indicator-workbench.drawings.v2';
const legacyStorageKey = 'local-indicator-workbench.drawings.v1';
const maxDrawings = 100;
const maxUndo = 25;
const maxDrawingName = 80;
const weakSnapDistance = 9;
// Draw every level and give the 61.8% and endpoint labels priority when space is tight.
const retracements = [0.618, 0, 1, 0.5, 0.382, 0.236, 0.786];
const initialScope: ScopeDrawings = { items: [], groups: [], hidden: false, locked: false };
const toolNames = {
  horizontal: '水平线', vertical: '垂直线', ray: '水平射线', trend: '趋势线', rectangle: '矩形', fib: '斐波那契回撤',
  text: '文字标注', 'anchored-vwap': '锚定 VWAP', channel: '平行通道', 'fib-extension': '趋势斐波那契扩展',
  'long-position': '多头仓位', 'short-position': '空头仓位',
  range: '价格区间', 'date-range': '日期区间', 'date-price-range': '日期和价格区间',
} as const satisfies Record<DrawTool, keyof typeof drawingMessages>;
export const chartDrawingChoices = Object.entries(toolNames).map(([mode, title]) => ({
  mode: mode as ChartDrawingTool, title, englishTitle: drawingMessages[title],
}));
const twoPointTools = new Set<TwoPointTool>(['trend', 'rectangle', 'fib', 'range', 'date-range', 'date-price-range']);
const rangesWithDates = new Set<DrawTool>(['date-range', 'date-price-range']);
const scopeListeners = new Set<(scope: string, source: symbol) => void>();
let drawingScopes: Map<string, ScopeDrawings> | undefined;
let drawingSequence = 0;

function isTwoPoint(tool: unknown): tool is TwoPointTool {
  return twoPointTools.has(tool as TwoPointTool);
}

function isThreePoint(tool: unknown): tool is ThreePointTool {
  return tool === 'channel' || tool === 'fib-extension' || isPositionTool(tool);
}

function validFirstLeg(tool: ThreePointTool, start: Anchor, end: Anchor) {
  if (isPositionTool(tool)) return end.time > start.time && validPositionTarget(tool, start.price, end.price);
  return start.time !== end.time && (tool === 'channel' || start.price !== end.price);
}

function positionPrices({ start, end, third }: ThreePointAnchors): PositionPrices {
  return { entry: start.price, target: end.price, stop: third.price };
}

function drawingId() {
  return globalThis.crypto?.randomUUID?.() ?? `line-${Date.now()}-${++drawingSequence}`;
}

function validTimeAnchor(value: unknown): value is TimeAnchor {
  return !!value && typeof value === 'object' && 'time' in value && typeof value.time === 'number'
    && Number.isFinite(value.time);
}

function validAnchor(value: unknown): value is Anchor {
  return validTimeAnchor(value) && 'price' in value && typeof value.price === 'number' && Number.isFinite(value.price);
}

function validDrawing(value: unknown): value is Drawing {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string' || !('kind' in value)) return false;
  if (value.kind === 'horizontal') return 'price' in value && typeof value.price === 'number' && Number.isFinite(value.price);
  if (!('start' in value)) return false;
  if (value.kind === 'vertical' || value.kind === 'anchored-vwap') return validTimeAnchor(value.start);
  if (value.kind === 'date-range') return validTimeAnchor(value.start) && 'end' in value && validTimeAnchor(value.end)
    && value.start.time !== value.end.time;
  if (!validAnchor(value.start)) return false;
  if (value.kind === 'text') return 'text' in value && Boolean(normalizeChartText(value.text));
  if (isThreePoint(value.kind)) {
    if (!('end' in value) || !validAnchor(value.end) || !validFirstLeg(value.kind, value.start, value.end)
      || !('third' in value) || !validAnchor(value.third)) return false;
    return !isPositionTool(value.kind) || (value.third.time === value.end.time
      && Boolean(positionMetrics(value.kind, { entry: value.start.price, target: value.end.price, stop: value.third.price })));
  }
  return value.kind === 'ray' || (isTwoPoint(value.kind) && 'end' in value && validAnchor(value.end));
}

function drawingName(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, maxDrawingName) || undefined : undefined;
}

function drawingColor(value: unknown) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;
}

function drawingWidth(value: unknown) {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : undefined;
}

function drawingLineStyle(value: unknown) {
  return value === 'solid' || value === 'dashed' || value === 'dotted' ? value : undefined;
}

function readDrawings(items: unknown[], groups: readonly ChartDrawingGroup[] = []) {
  const groupIds = new Set(groups.map(({ id }) => id));
  return items.filter(validDrawing).slice(-maxDrawings).map((drawing): Drawing => ({
    ...drawing,
    ...(drawing.kind === 'text' ? { text: normalizeChartText(drawing.text) ?? drawing.text } : {}),
    name: drawingName(drawing.name),
    groupId: typeof drawing.groupId === 'string' && groupIds.has(drawing.groupId) ? drawing.groupId : undefined,
    color: drawingColor(drawing.color),
    lineWidth: drawingWidth(drawing.lineWidth),
    lineStyle: drawingLineStyle(drawing.lineStyle),
    showCaption: drawing.showCaption === true ? true : undefined,
    hidden: drawing.hidden === true ? true : undefined,
    visibility: readDrawingVisibility(drawing.visibility),
    locked: drawing.locked === true ? true : undefined,
  }));
}

function loadDrawings() {
  const drawings = new Map<string, ScopeDrawings>();
  function read(key: string): unknown {
    try { return JSON.parse(workspaceStorage.getItem(key) ?? 'null'); } catch { return null; }
  }
  function entries(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) as [string, unknown][] : [];
  }
  const current = read(storageKey);
  if (current && typeof current === 'object' && 'version' in current && current.version === 2
    && 'scopes' in current && current.scopes && typeof current.scopes === 'object' && !Array.isArray(current.scopes)) {
    for (const [key, value] of entries(current.scopes)) {
      if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) continue;
      const groups = readDrawingGroups('groups' in value ? value.groups : undefined);
      const items = readDrawings(value.items, groups);
      drawings.set(key, {
        items,
        groups: pruneDrawingGroups(groups, items),
        hidden: 'hidden' in value && value.hidden === true,
        locked: 'locked' in value && value.locked === true,
      });
    }
    return drawings;
  }
  for (const [key, value] of entries(read(legacyStorageKey))) {
    if (Array.isArray(value)) drawings.set(key, { ...initialScope, items: readDrawings(value) });
  }
  return drawings;
}

function saveDrawings(drawings: Map<string, ScopeDrawings>) {
  try {
    workspaceStorage.setItem(storageKey, JSON.stringify({ version: 2, scopes: Object.fromEntries(drawings) }));
  } catch { /* Drawings can remain available for the current session. */ }
}

function writeScope(scope: string, entry: ScopeDrawings, source: symbol) {
  const scopes = (drawingScopes ??= loadDrawings());
  scopes.set(scope, entry);
  saveDrawings(scopes);
  for (const listener of scopeListeners) listener(scope, source);
}

const numberFormat = () => new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 10 });
const signedFormat = () => new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 8, signDisplay: 'exceptZero' });
const percentFormat = () => new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2 });
const signedPercentFormat = () => new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });

function segmentDistance(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distanceSquared = dx * dx + dy * dy;
  const progress = distanceSquared ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / distanceSquared)) : 0;
  return Math.hypot(point.x - start.x - dx * progress, point.y - start.y - dy * progress);
}

function segmentVisible({ from, to }: Segment, width: number, height: number) {
  const left = Math.min(from.x, to.x);
  const right = Math.max(from.x, to.x);
  if (right < 0 || left >= width) return false;
  if (from.x === to.x) return Math.min(from.y, to.y) < height && Math.max(from.y, to.y) >= 0;
  const yAt = (x: number) => from.y + (to.y - from.y) * ((x - from.x) / (to.x - from.x));
  const start = yAt(Math.max(0, left));
  const end = yAt(Math.min(width, right));
  return Math.min(start, end) < height && Math.max(start, end) >= 0;
}

function geometryVisible(shape: Geometry, width: number, height: number) {
  const box = shape.shade ?? shape.text;
  return Boolean(box && box.left < width && box.right >= 0 && box.top < height && box.bottom >= 0)
    || Boolean(shape.polygon && pointInDrawingPolygon({ x: width / 2, y: height / 2 }, shape.polygon))
    || shape.segments.some((segment) => segmentVisible(segment, width, height));
}

function durationLabel(seconds: number) {
  const parts: string[] = [];
  for (const [unit, format] of [[86400, '{count} 天'], [3600, '{count} 小时'],
    [60, '{count} 分钟'], [1, '{count} 秒']] as const) {
    const count = Math.floor(seconds / unit);
    if (count) parts.push(t(format, { count }));
    seconds %= unit;
  }
  return parts.length ? parts.join(' ') : t('{count} 秒', { count: 0 });
}

export function createChartTools(
  host: HTMLElement,
  chart: IChartApi,
  price: ISeriesApi<'Candlestick'>,
  onDrawMode: () => void,
  { localId, requestText }: { localId?: string; requestText?: (draft: ChartTextDraft, opener?: HTMLElement) => boolean } = {},
) {
  const document = host.ownerDocument;
  const listeners = new AbortController();
  const { signal } = listeners;
  const controllerId = Symbol();
  const byDataset = (drawingScopes ??= loadDrawings());
  let shared = !localId;
  let destroyed = false;
  host.classList.add('chart-tools');
  const controls = document.createElement('div');
  controls.className = 'chart-tools-controls';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', '图表画线工具');
  const status = document.createElement('p');
  status.className = 'chart-tools-status';
  status.setAttribute('role', 'status');
  status.hidden = true;
  host.append(controls, status);

  const buttonText: { button: HTMLButtonElement; label: string; caption?: HTMLElement }[] = [];
  const menu = document.createElement('div');
  menu.className = 'chart-drawing-menu';
  menu.setAttribute('role', 'group');
  menu.id = host.id ? `${host.id}-drawing-menu` : `chart-drawing-menu-${drawingId()}`;
  menu.hidden = true;
  let dataset: Dataset | undefined;
  let scope: string | undefined;
  let archived = false;
  let mode: Tool = 'cursor';
  let magnetic = false;
  let magnetMode: MagnetMode = 'strong';
  let keepDrawing = false;
  let snapGuide: Anchor | undefined;
  let selected = new Set<string>();
  let selectionGesture: DrawingSelectionGesture | undefined;
  let anchor: TimeAnchor | undefined;
  let secondAnchor: Anchor | undefined;
  let placementVersion = 0;
  let preview: Drawing | undefined;
  let drag: DrawingDrag | undefined;
  let placementNote = '';
  let requestUpdate: (() => void) | undefined;
  let undo: DrawingContents[] = [];
  let redo: DrawingContents[] = [];
  let color = chartPalette().line;
  let strokeHighlight = chartPalette().foreground;
  let background = chartPalette().background;
  let rewardColor = chartPalette().rising;
  let riskColor = chartPalette().falling;
  let priceFormat = numberFormat();
  let priceChange = signedFormat();
  let percent = percentFormat();
  let percentChange = signedPercentFormat();
  const scale = chart.timeScale();
  const objectListeners = new Set<() => void>();
  let lastObjectState: {
    items: Drawing[]; groups: ChartDrawingGroup[]; editable: boolean; canUndo: boolean; canRedo: boolean; symbol?: string; interval?: number;
    selected: ReadonlySet<string>; locale: string; measuredData?: Dataset;
  } | undefined;
  let measurements = new WeakMap<object, { result: ReturnType<typeof measureChartTimeRange> }>();
  let vwapCurves = new WeakMap<VwapDrawing, AnchoredVwapValues | null>();
  let hasVwapVolume = false;

  function control(icon: string, label: string, activate: () => void, text = '', group = controls) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button chart-tool';
    const glyph = document.createElement('span');
    glyph.className = `chart-tool-glyph chart-tool-${icon}`;
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = text;
    button.append(glyph);
    const caption = group === menu ? document.createElement('span') : undefined;
    if (caption) {
      caption.className = 'chart-tool-name';
      button.append(caption);
    }
    buttonText.push({ button, label, caption });
    button.addEventListener('click', activate, { signal });
    group.append(button);
    return button;
  }

  const cursor = control('cursor', '十字光标', () => changeMode('cursor'));
  const magnet = control('magnet', '吸附开高低收价格', () => setMagnet(!magnetic), '⌁');
  const horizontal = control('horizontal', '画水平线', () => activate('horizontal'));
  const trend = control('trend', '画趋势线', () => activate('trend'));
  const more = control('more', '更多绘图工具', () => setMenu(menu.hidden), '⋯');
  if (menu.id) more.setAttribute('aria-controls', menu.id);
  const ray = control('ray', '画水平射线', () => activate('ray'), '', menu);
  const vwap = control('anchored-vwap', '绘制锚定 VWAP', () => activate('anchored-vwap'), '', menu);
  const rectangle = control('rectangle', '画矩形', () => activate('rectangle'), '', menu);
  const fib = control('fib', '画斐波那契回撤', () => activate('fib'), '', menu);
  const range = control('range', '测量价格区间', () => activate('range'), '', menu);
  const vertical = control('vertical', '画垂直线', () => activate('vertical'), '', menu);
  const dateRange = control('date-range', '测量日期区间', () => activate('date-range'), '', menu);
  const datePriceRange = control('date-price-range', '测量日期和价格区间', () => activate('date-price-range'), '', menu);
  const text = control('text', '添加文字标注', () => activate('text'), 'T', menu);
  const channel = control('channel', '画平行通道', () => activate('channel'), '', menu);
  const fibExtension = control('fib-extension', '画趋势斐波那契扩展', () => activate('fib-extension'), '', menu);
  const longPosition = control('long-position', '画多头仓位', () => activate('long-position'), '↑', menu);
  const shortPosition = control('short-position', '画空头仓位', () => activate('short-position'), '↓', menu);
  const weakMagnet = control('magnet', '弱吸附', () => setMagnet(true, 'weak'), '⌁', menu);
  const strongMagnet = control('magnet', '强吸附', () => setMagnet(true, 'strong'), '⌁', menu);
  const keep = control('keep', '连续绘制', () => {
    keepDrawing = !keepDrawing;
    refreshControls();
  }, '↻', menu);
  menu.prepend(weakMagnet, strongMagnet, keep);
  controls.append(menu);
  const hide = control('hide', '隐藏画线', () => updateSetting('hidden'));
  const lock = control('lock', '锁定画线', () => updateSetting('locked'));
  const undoButton = control('undo', '撤销画线操作', undoDrawing, '↶');
  const redoButton = control('redo', '重做画线操作', redoDrawing, '↷');
  const removeButton = control('remove', '删除选中画线', () => applyObjectBatch('remove'), '×');
  const tools: Record<DrawTool, HTMLButtonElement> = {
    horizontal, trend, ray, rectangle, fib, range, vertical, 'date-range': dateRange, 'date-price-range': datePriceRange,
    text, 'anchored-vwap': vwap, channel, 'fib-extension': fibExtension, 'long-position': longPosition, 'short-position': shortPosition,
  };

  function state() {
    return (scope && byDataset.get(scope)) || initialScope;
  }

  function drawings() {
    return state().items;
  }

  function drawingContents(): DrawingContents {
    const { items, groups } = state();
    return { items, groups };
  }

  function replaceSelection(ids: Iterable<string>) {
    const next = new Set(ids);
    if (next.size !== selected.size || [...next].some((id) => !selected.has(id))) selected = next;
  }

  function pruneSelection(include: (drawing: Drawing) => boolean) {
    if (!selected.size) return;
    replaceSelection(drawings().filter((drawing) => selected.has(drawing.id) && include(drawing)).map(({ id }) => id));
  }

  function drawingShown(drawing: Drawing) {
    return !drawing.hidden && drawingVisibleAt(drawing.visibility, dataset?.interval);
  }

  function hasChart() {
    return !destroyed && !archived && Boolean(dataset?.candles.length);
  }

  function canDraw() {
    const { hidden, locked } = state();
    return hasChart() && !hidden && !locked;
  }

  function canChooseDrawing(tool: ChartDrawingTool) {
    return Object.hasOwn(toolNames, tool) && (tool !== 'text' || Boolean(requestText))
      && (tool !== 'anchored-vwap' || hasVwapVolume)
      && !drag && canDraw() && drawings().length < maxDrawings;
  }

  function chooseDrawing(tool: ChartDrawingTool) {
    if (!canChooseDrawing(tool)) return false;
    if (mode !== tool) changeMode(tool);
    return true;
  }

  function setMenu(open: boolean) {
    menu.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
  }

  function activate(tool: DrawTool) {
    if (!canChooseDrawing(tool)) return;
    if (!menu.hidden) {
      setMenu(false);
      more.focus({ preventScroll: true });
    }
    changeMode(mode === tool ? 'cursor' : tool);
  }

  function updateCrosshair() {
    const crosshairMode = mode === 'cursor' && magnetic && magnetMode === 'strong' ? CrosshairMode.MagnetOHLC : CrosshairMode.Normal;
    chart.applyOptions({ crosshair: { mode: crosshairMode } });
  }

  function setMagnet(enabled: boolean, strength = magnetMode) {
    magnetic = enabled;
    magnetMode = strength;
    snapGuide = preview = undefined;
    updateCrosshair();
    refreshControls();
  }

  function rangeLabel(start: number, end: number) {
    const delta = end - start;
    const change = priceChange.format(delta);
    return start === 0 ? change : `${change} (${percentChange.format(delta / Math.abs(start))})`;
  }

  function timeRangeLabel(drawing: { start: TimeAnchor; end: TimeAnchor }) {
    if (!dataset) return '';
    let cached = measurements.get(drawing);
    if (!cached) {
      const start = drawingBarAt(dataset, drawing.start.time, drawing.start.calendar);
      const end = drawingBarAt(dataset, drawing.end.time, drawing.end.calendar);
      const result = start && end ? measureChartTimeRange(dataset, start.time, end.time) : undefined;
      cached = { result };
      measurements.set(drawing, cached);
    }
    const measured = cached.result;
    if (!measured) return t('当前图表缺少测量端点');
    const parts = [durationLabel(measured.elapsedSeconds),
      t('{count} 个 K 线间隔', { count: measured.bars.toLocaleString(getLocale()) })];
    if (measured.volume !== undefined) {
      parts.push(t('成交量 {value}', { value: priceFormat.format(measured.volume) }));
    }
    return parts.join(' · ');
  }

  function timeAnchorLabel(point: TimeAnchor) {
    if (!dataset) return '';
    if (point.calendar || dataset.interval >= 86400) return chartTimeValue(point.time, utcClock).slice(0, 10);
    return chartTimeLabel(point.time, exchangeClock(dataset), dataset.interval < 60);
  }

  function vwapCurve(drawing: VwapDrawing) {
    if (!dataset) return;
    if (!vwapCurves.has(drawing)) vwapCurves.set(drawing, anchoredVwap(dataset, drawing.start) ?? null);
    return vwapCurves.get(drawing) ?? undefined;
  }

  function measurementLines(drawing: Drawing) {
    switch (drawing.kind) {
      case 'range': return [rangeLabel(drawing.start.price, drawing.end.price)];
      case 'date-range': return [timeRangeLabel(drawing)];
      case 'date-price-range': return [rangeLabel(drawing.start.price, drawing.end.price), timeRangeLabel(drawing)];
      default: return [];
    }
  }

  function drawingLabel(drawing?: Drawing, detailed = true) {
    if (!drawing) return '';
    const name = t(toolNames[drawing.kind]);
    switch (drawing.kind) {
      case 'horizontal': return `${name} ${priceFormat.format(drawing.price)}`;
      case 'vertical': return `${name} ${timeAnchorLabel(drawing.start)}`;
      case 'anchored-vwap': {
        const values = vwapCurve(drawing)?.values;
        let latest: number | undefined;
        if (values) {
          for (let index = values.length - 1; index >= 0; index--) {
            if (!Number.isFinite(values[index])) continue;
            latest = values[index];
            break;
          }
        }
        const detail = latest === undefined
          ? t(dataset && vwapAnchorBar(dataset, drawing.start) ? 'VWAP 起点之后没有可用成交量' : '当前图表缺少 VWAP 起点')
          : priceFormat.format(latest);
        return [name, timeAnchorLabel(drawing.start), detail].filter(Boolean).join(' · ');
      }
      case 'ray': return `${name} ${priceFormat.format(drawing.start.price)}`;
      case 'text': return `${name} · ${drawing.text.split('\n').find((line) => line.trim()) ?? ''}`;
      case 'long-position':
      case 'short-position': {
        const labels = positionLabels(drawing.kind, positionPrices(drawing), getLocale());
        return [name, ...(detailed ? labels : [labels[1]])].join(' · ');
      }
      case 'range':
      case 'date-range':
      case 'date-price-range': return `${name} ${measurementLines(drawing).join(' · ')}`;
      default: return `${name} ${priceFormat.format(drawing.start.price)} → ${priceFormat.format(drawing.end.price)}`;
    }
  }

  function drawingObject(drawing: Drawing): ChartDrawingObject {
    const { id, groupId, kind, name, color, hidden, visibility, locked, lineWidth, lineStyle, showCaption } = drawing;
    return { id, groupId, kind, name, color, lineWidth, lineStyle, showCaption, visibility,
      outsidePeriod: drawingVisibleAt(visibility, dataset?.interval) ? undefined : true,
      ...(drawing.kind === 'text' ? { text: drawing.text } : {}),
      ...('third' in drawing && isPositionTool(kind) ? { position: positionPrices(drawing) } : {}),
      hidden: hidden === true, locked: locked === true,
      selected: selected.has(id), label: drawingLabel(drawing) };
  }

  function readObjects(): ChartDrawingObjectSnapshot {
    const editable = canDraw();
    return {
      items: drawings().map(drawingObject),
      groups: state().groups.map((group) => ({ ...group })),
      editable,
      canUndo: editable && undo.length > 0,
      canRedo: editable && redo.length > 0,
      symbol: dataset?.name,
      interval: dataset?.interval,
    };
  }

  function publishObjects(editable: boolean) {
    const { items, groups } = drawingContents();
    const symbol = dataset?.name;
    const interval = dataset?.interval;
    const locale = getLocale();
    const canUndo = editable && undo.length > 0;
    const canRedo = editable && redo.length > 0;
    const measuredData = items.some(drawing => rangesWithDates.has(drawing.kind)
      || drawing.kind === 'vertical' || drawing.kind === 'anchored-vwap') ? dataset : undefined;
    if (lastObjectState?.items === items && lastObjectState.groups === groups && lastObjectState.editable === editable
      && lastObjectState.symbol === symbol && lastObjectState.locale === locale && lastObjectState.selected === selected
      && lastObjectState.interval === interval && lastObjectState.canUndo === canUndo && lastObjectState.canRedo === canRedo
      && lastObjectState.measuredData === measuredData) return;
    lastObjectState = { items, groups, editable, symbol, interval, locale, selected, canUndo, canRedo, measuredData };
    for (const listener of objectListeners) listener();
  }

  function setButtonLabel(button: HTMLButtonElement, label: string) {
    const localized = t(label);
    button.title = localized;
    button.setAttribute('aria-label', localized);
    return localized;
  }

  function localizeControls() {
    controls.setAttribute('aria-label', t('图表画线工具'));
    menu.setAttribute('aria-label', t('更多绘图工具'));
    for (const { button, label, caption } of buttonText) {
      const translated = setButtonLabel(button, label);
      if (caption) caption.textContent = translated;
    }
  }

  function refreshControls() {
    const { hidden, locked } = state();
    const enabled = canDraw();
    for (const [tool, button] of Object.entries(tools)) {
      button.disabled = !enabled || (tool === 'text' && !requestText) || (tool === 'anchored-vwap' && !hasVwapVolume);
      button.setAttribute('aria-pressed', String(mode === tool));
    }
    vwap.title = t(enabled && !hasVwapVolume ? '当前图表没有可用成交量' : '绘制锚定 VWAP');
    more.disabled = !enabled;
    more.dataset.active = String(mode !== 'cursor' && mode !== 'horizontal' && mode !== 'trend');
    if (!enabled) setMenu(false);
    undoButton.disabled = !enabled || undo.length === 0;
    redoButton.disabled = !enabled || redo.length === 0;
    const drawing = selected.size === 1 ? drawings().find(({ id }) => selected.has(id)) : undefined;
    removeButton.disabled = !canApplyObjectBatch('remove');
    hide.disabled = lock.disabled = !hasChart();
    cursor.setAttribute('aria-pressed', String(mode === 'cursor'));
    magnet.setAttribute('aria-pressed', String(magnetic));
    weakMagnet.setAttribute('aria-pressed', String(magnetic && magnetMode === 'weak'));
    strongMagnet.setAttribute('aria-pressed', String(magnetic && magnetMode === 'strong'));
    keep.setAttribute('aria-pressed', String(keepDrawing));
    hide.setAttribute('aria-pressed', String(hidden));
    lock.setAttribute('aria-pressed', String(locked));
    setButtonLabel(hide, hidden ? '显示画线' : '隐藏画线');
    setButtonLabel(lock, locked ? '解锁画线' : '锁定画线');
    const editingHint = drawing && drawingShown(drawing) && !drawing.locked && enabled
      ? t(drawing.kind === 'horizontal' ? '拖动画线调整价格'
        : drawing.kind === 'vertical' ? '拖动画线调整时间' : drawing.kind === 'anchored-vwap'
          ? '拖动曲线调整 VWAP 起点' : '拖动画线或端点调整位置') : '';
    const label = placementNote ? t(placementNote) : mode === 'cursor' ? [drawing?.name, drawingLabel(drawing, false), editingHint].filter(Boolean).join(' · ')
      : mode === 'horizontal' ? t('在主图点击价格')
        : mode === 'vertical' ? t('点击 K 线画垂直线')
          : mode === 'anchored-vwap' ? t('点击 K 线选择 VWAP 起点')
          : mode === 'ray' ? t('点击水平射线起点')
            : mode === 'text' ? t('点击图表放置文字')
              : isPositionTool(mode) ? `${t(toolNames[mode])} · ${t(secondAnchor ? '点击止损价'
                : anchor ? '点击入场右侧的目标价' : '点击入场价')}`
                : secondAnchor && mode === 'channel' ? t('点击第三点确定通道宽度')
                : secondAnchor && mode === 'fib-extension' ? t('点击第三点确定回撤终点')
                  : t(anchor ? '点击{tool}终点' : '点击{tool}起点', { tool: t(toolNames[mode]) });
    if (status.textContent !== label) status.textContent = label;
    status.hidden = !label;
    requestUpdate?.();
    publishObjects(enabled);
  }

  function changeMode(next: Tool) {
    if (destroyed) return;
    finishDrag();
    setMenu(false);
    mode = next;
    finishDrawingSelection();
    replaceSelection([]);
    anchor = preview = snapGuide = undefined;
    secondAnchor = undefined;
    placementVersion += 1;
    placementNote = '';
    updateCrosshair();
    if (next !== 'cursor') onDrawMode();
    refreshControls();
  }

  function write(next: DrawingContents) {
    finishDrag();
    if (!scope) return;
    const items = next.items.slice(-maxDrawings);
    const groups = pruneDrawingGroups(next.groups, items);
    writeScope(scope, { ...state(), items, groups }, controllerId);
    pruneSelection(() => true);
    refreshControls();
  }

  function commit(items: Drawing[], groups = state().groups) {
    undo = [...undo.slice(-maxUndo + 1), drawingContents()];
    redo = [];
    write({ items, groups });
  }

  function commitDrawing(drawing: Drawing, select = false, tool = mode) {
    const next = keepDrawing && drawings().length + 1 < maxDrawings ? tool : 'cursor';
    changeMode(next);
    if (select && next === 'cursor') replaceSelection([drawing.id]);
    commit([...drawings(), drawing]);
  }

  function locateObject(drawing: Drawing) {
    if (!drawingShown(drawing) || state().hidden || drawing.kind === 'horizontal') return;
    const data = dataset;
    const range = scale.getVisibleLogicalRange();
    if (!data?.candles.length || !range) return;
    const anchors = 'third' in drawing ? [drawing.start, drawing.end, drawing.third]
      : 'end' in drawing ? [drawing.start, drawing.end] : [drawing.start];
    const indices = anchors.flatMap(({ time, calendar }) => {
      const bar = drawing.kind === 'anchored-vwap' ? vwapAnchorBar(data, drawing.start) : drawingBarAt(data, time, calendar);
      const index = bar && scale.timeToIndex(bar.time);
      return index == null ? [] : [index];
    });
    if (!indices.length) return;
    const first = Math.min(...indices);
    const last = Math.max(...indices);
    if (first >= range.from && last <= range.to) return;
    const center = (first + last) / 2;
    const padding = Math.max(range.to - range.from, last - first + 12) / 2;
    scale.setVisibleLogicalRange({ from: center - padding, to: center + padding });
  }

  function selectObject(id: string, { locate = true }: { locate?: boolean } = {}) {
    if (!hasChart()) return;
    const drawing = drawings().find((item) => item.id === id);
    if (!drawing) return;
    selectObjects([id]);
    if (locate) locateObject(drawing);
  }

  function selectObjects(ids: readonly string[]) {
    if (!hasChart()) return;
    finishDrag();
    if (mode !== 'cursor') changeMode('cursor');
    const requested = new Set(ids);
    replaceSelection(drawings().filter(({ id }) => requested.has(id)).map(({ id }) => id));
    refreshControls();
  }

  function updateObject(id: string, patch: ChartDrawingObjectPatch) {
    if (!canDraw()) return;
    const current = drawings().find((item) => item.id === id);
    if (!current || (current.locked && patch.locked !== false)) return;
    const next = { ...current };
    let pricesChanged = false;
    if (!current.locked) {
      if (patch.name !== undefined) next.name = drawingName(patch.name);
      if (next.kind === 'text' && patch.text !== undefined) {
        const text = normalizeChartText(patch.text);
        if (!text) return;
        next.text = text;
      }
      if ('third' in next && isPositionTool(next.kind) && patch.position) {
        const { entry, target, stop } = patch.position;
        if (!positionMetrics(next.kind, patch.position)) return;
        pricesChanged = entry !== next.start.price || target !== next.end.price || stop !== next.third.price;
        if (pricesChanged) {
          next.start = { ...next.start, price: entry };
          next.end = { ...next.end, price: target };
          next.third = { ...next.third, price: stop };
        }
      }
      const color = drawingColor(patch.color);
      if (patch.color === '' || color) next.color = color;
      if (typeof patch.hidden === 'boolean') next.hidden = patch.hidden || undefined;
      if (patch.visibility === null) next.visibility = undefined;
      else if (patch.visibility !== undefined) {
        const rule = readDrawingVisibility(patch.visibility);
        if (!rule) return;
        next.visibility = rule;
      }
      const width = drawingWidth(patch.lineWidth);
      if (patch.lineWidth === null || width !== undefined) next.lineWidth = width;
      const style = drawingLineStyle(patch.lineStyle);
      if (patch.lineStyle === null || style !== undefined) next.lineStyle = style;
      if (typeof patch.showCaption === 'boolean') next.showCaption = patch.showCaption || undefined;
    }
    if (typeof patch.locked === 'boolean') next.locked = patch.locked || undefined;
    if (!pricesChanged && next.name === current.name && next.color === current.color && next.hidden === current.hidden && next.locked === current.locked
      && next.lineWidth === current.lineWidth && next.lineStyle === current.lineStyle && next.showCaption === current.showCaption
      && sameDrawingVisibility(next.visibility, current.visibility)
      && (next.kind !== 'text' || current.kind !== 'text' || next.text === current.text)) return;
    if (selected.has(id) && !drawingVisibleAt(next.visibility, dataset?.interval)) {
      replaceSelection([...selected].filter((item) => item !== id));
    }
    commit(drawings().map((drawing) => drawing.id === id ? next : drawing));
  }

  function removeObject(id: string) {
    applyObjectBatch('remove', [id]);
  }

  function reassignDrawings(ids: readonly string[], groupId?: string) {
    const selectedIds = new Set(ids);
    return drawings().map((item) => selectedIds.has(item.id) && item.groupId !== groupId ? { ...item, groupId } : item);
  }

  function createObjectGroup(name: string, ids: readonly string[], parentId?: string) {
    if (!canDraw()) return;
    const { groups } = state();
    const title = drawingGroupName(name);
    if (!title || groups.length >= maxDrawingGroups) return;
    const id = `group-${drawingId()}`;
    if (!canMoveDrawingGroup(groups, id, parentId)) return;
    const items = reassignDrawings(ids, id);
    if (!items.some((item) => item.groupId === id)) return;
    commit(items, [...groups, { id, name: title, parentId }]);
    return id;
  }

  function renameObjectGroup(id: string, name: string) {
    if (!canDraw()) return false;
    const { items, groups } = state();
    const title = drawingGroupName(name);
    if (!title || !groups.some((group) => group.id === id && group.name !== title)) return false;
    commit(items, groups.map((group) => group.id === id ? { ...group, name: title } : group));
    return true;
  }

  function moveObjectGroup(id: string, parentId?: string) {
    if (!canDraw()) return false;
    const { items, groups } = state();
    if (!groups.some((group) => group.id === id && group.parentId !== parentId)
      || !canMoveDrawingGroup(groups, id, parentId)) return false;
    commit(items, groups.map((group) => group.id === id ? { ...group, parentId } : group));
    return true;
  }

  function assignObjectGroup(ids: readonly string[], groupId?: string) {
    if (!canDraw() || (groupId !== undefined && !state().groups.some((group) => group.id === groupId))) return false;
    const items = reassignDrawings(ids, groupId);
    if (items.every((item, index) => item === drawings()[index])) return false;
    commit(items);
    return true;
  }

  function ungroupObjectGroup(id: string) {
    if (!canDraw()) return false;
    const { items, groups } = state();
    const dissolved = groups.find((group) => group.id === id);
    if (!dissolved) return false;
    const { parentId } = dissolved;
    const promoted = items.map((item) => item.groupId === id ? { ...item, groupId: parentId } : item);
    const kept = groups.filter((group) => group !== dissolved).map((group) => group.parentId === id ? { ...group, parentId } : group);
    commit(promoted, kept);
    return true;
  }

  function addHorizontal(value: number) {
    if (!canDraw() || !Number.isFinite(value) || (mode !== 'cursor' && mode !== 'horizontal')) return;
    commitDrawing({ id: drawingId(), kind: 'horizontal', price: value });
  }

  function canAddVertical(time?: number) {
    return canDraw() && (mode === 'cursor' || mode === 'vertical') && (time === undefined || Boolean(timeAnchorAt(time)));
  }

  function addVerticalAt(time: number) {
    if (!canAddVertical(time)) return false;
    const start = timeAnchorAt(time);
    if (!start) return false;
    commitDrawing({ id: drawingId(), kind: 'vertical', start });
    return true;
  }

  function recover(from: DrawingContents[], to: DrawingContents[]) {
    if (!canDraw()) return false;
    const previous = from.pop();
    if (!previous) return false;
    to.push(drawingContents());
    write(previous);
    return true;
  }

  function undoDrawing() { return recover(undo, redo); }
  function redoDrawing() { return recover(redo, undo); }

  function updateSetting(setting: 'hidden' | 'locked') {
    if (!scope || !hasChart()) return;
    writeScope(scope, { ...state(), [setting]: !state()[setting] }, controllerId);
    changeMode('cursor');
  }

  function syncScope(changedScope: string, source: symbol) {
    if (source === controllerId || changedScope !== scope) return;
    finishDrag();
    finishDrawingSelection();
    // This controller's earlier snapshots would undo another chart's edits.
    undo = redo = [];
    pruneSelection((drawing) => drawingVisibleAt(drawing.visibility, dataset?.interval));
    if (mode !== 'cursor' && !canDraw()) changeMode('cursor');
    else refreshControls();
  }

  function setDataset(next?: Dataset, options?: { archived?: boolean }) {
    if (destroyed) return;
    const canonical = next && (next.demo ? 'demo' : `dataset:${next.name}`);
    const nextScope = canonical && (shared ? canonical : `chart:${localId}:${canonical}`);
    const wasArchived = archived;
    archived = options?.archived ?? false;
    const changed = nextScope !== scope || archived !== wasArchived;
    const periodChanged = next?.interval !== dataset?.interval || next?.marketTradeSessions !== dataset?.marketTradeSessions;
    const previous = dataset?.candles;
    const candles = next?.candles;
    if (changed || periodChanged || candles?.[0]?.time !== previous?.[0]?.time
      || candles?.at(-1)?.time !== previous?.at(-1)?.time) {
      finishDrag();
      finishDrawingSelection();
    }
    scope = nextScope;
    if (dataset !== next) {
      measurements = new WeakMap();
      vwapCurves = new WeakMap();
      hasVwapVolume = Boolean(next?.hasVolume && next.candles.some(({ volume }) => Number.isFinite(volume) && volume > 0));
    }
    dataset = next;
    if (changed) undo = redo = [];
    if (changed || periodChanged || !hasChart() || (mode === 'anchored-vwap' && !hasVwapVolume)) changeMode('cursor');
    else refreshControls();
  }

  function xAt(time: number, calendar?: true): number | null {
    const bar = dataset && drawingBarAt(dataset, time, calendar);
    return bar ? scale.timeToCoordinate(bar.time) : null;
  }

  function project(point: Anchor): Point | undefined {
    const x = xAt(point.time, point.calendar);
    const y = price.priceToCoordinate(point.price);
    if (x !== null && y !== null) return { x, y };
  }

  function vwapGeometry(drawing: VwapDrawing): Geometry | undefined {
    const candles = dataset?.candles;
    const curve = vwapCurve(drawing);
    const visible = scale.getVisibleRange();
    if (!candles || !curve || typeof visible?.from !== 'number' || typeof visible.to !== 'number') return;

    // Include the adjacent candles so paths still reach the edge of a panned viewport.
    const from = Math.max(curve.first, chartPriceTimeBound(candles, visible.from) - 1);
    const to = Math.min(curve.first + curve.values.length, chartPriceTimeBound(candles, visible.to, true) + 1);
    const segments: Segment[] = [];
    const paths: Point[][] = [];
    let path: Point[] | undefined;
    for (let index = from; index < to; index++) {
      const value = curve.values[index - curve.first];
      const x = scale.timeToCoordinate(candles[index].time);
      const y = Number.isFinite(value) ? price.priceToCoordinate(value) : null;
      if (x === null || y === null) {
        path = undefined;
        continue;
      }
      const point = { x, y };
      if (!path) paths.push(path = []);
      const previous = path.at(-1);
      if (previous) segments.push({ from: previous, to: point });
      path.push(point);
    }
    if (!paths.length) return;
    for (const [point, second] of paths) if (!second) segments.push({ from: point, to: point });
    const anchorBar = dataset && vwapAnchorBar(dataset, drawing.start);
    const anchorX = anchorBar ? scale.timeToCoordinate(anchorBar.time) : null;
    const anchorY = price.priceToCoordinate(curve.values[0]);
    const anchors = anchorX !== null && anchorY !== null ? [{ x: anchorX, y: anchorY }] : undefined;
    return { paths, segments, anchors };
  }

  function geometry(drawing: Drawing, width: number, height: number): Geometry | undefined {
    if (drawing.kind === 'anchored-vwap') return vwapGeometry(drawing);
    if (drawing.kind === 'horizontal' || drawing.kind === 'ray') {
      const y = price.priceToCoordinate(drawing.kind === 'horizontal' ? drawing.price : drawing.start.price);
      const x = drawing.kind === 'horizontal' ? 0 : xAt(drawing.start.time, drawing.start.calendar);
      if (x === null || y === null || x >= width) return;
      const from = { x: Math.max(0, x), y };
      return {
        segments: [{ from, to: { x: width, y }, dashed: drawing.kind === 'horizontal' }],
        anchors: drawing.kind === 'ray' && x >= 0 ? [from] : undefined,
      };
    }
    if (drawing.kind === 'vertical') {
      const x = xAt(drawing.start.time, drawing.start.calendar);
      if (x === null || x < 0 || x >= width) return;
      return {
        segments: [{ from: { x, y: 0 }, to: { x, y: height } }],
        anchors: [{ x, y: height / 2 }],
      };
    }
    if (drawing.kind === 'date-range') {
      const start = xAt(drawing.start.time, drawing.start.calendar);
      const end = xAt(drawing.end.time, drawing.end.calendar);
      if (start === null || end === null) return;
      const pad = start === end ? 5 : 0;
      return {
        segments: [start, end].map(x => ({ from: { x, y: 0 }, to: { x, y: height } })),
        shade: { left: Math.min(start, end) - pad, right: Math.max(start, end) + pad, top: 0, bottom: height },
        anchors: [start, end].map(x => ({ x, y: height / 2 })),
        measure: { x: Math.max(0, Math.min(start, end)) + 5, y: 26 },
      };
    }
    const from = project(drawing.start);
    if (!from) return;
    if (drawing.kind === 'text') {
      const layout = layoutChartText(from, drawing.text, { width, height });
      return layout ? { segments: [], text: layout, anchors: [from] } : undefined;
    }
    const to = project(drawing.end);
    if (!to) return;
    const anchors = [from, to];
    if (drawing.kind === 'trend') return { segments: [{ from, to }], anchors };
    if ('third' in drawing) {
      if (isPositionTool(drawing.kind)) {
        const stopY = price.priceToCoordinate(drawing.third.price);
        if (stopY === null) return;
        const zones = positionZones(from, to, stopY);
        if (!zones) return;
        const { left, right } = zones.reward;
        return {
          segments: [to.y, from.y, stopY].map(y => ({ from: { x: left, y }, to: { x: right, y } })),
          anchors: [...anchors, { x: to.x, y: stopY }],
          position: zones,
          shade: { left, right, top: Math.min(zones.reward.top, zones.risk.top), bottom: Math.max(zones.reward.bottom, zones.risk.bottom) },
        };
      }
      const origin = project(drawing.third);
      if (!origin) return;
      anchors.push(origin);
      if (drawing.kind === 'channel') {
        const shape = parallelChannel(from, to, origin);
        return shape && { ...shape, anchors };
      }
      const levels = trendFibLevels(drawing.start.price, drawing.end.price, drawing.third.price);
      const rank = (ratio: number) => {
        const index = trendFibLabelPriority.findIndex((level) => level === ratio);
        return index < 0 ? trendFibLabelPriority.length + ratio : index;
      };
      const segments: Segment[] = [{ from, to, dashed: true }, { from: to, to: origin, dashed: true }];
      if (origin.x < width) for (const [level, value] of levels.sort(([a], [b]) => rank(a) - rank(b))) {
        const y = price.priceToCoordinate(value);
        if (y === null) continue;
        segments.push({ from: { x: Math.max(0, origin.x), y }, to: { x: width, y }, fib: { level, price: value } });
      }
      return { segments, anchors };
    }
    const left = Math.min(from.x, to.x);
    const right = Math.max(from.x, to.x);
    const top = Math.min(from.y, to.y);
    const bottom = Math.max(from.y, to.y);
    if (drawing.kind === 'fib') {
      const segments = retracements.flatMap((level) => {
        const value = drawing.end.price + (drawing.start.price - drawing.end.price) * level;
        const y = price.priceToCoordinate(value);
        return y === null ? [] : [{ from: { x: left, y }, to: { x: right, y }, fib: { level, price: value } }];
      });
      return { segments, anchors };
    }
    const pad = (drawing.kind === 'range' || drawing.kind === 'date-price-range') && left === right ? 8 : 0;
    const shade = { left: left - pad, right: right + pad, top, bottom };
    const corners = [{ x: shade.left, y: top }, { x: shade.right, y: top },
      { x: shade.right, y: bottom }, { x: shade.left, y: bottom }];
    const segments = corners.map((from, index) => ({ from, to: corners[(index + 1) % corners.length] }));
    if (drawing.kind === 'rectangle') return { segments, shade, anchors };
    const middle = (left + right) / 2;
    segments.push({ from: { x: middle, y: top }, to: { x: middle, y: bottom } });
    return {
      segments, shade, anchors,
      measure: { x: middle, y: top },
    };
  }

  function hitAt(point: Point) {
    const { width, height } = chart.paneSize(0);
    let best: { id: string; distance: number } | undefined;
    let interior: string | undefined;
    for (const drawing of [...drawings()].reverse()) {
      if (!drawingShown(drawing)) continue;
      const shape = geometry(drawing, width, height);
      if (!shape) continue;
      const note = shape.text;
      if (!best && note && point.x >= note.left && point.x <= note.right && point.y >= note.top && point.y <= note.bottom) {
        best = { id: drawing.id, distance: 0 };
      }
      for (const segment of shape.segments) {
        if (!segmentVisible(segment, width, height)) continue;
        const distance = segmentDistance(point, segment.from, segment.to);
        if (distance <= 5 && (!best || distance < best.distance)) best = { id: drawing.id, distance };
      }
      const box = shape.shade;
      if (!interior && box && point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom) {
        interior = drawing.id;
      }
      if (!interior && shape.polygon && pointInDrawingPolygon(point, shape.polygon)) interior = drawing.id;
    }
    return best ?? (interior ? { id: interior, distance: 6 } : undefined);
  }

  function contextPlot() {
    if (!hasChart() || state().hidden || mode !== 'cursor' || drag) return;
    const row = chart.panes()[0]?.getHTMLElement();
    if (!row?.getClientRects().length || row.dataset.indicatorPaneLayout === 'suppressed') return;
    const { width, height } = chart.paneSize(0);
    if (width > 0 && height > 0) return { width, height };
  }

  function contextDrawing(point?: Point) {
    const size = contextPlot();
    if (!size) return;
    const { width, height } = size;
    if (point && !(point.x >= 0 && point.x < width && point.y >= 0 && point.y < height)) return;
    const id = point && hitAt(point)?.id;
    const drawing = point ? drawings().find((item) => item.id === id)
      : visibleSelectedDrawings(width, height).at(-1);
    if (drawing) return drawingObject(drawing);
  }

  function visibleSelectedDrawings(width: number, height: number) {
    if (!selected.size) return [];
    return drawings().filter((drawing) => {
      if (!selected.has(drawing.id) || !drawingShown(drawing)) return false;
      const shape = geometry(drawing, width, height);
      return shape && geometryVisible(shape, width, height);
    });
  }

  function selectedHit(point: Point) {
    if (!selected.size || !canDraw()) return;
    const size = contextPlot();
    if (!size) return;
    const { width, height } = size;
    const editable = visibleSelectedDrawings(width, height).filter((drawing) => !drawing.locked);
    for (let i = editable.length - 1; i >= 0; i--) {
      const drawing = editable[i];
      const shape = geometry(drawing, width, height);
      const part = shape?.anchors?.findIndex((endpoint) => Math.hypot(endpoint.x - point.x, endpoint.y - point.y) <= 7) ?? -1;
      if (part !== -1) return { drawing, part: (['start', 'end', 'third'] as const)[part], editable };
    }
    const hit = hitAt(point);
    const drawing = hit && editable.find(({ id }) => id === hit.id);
    if (drawing) return { drawing, part: 'body' as const, editable };
  }

  const views: IPrimitivePaneView[] = [{
    zOrder: () => 'top',
    renderer: () => ({
      draw(target) {
        if (!hasChart() || state().hidden) return;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          function setStroke(drawing: Drawing, stroke: string, highlighted: boolean, tentative: boolean, dashed = false) {
            context.strokeStyle = stroke;
            context.lineWidth = drawing.lineWidth ?? (highlighted ? 2 : 1.5);
            const style = tentative ? 'dashed' : drawing.lineStyle ?? (dashed ? 'dashed' : 'solid');
            context.setLineDash(style === 'dotted' ? [1, 3] : style === 'dashed' ? [4, 4] : []);
          }

          function line(segment: Segment, drawing: Drawing, stroke: string, highlighted: boolean, tentative: boolean) {
            setStroke(drawing, stroke, highlighted, tentative, segment.dashed);
            context.beginPath();
            context.moveTo(segment.from.x, segment.from.y);
            context.lineTo(segment.to.x, segment.to.y);
            context.stroke();
          }

          function drawPaths(paths: readonly Point[][], drawing: Drawing, stroke: string, highlighted: boolean, tentative: boolean) {
            setStroke(drawing, stroke, highlighted, tentative);
            for (const points of paths) {
              const first = points[0];
              context.beginPath();
              if (points.length === 1) {
                context.fillStyle = stroke;
                context.arc(first.x, first.y, Math.max(2, context.lineWidth / 2), 0, 2 * Math.PI);
                context.fill();
              } else {
                context.moveTo(first.x, first.y);
                for (let index = 1; index < points.length; index++) context.lineTo(points[index].x, points[index].y);
                context.stroke();
              }
            }
          }

          function caption(lines: readonly string[], x: number, y: number) {
            if (!lines.length || mediaSize.width < 9) return;
            context.font = '600 11px system-ui, sans-serif';
            context.textAlign = 'left';
            context.textBaseline = 'alphabetic';
            const textWidth = Math.min(mediaSize.width, Math.max(...lines.map(text => context.measureText(text).width)) + 8);
            const height = 16 * lines.length;
            const left = Math.max(0, Math.min(x, mediaSize.width - textWidth));
            const top = Math.max(1, Math.min(y - height, mediaSize.height - height - 1));
            context.fillStyle = background;
            context.fillRect(left, top, textWidth, height);
            context.fillStyle = strokeHighlight;
            lines.forEach((text, index) => context.fillText(text, left + 4, top + 11 + index * 16, textWidth - 8));
          }

          function paint(drawing: Drawing, highlight: boolean, tentative = false) {
            if (!drawingShown(drawing)) return;
            const shape = geometry(drawing, mediaSize.width, mediaSize.height);
            if (!shape) return;
            if (shape.position) {
              const { reward, risk } = shape.position;
              context.save();
              context.globalAlpha = tentative ? .12 : .22;
              context.fillStyle = rewardColor;
              context.fillRect(reward.left, reward.top, reward.right - reward.left, reward.bottom - reward.top);
              context.fillStyle = riskColor;
              context.fillRect(risk.left, risk.top, risk.right - risk.left, risk.bottom - risk.top);
              context.restore();
            } else if (shape.shade) {
              const { left, top, right, bottom } = shape.shade;
              context.save();
              context.fillStyle = drawing.color ?? color;
              context.globalAlpha = drawing.kind === 'range' || drawing.kind === 'date-price-range' ? .18 : .10;
              context.fillRect(left, top, right - left, bottom - top);
              context.restore();
            }
            if (shape.polygon?.length) {
              context.save();
              context.fillStyle = drawing.color ?? color;
              context.globalAlpha = .1;
              context.beginPath();
              const [first, ...rest] = shape.polygon;
              context.moveTo(first.x, first.y);
              for (const vertex of rest) context.lineTo(vertex.x, vertex.y);
              context.closePath();
              context.fill();
              context.restore();
            }
            const labeled: number[] = [];
            const stroke = drawing.color ?? (highlight ? strokeHighlight : color);
            if (shape.text) drawChartText(context, shape.text, { text: stroke, background, border: stroke });
            if (shape.paths) drawPaths(shape.paths, drawing, stroke, highlight, tentative);
            else {
              for (const [index, segment] of shape.segments.entries()) {
                const levelColor = shape.position && index !== 1 ? (index === 0 ? rewardColor : riskColor) : stroke;
                line(segment, drawing, levelColor, highlight, tentative);
                if (segment.fib) {
                  const { level, price: at } = segment.fib;
                  const labelX = segment.to.x + 3;
                  const y = segment.to.y;
                  if (segment.to.x >= 0 && segment.from.x < mediaSize.width && y >= 0 && y < mediaSize.height
                    && !labeled.some((prior) => Math.abs(y - prior) < 15)) {
                    caption([`${percent.format(level)}  ${priceFormat.format(at)}`], labelX, segment.to.y + 7);
                    labeled.push(y);
                  }
                }
              }
            }
            if (shape.position && 'third' in drawing && isPositionTool(drawing.kind)) {
              if (geometryVisible(shape, mediaSize.width, mediaSize.height)) {
                const labels = positionLabels(drawing.kind, positionPrices(drawing), getLocale());
                const [target, entry, stop] = shape.segments;
                const entryLabels = drawing.showCaption && drawing.name ? [drawing.name, labels[1]] : [labels[1]];
                const x = entry.from.x + 6;
                if (Math.min(Math.abs(target.from.y - entry.from.y), Math.abs(stop.from.y - entry.from.y)) >= 34) {
                  for (const [segment, lines] of [[target, [labels[0]]], [entry, entryLabels], [stop, [labels[2]]]] as const) {
                    if (segmentVisible(segment, mediaSize.width, mediaSize.height)) caption(lines, x, segment.from.y + 8);
                  }
                } else caption([labels[0], ...entryLabels, labels[2]], x, entry.from.y + 25);
              }
            } else if (shape.measure) {
              const at = shape.measure;
              if (shape.shade && shape.shade.left < mediaSize.width && shape.shade.right >= 0
                && shape.shade.top < mediaSize.height && shape.shade.bottom >= 0) {
                const lines = measurementLines(drawing);
                if (drawing.showCaption && drawing.name) lines.unshift(drawing.name);
                caption(lines, at.x, at.y);
              }
            } else if (drawing.showCaption && drawing.name) {
              const segment = shape.segments.find((part) => segmentVisible(part, mediaSize.width, mediaSize.height));
              if (segment) caption([drawing.name], segment.from.x + 5, Math.max(26, segment.from.y));
            }
            if (highlight && drawing.kind === 'horizontal') {
              const [segment] = shape.segments;
              if (segmentVisible(segment, mediaSize.width, mediaSize.height)) {
                // A selection mark stays visible with custom stroke styles without introducing a drag handle.
                context.save();
                context.setLineDash([]);
                context.lineWidth = 1.5;
                context.strokeStyle = strokeHighlight;
                context.fillStyle = background;
                context.beginPath();
                context.arc(mediaSize.width / 2, segment.from.y, 3.5, 0, 2 * Math.PI);
                context.fill();
                context.stroke();
                context.restore();
              }
            } else if (highlight && !drawing.locked && canDraw()) {
              context.fillStyle = strokeHighlight;
              for (const point of shape.anchors ?? []) {
                context.beginPath();
                context.arc(point.x, point.y, 4, 0, 2 * Math.PI);
                context.fill();
              }
            }
          }

          context.save();
          for (const drawing of drawings()) paint(drag?.previews?.get(drawing) ?? drawing, selected.has(drawing.id));
          if (preview) paint(preview, false, true);
          const snap = snapGuide && project(snapGuide);
          if (snap) {
            context.beginPath();
            context.arc(snap.x, snap.y, 4, 0, Math.PI * 2);
            context.fillStyle = background;
            context.fill();
            context.setLineDash([]);
            context.strokeStyle = color;
            context.lineWidth = 2;
            context.stroke();
          }
          const box = selectionGesture?.box;
          if (box) {
            const width = Math.max(1, box.right - box.left);
            const height = Math.max(1, box.bottom - box.top);
            context.fillStyle = context.strokeStyle = color;
            context.globalAlpha = 0.15;
            context.fillRect(box.left, box.top, width, height);
            context.globalAlpha = 1;
            context.lineWidth = 1;
            context.setLineDash([4, 3]);
            context.strokeRect(box.left, box.top, width, height);
          }
          context.restore();
        });
      },
    }),
  }];

  const primitive: ISeriesPrimitive<Time> = {
    attached: ({ requestUpdate: update }) => { requestUpdate = update; },
    detached: () => { requestUpdate = undefined; },
    paneViews: () => views,
    hitTest(x, y) {
      if (mode !== 'cursor' || !hasChart() || state().hidden) return null;
      const editable = selectedHit({ x, y });
      if (editable) {
        return { externalId: editable.drawing.id, zOrder: 'top', cursorStyle: 'move', distance: 0, hitTestPriority: 1 };
      }
      const hit = hitAt({ x, y });
      return hit ? { externalId: hit.id, zOrder: 'top', cursorStyle: 'pointer',
        distance: hit.distance, hitTestPriority: hit.distance <= 5 ? 1 : 0 } : null;
    },
  };
  price.attachPrimitive(primitive);

  function timeAnchorAt(time: unknown): TimeAnchor | undefined {
    if (typeof time !== 'number' || !dataset) return;
    const bar = drawingBarAt(dataset, time);
    if (bar?.time === time) return { time, ...(usesMarketCalendar(dataset) ? { calendar: true } : {}) };
  }

  function snappedPrice(time: Time | number | undefined, y: number) {
    if (!magnetic || typeof time !== 'number') return;
    const index = scale.timeToIndex(time as UTCTimestamp);
    const bar = index === null ? null : price.dataByIndex(index);
    if (!bar || bar.time !== time || !('open' in bar)) return;
    const { open, high, low, close } = bar as CandlestickData;
    let closest: number | undefined;
    let distance = magnetMode === 'weak' ? weakSnapDistance : Infinity;
    for (const value of [open, high, low, close]) {
      const coordinate = price.priceToCoordinate(value);
      if (coordinate === null) continue;
      const offset = Math.abs(coordinate - y);
      if (offset <= distance) {
        closest = value;
        distance = offset;
      }
    }
    return closest;
  }

  function priceAtPoint(time: Time | number | undefined, y: number) {
    return snappedPrice(time, y) ?? price.coordinateToPrice(y);
  }

  function anchorAt(time: Time | undefined, point: Point | undefined): Anchor | undefined {
    if (typeof time !== 'number' || !point || !dataset) return;
    const bar = drawingBarAt(dataset, time);
    const value = priceAtPoint(time, point.y);
    if (bar && value !== null && Number.isFinite(value)) {
      return { time: bar.time, price: value, ...(usesMarketCalendar(dataset) ? { calendar: true } : {}) };
    }
  }

  function drawingBetween(id: string, tool: TwoPointTool, start: TimeAnchor, end: TimeAnchor): Drawing | undefined {
    if (tool === 'date-range') return { id, kind: tool, start, end };
    if (validAnchor(start) && validAnchor(end)) return { id, kind: tool, start, end };
  }

  function drawingThrough(id: string, kind: ThreePointTool, start: Anchor, end: Anchor, third: Anchor): Drawing | undefined {
    if (!validFirstLeg(kind, start, end)) return;
    if (isPositionTool(kind)) {
      if (!positionMetrics(kind, { entry: start.price, target: end.price, stop: third.price })) return;
      return { id, kind, start, end, third: { ...end, price: third.price } };
    }
    if (kind === 'channel') {
      const a = project(start), b = project(end), c = project(third);
      if (!a || !b || !c || !parallelChannel(a, b, c)) return;
    } else if (end.time === third.time && end.price === third.price) return;
    return { id, kind, start, end, third };
  }

  function pointerAnchor(tool: DrawTool, time: Time | undefined, point: Point | undefined) {
    if (tool === 'date-range') return timeAnchorAt(time);
    if (!isPositionTool(tool) || !secondAnchor || !point) return anchorAt(time, point);
    const stop = priceAtPoint(secondAnchor.time, point.y);
    if (stop !== null && Number.isFinite(stop)) return { ...secondAnchor, price: stop };
  }

  function placeText(start: Anchor) {
    const targetScope = scope;
    const targetPeriod = dataset?.interval;
    const targetSessions = dataset?.marketTradeSessions;
    changeMode('cursor');
    const version = placementVersion;
    const available = () => canDraw() && scope === targetScope && dataset?.interval === targetPeriod
      && dataset?.marketTradeSessions === targetSessions && placementVersion === version
      && drawings().length < maxDrawings && Boolean(dataset && xAt(start.time, start.calendar) !== null);
    requestText?.({
      available,
      save(body) {
        const text = normalizeChartText(body);
        if (!text || !available()) return false;
        commitDrawing({ id: drawingId(), kind: 'text', start, text }, true, 'text');
        return true;
      },
    }, plotHost ?? host);
  }

  function place(point: Point, time: Time | undefined) {
    if (mode === 'cursor' || !canDraw() || drawings().length >= maxDrawings) return;
    if (mode === 'horizontal') {
      const clickedPrice = priceAtPoint(time, point.y);
      if (clickedPrice !== null) addHorizontal(clickedPrice);
      return;
    }
    if (mode === 'vertical') {
      if (typeof time === 'number') addVerticalAt(time);
      return;
    }
    if (mode === 'anchored-vwap') {
      const start = timeAnchorAt(time);
      if (!start) {
        placementNote = '请选择已加载的 K 线作为 VWAP 起点';
        refreshControls();
        return;
      }
      const drawing: VwapDrawing = { id: drawingId(), kind: 'anchored-vwap', start };
      if (!vwapCurve(drawing)) {
        placementNote = 'VWAP 起点之后没有可用成交量';
        refreshControls();
        return;
      }
      commitDrawing(drawing, true);
      return;
    }
    const end = pointerAnchor(mode, time, point);
    if (!end) {
      if (isPositionTool(mode) && !secondAnchor) {
        placementNote = anchor ? '请在入场右侧的已加载 K 线上选择目标' : '请在已加载的 K 线上选择入场价';
        refreshControls();
      }
      return;
    }
    if (mode === 'text') {
      if (validAnchor(end)) placeText(end);
      return;
    }
    if (mode === 'ray') {
      if (!validAnchor(end)) return;
      commitDrawing({ id: drawingId(), kind: 'ray', start: end });
      return;
    }
    if (!anchor) {
      anchor = end;
      refreshControls();
      return;
    }
    if (isThreePoint(mode)) {
      if (!validAnchor(anchor) || !validAnchor(end)) return;
      if (!secondAnchor) {
        if (!validFirstLeg(mode, anchor, end)) {
          placementNote = isPositionTool(mode)
            ? mode === 'long-position' ? '多头目标价需高于入场，且在入场右侧' : '空头目标价需低于入场，且在入场右侧'
            : anchor.time === end.time ? '请选择另一根 K 线作为终点' : '请选择不同的终点价';
        } else {
          secondAnchor = end;
          placementNote = '';
        }
        refreshControls();
        return;
      }
      const drawing = drawingThrough(drawingId(), mode, anchor, secondAnchor, end);
      if (!drawing) {
        placementNote = mode === 'long-position' ? '多头止损价需低于入场' : mode === 'short-position' ? '空头止损价需高于入场'
          : mode === 'channel' ? '请选择离开基准线的第三点' : '请选择不同的第三点';
        refreshControls();
        return;
      }
      commitDrawing(drawing, true);
      return;
    }
    if ((mode === 'rectangle' || mode === 'fib' || mode === 'date-range') && anchor.time === end.time) {
      placementNote = '请选择另一根 K 线作为终点';
      refreshControls();
      return;
    }
    if (validAnchor(anchor) && validAnchor(end)) {
      if ((mode === 'rectangle' || mode === 'fib') && anchor.price === end.price) {
        placementNote = '请选择不同的终点价';
        refreshControls();
        return;
      }
      if (anchor.time === end.time && anchor.price === end.price) return;
    }
    const drawing = drawingBetween(drawingId(), mode, anchor, end);
    if (!drawing) return;
    commitDrawing(drawing);
  }

  const selectAt = ({ point, paneIndex, sourceEvent }: MouseEventParams<Time>) => {
    if (paneIndex !== 0 || !point || selectionGesture || !contextPlot() || sourceEvent?.ctrlKey || sourceEvent?.metaKey) return;
    const id = hitAt(point)?.id;
    replaceSelection(id ? [id] : []);
    refreshControls();
  };
  chart.subscribeClick(selectAt);

  const chartElement = chart.chartElement();
  let pressed: { id: number; point: Point; tool: DrawTool } | undefined;

  function plotArea(): PlotArea | undefined {
    const pane = chart.panes()[0];
    const bounds = pane?.getHTMLElement()?.getBoundingClientRect();
    if (!bounds) return;
    const { width, height } = chart.paneSize(0);
    return { left: bounds.left + pane.priceScale('left').width(), top: bounds.top, width, height };
  }

  function plotPoint(event: PointerEvent, area = plotArea()): Point | undefined {
    if (!area) return;
    const { left, top, width, height } = area;
    const x = event.clientX - left;
    const y = event.clientY - top;
    if (x >= 0 && x < width && y >= 0 && y < height) return { x, y };
  }

  function beginDrawingSelection(event: PointerEvent) {
    if (event.altKey || event.pointerType === 'touch' || chartElement.closest('[data-chart-area-zoom="true"]')
      || document.querySelector('dialog[open]') || !contextPlot()) return;
    const area = plotArea();
    const origin = area && plotPoint(event, area);
    if (!area || !origin) return;
    selectionGesture = { pointerId: event.pointerId, area, origin, clickId: hitAt(origin)?.id };
    chartElement.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  function updateDrawingSelection(event: PointerEvent) {
    const gesture = selectionGesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const area = plotArea();
    if (!contextPlot() || !area || area.left !== gesture.area.left || area.top !== gesture.area.top
      || area.width !== gesture.area.width || area.height !== gesture.area.height) {
      finishDrawingSelection();
      return;
    }
    const { origin } = gesture;
    const x = event.clientX - area.left;
    const y = event.clientY - area.top;
    if (!gesture.box && Math.hypot(x - origin.x, y - origin.y) <= 6) return;
    const endX = Math.max(0, Math.min(area.width, x));
    const endY = Math.max(0, Math.min(area.height, y));
    gesture.box = { left: Math.min(origin.x, endX), right: Math.max(origin.x, endX),
      top: Math.min(origin.y, endY), bottom: Math.max(origin.y, endY) };
    requestUpdate?.();
  }

  function finishDrawingSelection(event?: PointerEvent) {
    const gesture = selectionGesture;
    if (!gesture) return;
    selectionGesture = undefined;
    if (chartElement.hasPointerCapture(gesture.pointerId)) chartElement.releasePointerCapture(gesture.pointerId);
    if (!event) {
      if (gesture.box) requestUpdate?.();
      return;
    }
    const { area, box, clickId } = gesture;
    if (box) {
      const matches = drawings().filter((drawing) => {
        if (!drawingShown(drawing)) return false;
        const shape = geometry(drawing, area.width, area.height);
        return shape && drawingIntersectsRectangle(shape, box);
      });
      replaceSelection([...selected, ...matches.map(({ id }) => id)]);
    } else if (clickId) {
      const point = plotPoint(event, area);
      if (point && hitAt(point)?.id === clickId) {
        replaceSelection(selected.has(clickId) ? [...selected].filter((id) => id !== clickId) : [...selected, clickId]);
      }
    }
    refreshControls();
  }

  function nearestBarTime(x: number) {
    const bars = dataset?.candles;
    if (!bars?.length) return;
    let first = 0;
    let last = bars.length - 1;
    while (last - first > 1) {
      const index = (first + last) >>> 1;
      const position = xAt(bars[index].time);
      if (position === null) return;
      if (position <= x) first = index;
      else last = index;
    }
    const left = xAt(bars[first].time);
    const right = xAt(bars[last].time);
    if (left !== null && right !== null) return bars[x - left <= right - x ? first : last].time;
  }

  function drawingTimePositions(drawing: Exclude<Drawing, { kind: 'horizontal' }>) {
    const vwapBar = drawing.kind === 'anchored-vwap' && dataset ? vwapAnchorBar(dataset, drawing.start) : undefined;
    const startX = drawing.kind === 'anchored-vwap' ? vwapBar ? scale.timeToCoordinate(vwapBar.time) : null
      : xAt(drawing.start.time, drawing.start.calendar);
    const endX = 'end' in drawing ? xAt(drawing.end.time, drawing.end.calendar) : startX;
    const thirdX = 'third' in drawing ? xAt(drawing.third.time, drawing.third.calendar) : endX;
    return { startX, endX, thirdX, vwapBar };
  }

  function limitDrawingDelta(dx: number, positions: readonly number[]) {
    const bars = dataset?.candles;
    if (!positions.length || !bars?.length) return dx;
    const left = xAt(bars[0].time);
    const right = xAt(bars[bars.length - 1].time);
    if (left === null || right === null) return dx;
    // Limit the same offset for the entire selection, so it cannot stretch at a loaded edge.
    return Math.min(right - Math.max(...positions), Math.max(left - Math.min(...positions), dx));
  }

  function moveDrawing({ original, part }: { original: Drawing; part: DragPart }, dx: number, dy: number, dragTime?: Time): Drawing | undefined {
    const vertical = (value: number, time?: Time) => {
      if (dy === 0 && (!magnetic || time === undefined)) return value;
      const coordinate = price.priceToCoordinate(value);
      if (coordinate === null) return;
      const moved = snappedPrice(time, coordinate + dy) ?? (dy === 0 ? value : price.coordinateToPrice(coordinate + dy));
      if (moved !== null && Number.isFinite(moved)) return moved;
    };
    if (original.kind === 'horizontal') {
      const value = vertical(original.price, dragTime);
      if (value === undefined) return;
      return value === original.price ? original : { ...original, price: value };
    }
    const { startX, endX, thirdX, vwapBar } = drawingTimePositions(original);
    if (dx !== 0 && part === 'body' && startX !== null && endX !== null && thirdX !== null) {
      dx = limitDrawingDelta(dx, [startX, endX, thirdX]);
    }
    const moveTime = (anchor: TimeAnchor, x: number | null): TimeAnchor => {
      if (!dataset || dx === 0 || x === null) return anchor;
      const time = nearestBarTime(x + dx);
      const represented = original.kind === 'anchored-vwap' ? vwapBar : drawingBarAt(dataset, anchor.time, anchor.calendar);
      if (time === undefined || time === represented?.time) return anchor;
      return { time, ...(usesMarketCalendar(dataset) ? { calendar: true } : {}) };
    };
    if (original.kind === 'vertical') {
      const start = moveTime(original.start, startX);
      return start === original.start ? original : { ...original, start };
    }
    if (original.kind === 'anchored-vwap') {
      const start = moveTime(original.start, startX);
      if (start === original.start) return original;
      const moved = { ...original, start };
      if (vwapCurve(moved)) return moved;
      return;
    }
    if (original.kind === 'date-range') {
      const start = part === 'end' ? original.start : moveTime(original.start, startX);
      const end = part === 'start' ? original.end : moveTime(original.end, endX);
      if (start === original.start && end === original.end) return original;
      if (start.time === end.time) return;
      return { ...original, start, end };
    }
    const moveAnchor = (anchor: Anchor, x: number | null) => {
      const moved = moveTime(anchor, x);
      const time = part !== 'body' && dragTime !== undefined && dataset ? drawingBarAt(dataset, moved.time, moved.calendar)?.time : undefined;
      const value = vertical(anchor.price, time);
      if (value === undefined) return;
      return value === anchor.price && moved === anchor ? anchor : { ...moved, price: value };
    };
    const start = part === 'start' || part === 'body' ? moveAnchor(original.start, startX) : original.start;
    if (!start) return;
    if (original.kind === 'ray' || original.kind === 'text') return start === original.start ? original : { ...original, start };
    const end = part === 'end' || part === 'body' ? moveAnchor(original.end, endX) : original.end;
    if (!end) return;
    if ('third' in original) {
      const stopOnly = isPositionTool(original.kind) && part === 'third';
      const third = part === 'third' || part === 'body' ? moveAnchor(original.third, stopOnly ? null : thirdX) : original.third;
      if (!third) return;
      if (start === original.start && end === original.end && third === original.third) return original;
      const moved = drawingThrough(original.id, original.kind, start, end, third);
      if (moved) return { ...original, ...moved };
      return;
    }
    if (start === original.start && end === original.end) return original;
    const sameTime = start.time === end.time;
    const samePrice = start.price === end.price;
    if (sameTime && samePrice || (original.kind === 'rectangle' || original.kind === 'fib') && (sameTime || samePrice)) return;
    return { ...original, start, end };
  }

  function shiftedCopy(drawing: Drawing) {
    const size = contextPlot();
    if (!size || !drawingShown(drawing)) return;
    const { width, height } = size;
    const original = geometry(drawing, width, height);
    if (!original || !geometryVisible(original, width, height)) return;
    const dx = Math.max(18, scale.options().barSpacing);
    const dy = Math.min(18, height / 3);
    const horizontal = [[dx, 0], [-dx, 0]];
    const vertical = [[0, dy], [0, -dy]];
    const offsets = drawing.kind === 'horizontal' ? vertical
      : drawing.kind === 'vertical' || drawing.kind === 'date-range' || drawing.kind === 'anchored-vwap' ? horizontal
        : [[dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy], ...vertical, ...horizontal];
    for (const [x, y] of offsets) {
      const moved = moveDrawing({ original: drawing, part: 'body' }, x, y);
      if (!moved || moved === drawing) continue;
      const shape = geometry(moved, width, height);
      if (!shape || !geometryVisible(shape, width, height)) continue;
      const movedAnchor = shape.anchors?.some((point, i) => {
        const prior = original.anchors?.[i];
        return prior && Math.hypot(point.x - prior.x, point.y - prior.y) >= 6;
      });
      const displaced = movedAnchor || shape.segments.some(({ from, to }, i) => {
        const prior = original.segments[i];
        return prior && (Math.hypot(from.x - prior.from.x, from.y - prior.from.y) >= 6
          || Math.hypot(to.x - prior.to.x, to.y - prior.to.y) >= 6);
      });
      if (displaced) return moved;
    }
  }

  function batchTargets(action: ChartDrawingBatchAction, ids?: readonly string[]) {
    if (!canDraw()) return [];
    const selection = ids ? new Set(ids) : selected;
    if (!selection.size) return [];
    const targets = drawings().filter((drawing) => selection.has(drawing.id));
    switch (action) {
      case 'hide': return targets.filter((item) => !item.locked && !item.hidden);
      case 'show': return targets.filter((item) => !item.locked && item.hidden);
      case 'lock': return targets.filter((item) => !item.locked);
      case 'unlock': return targets.filter((item) => item.locked);
      case 'remove': return targets.filter((item) => !item.locked);
      case 'duplicate': {
        if (drawings().length >= maxDrawings) return [];
        const copies = targets.flatMap((item) => shiftedCopy(item) ?? []);
        return copies.length + drawings().length <= maxDrawings ? copies : [];
      }
    }
  }

  function canApplyObjectBatch(action: ChartDrawingBatchAction, ids?: readonly string[]) {
    return batchTargets(action, ids).length > 0;
  }

  function applyObjectBatch(action: ChartDrawingBatchAction, ids?: readonly string[]): number {
    const targets = batchTargets(action, ids);
    if (!targets.length) return 0;
    if (action === 'duplicate') {
      const copies = targets.map((item) => ({ ...item, id: drawingId(), locked: undefined }));
      replaceSelection(copies.map(({ id }) => id));
      commit([...drawings(), ...copies]);
    } else {
      const affected = new Set(targets);
      if (action === 'remove') commit(drawings().filter((item) => !affected.has(item)));
      else {
        const patch = action === 'hide' ? { hidden: true } : action === 'show' ? { hidden: undefined }
          : { locked: action === 'lock' ? true : undefined };
        commit(drawings().map((item) => affected.has(item) ? { ...item, ...patch } : item));
      }
    }
    return targets.length;
  }

  function canDuplicateObject(id: string) {
    return canApplyObjectBatch('duplicate', [id]);
  }

  function duplicateObject(id: string) {
    applyObjectBatch('duplicate', [id]);
  }

  function startDrag(event: PointerEvent) {
    const area = plotArea();
    const point = area && plotPoint(event, area);
    const hit = point && selectedHit(point);
    if (!area || !point || !hit) return;
    const { handleScroll, handleScale } = chart.options();
    const interactions = structuredClone({ handleScroll, handleScale });
    drag = {
      originals: hit.part === 'body' ? hit.editable : [hit.drawing],
      part: hit.part, area, pointerId: event.pointerId, pointer: point,
      restoreChart: () => chart.applyOptions(interactions),
    };
    chartElement.setPointerCapture(event.pointerId);
    chart.applyOptions({ handleScroll: false, handleScale: false });
    chartElement.dataset.drawingDrag = '';
    event.preventDefault();
    event.stopPropagation();
    onDrawMode();
  }

  function updateDrag(event: PointerEvent) {
    const active = drag;
    if (!active || active.pointerId !== event.pointerId) return;
    const area = plotArea();
    if (!area || area.left !== active.area.left || area.top !== active.area.top ||
      area.width !== active.area.width || area.height !== active.area.height || !canDraw()) {
      finishDrag();
      return;
    }
    let dx = event.clientX - area.left - active.pointer.x;
    const dy = Math.max(0, Math.min(area.height - 1, event.clientY - area.top)) - active.pointer.y;
    const group = active.originals.length > 1;
    if (group && dx !== 0) {
      const positions = active.originals.flatMap((drawing) => {
        if (drawing.kind === 'horizontal') return [];
        const { startX, endX, thirdX } = drawingTimePositions(drawing);
        return [startX, endX, thirdX].filter((x): x is number => x !== null);
      });
      dx = limitDrawingDelta(dx, positions);
    }
    const time = magnetic && !group ? scale.coordinateToTime(event.clientX - area.left) ?? undefined : undefined;
    const previews = new Map<Drawing, Drawing>();
    if (Math.hypot(dx, dy) >= 3) for (const original of active.originals) {
      const moved = moveDrawing({ original, part: active.part }, dx, dy, time);
      // Keep a group drag atomic when a required anchor cannot make the proposed move.
      if (!moved) {
        previews.clear();
        break;
      }
      if (moved !== original) previews.set(original, moved);
    }
    active.previews = previews;
    requestUpdate?.();
  }

  function finishDrag(apply = false) {
    const active = drag;
    if (!active) return;
    drag = undefined;
    if (chartElement.hasPointerCapture(active.pointerId)) chartElement.releasePointerCapture(active.pointerId);
    delete chartElement.dataset.drawingDrag;
    active.restoreChart();
    if (apply && active.previews?.size && canDraw() && active.originals.every((item) => drawings().includes(item))) {
      const previews = active.previews;
      commit(drawings().map((drawing) => previews.get(drawing) ?? drawing));
    } else requestUpdate?.();
  }

  // The chart click event suppresses some closely spaced pointer clicks, including quick endpoint choices.
  chartElement.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || drag || selectionGesture || !(event.target instanceof HTMLCanvasElement)) return;
    if (mode === 'cursor') {
      if (event.ctrlKey || event.metaKey) beginDrawingSelection(event);
      else if (canDraw()) startDrag(event);
      return;
    }
    if (!canDraw()) return;
    const point = plotPoint(event);
    pressed = point ? { id: event.pointerId, point, tool: mode } : undefined;
    if (pressed) {
      // The drawing tool owns this click, including small movements of the pointer.
      event.preventDefault();
      event.stopPropagation();
    }
  }, { capture: true, signal });
  chartElement.addEventListener('pointermove', (event) => {
    if (selectionGesture) updateDrawingSelection(event);
    else updateDrag(event);
  }, { signal });
  chartElement.addEventListener('pointercancel', (event) => {
    if (drag?.pointerId === event.pointerId) finishDrag();
    if (pressed?.id === event.pointerId) pressed = undefined;
    if (selectionGesture?.pointerId === event.pointerId) finishDrawingSelection();
  }, { signal });
  chartElement.addEventListener('lostpointercapture', (event) => {
    if (drag?.pointerId === event.pointerId) finishDrag();
    if (selectionGesture?.pointerId === event.pointerId) finishDrawingSelection();
  }, { signal });
  chartElement.addEventListener('contextmenu', () => {
    // A real platform context gesture, including macOS Control-click, remains a context action.
    finishDrawingSelection();
  }, { capture: true, signal });
  chartElement.addEventListener('pointerup', (event) => {
    if (drag?.pointerId === event.pointerId) {
      updateDrag(event);
      finishDrag(true);
      event.preventDefault();
      return;
    }
    if (selectionGesture?.pointerId === event.pointerId) {
      updateDrawingSelection(event);
      finishDrawingSelection(event);
      event.preventDefault();
      return;
    }
    if (!pressed || pressed.id !== event.pointerId) return;
    const start = pressed;
    pressed = undefined;
    if (start.tool !== mode) return;
    const point = plotPoint(event);
    if (point && Math.hypot(point.x - start.point.x, point.y - start.point.y) <= 6) {
      place(point, scale.coordinateToTime(point.x) ?? undefined);
    }
  }, { signal });
  const cancelDrag = () => {
    finishDrag();
    finishDrawingSelection();
  };
  document.defaultView?.addEventListener('blur', cancelDrag, { signal });
  scale.subscribeSizeChange(cancelDrag);
  scale.subscribeVisibleLogicalRangeChange(cancelDrag);

  const moveCrosshair = ({ point, paneIndex, time }: MouseEventParams<Time>) => {
    const priorGuide = snapGuide;
    snapGuide = undefined;
    if (magnetic && mode !== 'cursor' && mode !== 'vertical' && mode !== 'date-range' && mode !== 'anchored-vwap' && paneIndex === 0 && point) {
      const targetTime = isPositionTool(mode) && secondAnchor ? secondAnchor.time : time;
      const value = snappedPrice(targetTime, point.y);
      if (value !== undefined && typeof targetTime === 'number') snapGuide = { time: targetTime, price: value };
    }
    if ((!isTwoPoint(mode) && !isThreePoint(mode)) || !anchor) {
      if (priorGuide?.time !== snapGuide?.time || priorGuide?.price !== snapGuide?.price) requestUpdate?.();
      return;
    }
    const end = paneIndex !== 0 ? undefined : pointerAnchor(mode, time, point);
    if (mode === 'date-range' && preview?.kind === 'date-range' && preview.end.time === end?.time) return;
    if (!end) preview = undefined;
    else if (isThreePoint(mode) && validAnchor(anchor) && validAnchor(end)) {
      const reference = secondAnchor ?? end;
      preview = (secondAnchor && drawingThrough('', mode, anchor, secondAnchor, end))
        ?? drawingBetween('', 'trend', anchor, isPositionTool(mode) ? { ...reference, price: anchor.price } : reference);
    } else if (isTwoPoint(mode)) preview = drawingBetween('', mode, anchor, end);
    requestUpdate?.();
  };
  chart.subscribeCrosshairMove(moveCrosshair);

  const plotHost = chartElement.parentElement;
  plotHost?.addEventListener('keydown', (event) => {
    const size = contextPlot();
    if (event.target !== plotHost || document.activeElement !== plotHost || event.defaultPrevented || event.isComposing
      || event.repeat || event.altKey || selectionGesture || document.querySelector('dialog[open]') || !size || !canDraw()) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      if (event.shiftKey ? redoDrawing() : undoDrawing()) event.preventDefault();
    } else if (!event.metaKey && !event.ctrlKey && !event.shiftKey && (event.key === 'Delete' || event.key === 'Backspace')) {
      const ids = visibleSelectedDrawings(size.width, size.height).map(({ id }) => id);
      if (applyObjectBatch('remove', ids)) event.preventDefault();
    }
  }, { signal });

  document.addEventListener('click', ({ target }) => {
    if (!menu.hidden && (!(target instanceof Node) || !controls.contains(target))) setMenu(false);
  }, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (selectionGesture) {
      event.preventDefault();
      finishDrawingSelection();
    } else if (drag) {
      event.preventDefault();
      finishDrag();
    } else if (!menu.hidden) {
      event.preventDefault();
      setMenu(false);
      more.focus();
    } else if (mode !== 'cursor') changeMode('cursor');
  }, { signal });
  const stopAppearance = onAppearanceChange((palette) => {
    color = palette.line;
    strokeHighlight = palette.foreground;
    background = palette.background;
    rewardColor = palette.rising;
    riskColor = palette.falling;
    requestUpdate?.();
  });
  const stopLocale = onLocaleChange(() => {
    priceFormat = numberFormat();
    priceChange = signedFormat();
    percent = percentFormat();
    percentChange = signedPercentFormat();
    localizeControls();
    refreshControls();
  });
  scopeListeners.add(syncScope);
  setMenu(false);
  localizeControls();
  refreshControls();

  return {
    setDataset,
    canChooseDrawing,
    chooseDrawing,
    setShared(enabled: boolean) {
      if (destroyed || !localId || shared === enabled) return;
      shared = enabled;
      setDataset(dataset, { archived });
    },
    destroy() {
      if (destroyed) return;
      cancelDrag();
      destroyed = true;
      listeners.abort();
      scopeListeners.delete(syncScope);
      objectListeners.clear();
      stopAppearance();
      stopLocale();
      chart.unsubscribeClick(selectAt);
      chart.unsubscribeCrosshairMove(moveCrosshair);
      scale.unsubscribeSizeChange(cancelDrag);
      scale.unsubscribeVisibleLogicalRangeChange(cancelDrag);
      price.detachPrimitive(primitive);
      controls.remove();
      status.remove();
    },
    canAddHorizontal: () => mode === 'cursor' && canDraw(),
    addHorizontal,
    canAddVertical,
    addVerticalAt,
    readObjects,
    contextDrawing,
    subscribeObjects(listener: () => void) {
      objectListeners.add(listener);
      return () => { objectListeners.delete(listener); };
    },
    selectObject,
    selectObjects,
    createObjectGroup,
    renameObjectGroup,
    moveObjectGroup,
    assignObjectGroup,
    ungroupObjectGroup,
    canDuplicateObject,
    duplicateObject,
    canApplyObjectBatch,
    applyObjectBatch,
    undoDrawing,
    redoDrawing,
    updateObject,
    removeObject,
    isDrawing: () => mode !== 'cursor',
    isInteracting: () => mode !== 'cursor' || Boolean(drag || selectionGesture),
    selectCursor: () => changeMode('cursor'),
  };
}
