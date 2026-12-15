import {
  MismatchDirection, PriceScaleMode, type CandlestickData, type IChartApiBase, type ISeriesApi, type PriceFormat, type Time,
} from 'lightweight-charts';
import { getLocale } from './i18n';

export type ChartPriceScaleMode = 'regular' | 'logarithmic' | 'percentage' | 'indexed';

export interface ChartPriceScaleSettings {
  mode: ChartPriceScaleMode;
  inverted: boolean;
}

const modes: readonly ChartPriceScaleMode[] = ['regular', 'logarithmic', 'percentage', 'indexed'];

export function readChartPriceScale(value: unknown): ChartPriceScaleSettings {
  const saved = value && typeof value === 'object' ? value as Partial<ChartPriceScaleSettings> : {};
  return { mode: modes.find((mode) => mode === saved.mode) ?? 'regular', inverted: saved.inverted === true };
}

export function isNormalizedPriceScale(mode: ChartPriceScaleMode) {
  return mode === 'percentage' || mode === 'indexed';
}

export function createChartPriceScale(chart: Pick<IChartApiBase<Time>, 'priceScale' | 'timeScale' | 'chartElement'>,
  price: ISeriesApi<'Candlestick'>,
  readReference = (bar: CandlestickData<Time>) => bar.close,
  shareFormat?: (format: PriceFormat) => void,
) {
  const axis = chart.priceScale('right', 0);
  const time = chart.timeScale();
  const defaultPriceFormat = { ...price.options().priceFormat };
  let livePricing = false;
  let requested = readChartPriceScale(null);
  let effectiveMode: ChartPriceScaleMode = 'regular';
  let normalizationAvailable = true;
  let formatting: { mode: ChartPriceScaleMode; base?: number; locale: string } | undefined;
  let stopViewportRetention: (() => void) | undefined;

  function isPriceScaleModeAvailable(mode: ChartPriceScaleMode) {
    return !isNormalizedPriceScale(mode) || normalizationAvailable;
  }

  function getPriceScale(): ChartPriceScaleSettings {
    return { mode: effectiveMode, inverted: axis.options().invertScale };
  }

  function isPriceAutoScale() {
    return axis.options().autoScale;
  }

  function retainViewport(change: () => void) {
    stopViewportRetention?.();
    const range = time.getVisibleLogicalRange();
    const host = chart.chartElement();
    const ownerWindow = host.ownerDocument.defaultView;
    if (!range || !ownerWindow) {
      change();
      return;
    }
    const width = time.width();
    const hostWidth = host.clientWidth;
    let expiry: number | undefined;
    const stop = () => {
      time.unsubscribeSizeChange(resized);
      if (expiry !== undefined) ownerWindow.cancelAnimationFrame(expiry);
      stopViewportRetention = undefined;
    };
    const resized = (nextWidth: number) => {
      if (nextWidth === width) return;
      stop();
      // The axes changed the plot width while its containing pane stayed the same.
      if (host.clientWidth === hostWidth) time.setVisibleLogicalRange(range);
    };
    stopViewportRetention = stop;
    time.subscribeSizeChange(resized);
    change();
    if (stopViewportRetention === stop) expiry = ownerWindow.requestAnimationFrame(() => {
      expiry = ownerWindow.requestAnimationFrame(stop);
    });
  }

  function setPriceAutoScale(on: boolean, preserveViewport = true) {
    if (!preserveViewport) stopViewportRetention?.();
    if (isPriceAutoScale() === on) return;
    if (preserveViewport) retainViewport(() => axis.setAutoScale(on));
    else axis.setAutoScale(on);
  }

  function updateReference() {
    if (!isNormalizedPriceScale(effectiveMode)) {
      if (livePricing) {
        const locale = getLocale();
        if (formatting?.mode === effectiveMode && formatting.locale === locale) return;
        const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
        const priceFormat: PriceFormat = { type: 'custom', minMove: 0.0001, formatter: number.format };
        price.applyOptions({ priceFormat });
        shareFormat?.(priceFormat);
        formatting = { mode: effectiveMode, locale };
        return;
      }
      if (formatting) {
        price.applyOptions({ priceFormat: defaultPriceFormat });
        shareFormat?.(defaultPriceFormat);
      }
      formatting = undefined;
      return;
    }
    const range = time.getVisibleLogicalRange();
    const first = price.dataByIndex(Math.floor(range?.from ?? 0), MismatchDirection.NearestRight);
    const reference = first && 'close' in first ? readReference(first) : undefined;
    const base = typeof reference === 'number' && Number.isFinite(reference) && reference > 0 ? reference : undefined;
    const mode = effectiveMode;
    const locale = getLocale();
    if (formatting && formatting.mode === mode && formatting.base === base && formatting.locale === locale) return;
    formatting = { mode, base, locale };
    const percent = mode === 'percentage';
    const number = new Intl.NumberFormat(locale, percent
      ? { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' }
      : { maximumFractionDigits: 2 });
    // A common affine label transform keeps raw price geometry and crossings intact.
    const priceFormat: PriceFormat = { type: 'custom', minMove: defaultPriceFormat.minMove, formatter(value: number) {
      if (base === undefined) return '—';
      const relative = value / base;
      return number.format(percent ? relative - 1 : relative * 100);
    } };
    price.applyOptions({ priceFormat });
    shareFormat?.(priceFormat);
  }

  function applyRequestedScale(preserveViewport: boolean) {
    const mode = isPriceScaleModeAvailable(requested.mode) ? requested.mode : 'regular';
    const current = getPriceScale();
    const modeChanged = mode !== current.mode;
    if (!modeChanged && requested.inverted === current.inverted) return;
    const update = () => {
      effectiveMode = mode;
      const nativeMode = mode === 'logarithmic' ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal;
      axis.applyOptions({
        ...(axis.options().mode !== nativeMode ? { mode: nativeMode } : {}),
        ...(modeChanged ? { autoScale: true } : {}),
        ...(requested.inverted !== current.inverted ? { invertScale: requested.inverted } : {}),
      });
      updateReference();
    };
    if (preserveViewport) retainViewport(update);
    else update();
  }

  time.subscribeVisibleLogicalRangeChange(updateReference);

  return {
    setLivePricing(enabled: boolean) {
      if (livePricing === enabled) return;
      livePricing = enabled;
      updateReference();
    },
    setPriceScale(settings: ChartPriceScaleSettings) {
      requested = readChartPriceScale(settings);
      applyRequestedScale(true);
    },
    setNormalizationAvailable(available: boolean) {
      if (available === normalizationAvailable) return;
      normalizationAvailable = available;
      applyRequestedScale(false);
    },
    getPriceScale,
    isPriceScaleModeAvailable,
    isPriceAutoScale,
    setPriceAutoScale,
    retainViewport,
    resetPriceScale: (preserveViewport = true) => setPriceAutoScale(true, preserveViewport),
    updateReference,
    destroy() {
      stopViewportRetention?.();
      time.unsubscribeVisibleLogicalRangeChange(updateReference);
    },
  };
}
