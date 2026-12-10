import { t, type Locale } from './i18n';

export type PositionTool = 'long-position' | 'short-position';

export interface PositionPrices {
  entry: number;
  target: number;
  stop: number;
}

interface PositionMetrics {
  reward: number;
  risk: number;
  ratio: number;
  rewardPercent?: number;
  riskPercent?: number;
}

interface Point { x: number; y: number }
interface Box { left: number; top: number; right: number; bottom: number }

export function isPositionTool(value: unknown): value is PositionTool {
  return value === 'long-position' || value === 'short-position';
}

function positiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function validPositionTarget(kind: PositionTool, entry: number, target: number): boolean {
  return positiveFinite(kind === 'long-position' ? target - entry : entry - target);
}

function percentOfEntry(distance: number, entry: number): number | undefined {
  if (entry <= 0) return;
  const percent = distance / entry * 100;
  return positiveFinite(percent) ? percent : undefined;
}

export function positionMetrics(kind: PositionTool, { entry, target, stop }: PositionPrices): PositionMetrics | undefined {
  const direction = kind === 'long-position' ? 1 : -1;
  const reward = (target - entry) * direction;
  const risk = (entry - stop) * direction;
  if (!positiveFinite(reward) || !positiveFinite(risk)) return;
  const ratio = reward / risk;
  if (!positiveFinite(ratio)) return;
  return { reward, risk, ratio, rewardPercent: percentOfEntry(reward, entry), riskPercent: percentOfEntry(risk, entry) };
}

export function positionZones(entry: Point, target: Point, stopY: number): { reward: Box; risk: Box } | undefined {
  if (![entry.x, entry.y, target.x, target.y, stopY].every(Number.isFinite) || entry.x === target.x) return;
  if (entry.y <= Math.min(target.y, stopY) || entry.y >= Math.max(target.y, stopY)) return;
  const left = Math.min(entry.x, target.x);
  const right = Math.max(entry.x, target.x);
  const zone = (priceY: number): Box => ({ left, top: Math.min(entry.y, priceY), right, bottom: Math.max(entry.y, priceY) });
  return { reward: zone(target.y), risk: zone(stopY) };
}

const formatters = new Map<Locale, { price: Intl.NumberFormat; distance: Intl.NumberFormat; ratio: Intl.NumberFormat; percent: Intl.NumberFormat }>();

export function positionLabels(kind: PositionTool, prices: PositionPrices, locale: Locale): [string, string, string] {
  const metrics = positionMetrics(kind, prices);
  if (!metrics) return ['', '', ''];
  let formats = formatters.get(locale);
  if (!formats) {
    formats = {
      price: new Intl.NumberFormat(locale, { maximumSignificantDigits: 8 }),
      distance: new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 }),
      ratio: new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 }),
      percent: new Intl.NumberFormat(locale, { style: 'percent', maximumSignificantDigits: 4 }),
    };
    formatters.set(locale, formats);
  }
  const { price, distance, ratio, percent } = formats;
  const priceChange = (value?: number) => value === undefined ? '' : ` (${percent.format(value / 100)})`;
  return [
    t('目标 {price} · +{distance}{percent}', { price: price.format(prices.target), distance: distance.format(metrics.reward), percent: priceChange(metrics.rewardPercent) }),
    t('入场 {price} · 盈亏比 {ratio}', { price: price.format(prices.entry), ratio: ratio.format(metrics.ratio) }),
    t('止损 {price} · −{distance}{percent}', { price: price.format(prices.stop), distance: distance.format(metrics.risk), percent: priceChange(metrics.riskPercent) }),
  ];
}
