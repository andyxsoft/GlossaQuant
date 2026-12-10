import { defaultHorzScaleBehavior, type IChartApiBase, type IPrimitivePaneView, type ISeriesPrimitive, type Logical, type Time, type TimeMark } from 'lightweight-charts';
import type { Candle, Dataset } from './data';
import { chartTimeValue, type ChartClock } from './exchange-time';
import { t } from './i18n';
import type { chartPalette } from './theme';

type TradeSession = NonNullable<Candle['tradeSession']>;

export const tradeSessionLabels: Record<TradeSession, string> = {
  overnight: '夜盘',
  pre: '盘前',
  regular: '盘中',
  post: '盘后',
};

const axisBaseHeight = 26;
const clockRowHeight = 17;
const bandHeight = 16;
const longestSession = 8 * 3600;
const sessionColors: Record<TradeSession, keyof ReturnType<typeof chartPalette>> = {
  overnight: 'line',
  pre: 'rising',
  regular: 'text',
  post: 'closing',
};

export function workspaceTimeAxisHeight(clockCount: number, showSessions: boolean) {
  return axisBaseHeight + Math.max(0, clockCount - 1) * clockRowHeight + (showSessions ? bandHeight : 0);
}

const TimeScaleBehavior = defaultHorzScaleBehavior();

export class WorkspaceTimeScaleBehavior extends TimeScaleBehavior {
  marks: readonly TimeMark[] = [];
  customClockRows = false;

  maxTickMarkWeight(marks: TimeMark[]) {
    // Both clock rows use the library's visible ticks, including its zoom and grid spacing.
    this.marks = marks;
    return super.maxTickMarkWeight(marks);
  }

  formatTickmark(...args: Parameters<InstanceType<typeof TimeScaleBehavior>['formatTickmark']>) {
    return this.customClockRows ? '' : super.formatTickmark(...args);
  }
}

function firstAtOrAfter(bars: Candle[], time: number) {
  let left = 0;
  let right = bars.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (bars[middle].time < time) left = middle + 1;
    else right = middle;
  }
  return left;
}

function drawClockRows(
  ctx: CanvasRenderingContext2D,
  width: number,
  marks: readonly TimeMark[],
  scale: ReturnType<IChartApiBase<Time>['timeScale']>,
  clocks: readonly ChartClock[],
  interval: number,
  colors: ReturnType<typeof chartPalette>,
) {
  const captions = clocks.map((clock) => t(clock.label));
  const baseline = (row: number) => 13 + row * clockRowHeight;
  ctx.textBaseline = 'middle';
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = colors.foreground;
  for (const [row, caption] of captions.entries()) ctx.fillText(caption, 7, baseline(row));
  let nextLeft = 17 + Math.max(...captions.map((caption) => ctx.measureText(caption).width));
  const previousDates = clocks.map(() => '');

  ctx.font = '11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = colors.text;
  for (const mark of marks) {
    const time = scale.coordinateToTime(mark.coord);
    if (typeof time !== 'number') continue;
    const values = clocks.map((clock) => chartTimeValue(time, clock));
    const labels = values.map((value, row) => {
      const day = value.slice(0, 10);
      const clock = value.slice(11, interval < 60 ? 19 : 16);
      return day === previousDates[row] ? clock : `${value.slice(5, 10).replace('-', '/')} ${clock}`;
    });
    const half = Math.max(...labels.map((label) => ctx.measureText(label).width)) / 2;
    if (mark.coord - half < nextLeft || mark.coord + half > width - 2) continue;
    for (const [row, label] of labels.entries()) {
      ctx.fillText(label, mark.coord, baseline(row));
      previousDates[row] = values[row].slice(0, 10);
    }
    nextLeft = mark.coord + half + 8;
  }
}

export function workspaceTimeAxis(
  chart: IChartApiBase<Time>,
  timeBehavior: WorkspaceTimeScaleBehavior,
  dataset: () => Dataset | undefined,
  clocks: () => readonly ChartClock[],
  palette: typeof chartPalette,
): ISeriesPrimitive<Time> {
  const scale = chart.timeScale();
  const views: IPrimitivePaneView[] = [{
    renderer: () => ({
      draw(target) {
        const data = dataset();
        const range = scale.getVisibleRange();
        if (!data || !range) return;
        const colors = palette();

        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          if (timeBehavior.customClockRows) {
            drawClockRows(context, mediaSize.width, timeBehavior.marks, scale, clocks(), data.interval, colors);
          }
          if (data.marketTradeSessions !== 'all') return;

          const bars = data.candles;
          const firstCenter = scale.logicalToCoordinate(0 as Logical);
          const secondCenter = scale.logicalToCoordinate(1 as Logical);
          if (firstCenter === null || secondCenter === null) return;
          const halfBarWidth = (secondCenter - firstCenter) / 2;
          const begin = Math.max(0, firstAtOrAfter(bars, Number(range.from)) - 1);
          const end = Math.min(bars.length - 1, firstAtOrAfter(bars, Number(range.to) + 1));
          const top = mediaSize.height - bandHeight - 1;
          context.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
          context.textAlign = 'center';
          context.textBaseline = 'middle';

          function paint(first: Candle, last: Candle, session: TradeSession) {
            const firstX = scale.timeToCoordinate(first.time);
            const lastX = scale.timeToCoordinate(last.time);
            if (firstX === null || lastX === null) return;
            const left = Math.max(0, firstX - halfBarWidth);
            const right = Math.min(mediaSize.width, lastX + halfBarWidth);
            const width = right - left;
            if (width <= 0) return;

            const accent = colors[sessionColors[session]];
            context.fillStyle = `${accent}26`;
            context.fillRect(left, top, width, bandHeight);
            context.fillStyle = accent;
            context.fillRect(left, top, width, 2);

            const label = t(tradeSessionLabels[session]);
            if (context.measureText(label).width + 6 <= width) {
              context.fillStyle = colors.foreground;
              context.fillText(label, (left + right) / 2, top + 9);
            }
          }

          for (let index = begin; index <= end;) {
            const first = bars[index++];
            const session = first.tradeSession;
            if (!session) continue;
            while (index <= end && bars[index].tradeSession === session && bars[index].time - first.time < longestSession) {
              index++;
            }
            paint(first, bars[index - 1], session);
          }
        });
      },
    }),
  }];
  return { timeAxisPaneViews: () => views };
}
