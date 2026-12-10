import type { IChartApiBase, ISeriesApi, ISeriesPrimitive, ISeriesPrimitiveAxisView, Time } from 'lightweight-charts';
import { barCloseCountdownEnd } from './bar-close-countdown-model';
import type { Candle, Dataset } from './data';
import { getLocale, onLocaleChange } from './i18n';
import type { MarketExchangeStatusSource } from './market-exchange-status';
import type { MarketExchangeStatusState } from './market-exchange-status-view';

interface CountdownOptions {
  host: HTMLElement;
  chart: IChartApiBase<Time>;
  series: ISeriesApi<'Candlestick', Time>;
  market: MarketExchangeStatusSource;
  readCoordinate: (bar: Candle) => number | undefined;
  readColors: () => { foreground: string; background: string };
  showsPriceLabel: () => boolean;
}

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minute = Math.floor(seconds / 60) % 60;
  const time = `${String(minute).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return hours ? `${hours}:${time}` : time;
}

export function createBarCloseCountdown({ host, chart, series, market, readCoordinate, readColors, showsPriceLabel }: CountdownOptions) {
  const scope = host.ownerDocument;
  const timer = scope.createElement('span');
  timer.className = 'sr-only chart-bar-close-timer';
  timer.dataset.i18nIgnore = '';
  timer.setAttribute('role', 'timer');
  timer.setAttribute('aria-live', 'off');
  timer.hidden = true;
  host.append(timer);

  let candidate: { dataset: Dataset; bar: Candle } | undefined;
  let exchange: MarketExchangeStatusState | undefined;
  let observed: string | undefined;
  let enabled = false;
  let inViewport = true;
  let displayText = '';
  let redraw: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  function coordinate() {
    if (!candidate || !displayText) return;
    const value = readCoordinate(candidate.bar);
    const height = chart.paneSize(0).height;
    if (value === undefined || value < 0 || value > height) return;
    const shift = showsPriceLabel() ? chart.options().layout.fontSize + 6 : 0;
    return value + (value + shift + 10 <= height ? shift : -shift);
  }

  const axis: ISeriesPrimitiveAxisView = {
    coordinate: () => coordinate() ?? -100_000,
    visible: () => Boolean(displayText && coordinate() !== undefined),
    text: () => displayText,
    textColor: () => readColors().foreground,
    backColor: () => readColors().background,
    tickVisible: () => false,
  };
  const primitive: ISeriesPrimitive<Time> = {
    attached: ({ requestUpdate }) => { redraw = requestUpdate; },
    detached: () => { redraw = undefined; },
    priceAxisViews: () => [axis],
  };

  function tick() {
    clearTimeout(timeout);
    const now = Date.now();
    const end = observed && candidate ? barCloseCountdownEnd({ dataset: candidate.dataset, provisional: candidate.bar, exchange, now: now / 1000 }) : undefined;
    const next = end === undefined ? '' : duration(Math.max(1, Math.ceil(end - now / 1000)));
    const moved = next !== displayText;
    if (moved) {
      displayText = next;
      timer.textContent = next;
    }
    timer.hidden = !next || coordinate() === undefined;
    if (moved) redraw?.();
    if (end !== undefined) timeout = setTimeout(tick, 1000 - now % 1000);
  }

  const subscription = market.subscribe((state) => { exchange = state; tick(); });

  function sync() {
    const symbol = enabled && inViewport && !scope.hidden ? candidate?.dataset.name : undefined;
    if (symbol !== observed) {
      observed = symbol;
      exchange = undefined;
      subscription.setSymbol(symbol);
      if (symbol) subscription.showHours(true);
    }
    tick();
  }

  function localize() {
    timer.setAttribute('aria-label', getLocale() === 'en' ? 'Time until the bar closes' : '距 K 线收盘');
  }

  const viewport = new IntersectionObserver(([entry]) => { inViewport = entry.isIntersecting; sync(); });
  viewport.observe(host);
  scope.addEventListener('visibilitychange', sync);
  const unsubscribe = onLocaleChange(localize);
  localize();
  series.attachPrimitive(primitive);

  return {
    setEnabled(next: boolean) { enabled = next; sync(); },
    setCandidate(dataset?: Dataset, bar?: Candle) {
      candidate = dataset && bar ? { dataset, bar } : undefined;
      sync();
    },
    destroy() {
      clearTimeout(timeout);
      viewport.disconnect();
      scope.removeEventListener('visibilitychange', sync);
      unsubscribe();
      subscription.destroy();
      series.detachPrimitive(primitive);
      timer.remove();
    },
  };
}
