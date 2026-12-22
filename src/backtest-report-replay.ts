import { CandlestickSeries, HistogramSeries, LineSeries, createChart, createSeriesMarkers, type ISeriesApi, type SeriesMarker, type Time } from 'lightweight-charts';
import './backtest-report-replay.css';
import { createTradeMarkers, fillLabel } from './chart-trade-markers';
import { bindReplayScreen } from './backtest-replay-screen';
import { replayModel, type TradeFill } from './backtest-replay-data';
import type { Dataset } from './data';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import type { BacktestRiskEvent, StrategyResult } from './pine';
import { chartAppearance, chartPalette, onAppearanceChange } from './theme';

const labels = {
  start: ['回到首根', 'First bar'], previous: ['上一根', 'Previous bar'], next: ['下一根', 'Next bar'],
  play: ['播放', 'Play'], pause: ['暂停', 'Pause'], speed: ['速度', 'Speed'], position: ['持仓', 'Position'],
  scrub: ['回放进度', 'Replay position'], equity: ['收盘净值', 'Closing equity'], entry: ['入场', 'Entry'], exit: ['出场', 'Exit'],
  drawdown: ['收盘回撤', 'Closing drawdown'], profit: ['累计盈亏', 'Total P&L'], warmup: ['预热', 'Warm-up'],
  open: ['开', 'O'], high: ['高', 'H'], low: ['低', 'L'], close: ['收', 'C'], volume: ['量', 'Vol'],
  priceOnly: ['仅看 K 线', 'Candles only'], showEquity: ['显示净值', 'Show equity'],
  replay: ['重新播放', 'Replay'], title: ['数据回放', 'Data replay'], leave: ['退出回放', 'Exit replay'],
} as const;
const riskLabels = {
  stop_loss: ['触发持仓止损', 'Position stop loss triggered'],
  take_profit: ['触发持仓止盈', 'Position take profit triggered'],
  max_drawdown: ['触发账户回撤停机', 'Account drawdown halt triggered'],
  margin_warning: ['接近模拟强平价', 'Near simulated liquidation price'],
  margin_call: ['模拟强平', 'Simulated margin call'],
  insolvency: ['收盘净值耗尽', 'Closing equity depleted'],
} as const;

export function riskEventLabel(kind: BacktestRiskEvent['kind']) {
  return translateLabel(riskLabels[kind]);
}

type Model = ReturnType<typeof replayModel>;

export function createBacktestReportReplay(host: HTMLElement) {
  host.classList.add('backtest-replay');
  host.innerHTML = `<div class="backtest-replay-controls">
    <button class="button" type="button" data-replay="start"></button>
    <button class="button" type="button" data-replay="previous"></button>
    <button class="button primary" type="button" data-replay="play"></button>
    <button class="button" type="button" data-replay="next"></button>
    <label><span data-replay="speed-label"></span><select data-replay="speed"><option value="1">1×</option><option value="4">4×</option><option value="16">16×</option></select></label>
    <input type="range" min="0" value="0" data-replay="scrub">
    <button class="button" type="button" data-replay="price-only" aria-pressed="false"></button>
    <button class="button" type="button" data-replay="fullscreen"></button>
  </div>
  <div class="backtest-replay-readings">
    <p class="meta" data-replay="bar"></p>
    <dl class="backtest-replay-status" data-replay="status"></dl>
  </div>
  <div class="backtest-replay-plot" data-replay="chart"></div>
  <ul class="backtest-replay-events meta" data-replay="events"></ul>`;
  const find = <T extends HTMLElement>(name: string) => host.querySelector<T>(`[data-replay="${name}"]`)!;
  const controls = {
    start: find<HTMLButtonElement>('start'), previous: find<HTMLButtonElement>('previous'),
    play: find<HTMLButtonElement>('play'), next: find<HTMLButtonElement>('next'),
  };
  const leaveScreen = bindReplayScreen(host, find('fullscreen'));
  const priceOnly = find<HTMLButtonElement>('price-only');
  const speed = find<HTMLSelectElement>('speed');
  const scrub = find<HTMLInputElement>('scrub');
  const bar = find('bar');
  const status = find('status');
  const metrics = ['position', 'equity', 'profit', 'drawdown'] as const;
  const values = metrics.map(key => {
    const item = document.createElement('div');
    const name = document.createElement('dt');
    const value = document.createElement('dd');
    value.dataset.replay = key;
    item.append(name, value);
    status.append(item);
    return { name, value, key };
  });
  const events = find('events');
  const plot = find('chart');
  let chart: ReturnType<typeof createChart> | undefined;
  let price: ISeriesApi<'Candlestick'>;
  let volume: ISeriesApi<'Histogram'>;
  let equity: ISeriesApi<'Line'> | undefined;
  let onlyPrice = false;
  let markers: ReturnType<typeof createSeriesMarkers<Time>>;
  let shown: SeriesMarker<Time>[] = [];
  let tradeMarkers: ReturnType<typeof createTradeMarkers>;
  let trades: TradeFill[] = [];
  let model: Model | undefined;
  let visible = false;
  let index = 0;
  let painted = -1;
  let timer: number | undefined;
  let number: Intl.NumberFormat;
  let percent: Intl.NumberFormat;

  function initialize() {
    if (chart) return;
    const colors = chartPalette();
    const appearance = chartAppearance(colors);
    chart = createChart(plot, { ...appearance, autoSize: true, layout: { ...appearance.layout, attributionLogo: false } });
    price = chart.addSeries(CandlestickSeries, { upColor: colors.rising, downColor: colors.falling,
      wickUpColor: colors.rising, wickDownColor: colors.falling, borderVisible: false });
    volume = chart.addSeries(HistogramSeries, { priceScaleId: 'volume-overlay', priceFormat: { type: 'volume' },
      priceLineVisible: false, lastValueVisible: false });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chart.panes()[0].setStretchFactor(3);
    markers = createSeriesMarkers(price, []);
    tradeMarkers = createTradeMarkers(chart, () => price);
  }

  function syncControls() {
    const last = (model?.frames.length ?? 0) - 1;
    priceOnly.textContent = translateLabel(labels[onlyPrice ? 'showEquity' : 'priceOnly']);
    priceOnly.setAttribute('aria-pressed', String(onlyPrice));
    scrub.disabled = last < 1;
    scrub.max = String(Math.max(last, 0));
    scrub.value = String(index);
    controls.start.disabled = controls.previous.disabled = index === 0;
    controls.next.disabled = index >= last;
    controls.play.disabled = speed.disabled = last < 1;
    controls.play.textContent = translateLabel(labels[timer !== undefined ? 'pause' : index === last ? 'replay' : 'play']);
  }

  function paintStatus() {
    const frame = model?.frames[index];
    syncControls();
    status.hidden = !frame;
    if (!frame || !model) {
      bar.textContent = '';
      scrub.removeAttribute('aria-valuetext');
      events.replaceChildren();
      return;
    }
    const { candle, fills, risks } = frame;
    const stamp = new Date(candle.time * 1000).toISOString().replace('T', ' ').slice(0, model.interval >= 86400 ? 10 : 19);
    const position = [`${index + 1} / ${model.frames.length}`, `${stamp} UTC`, frame.warmup && translateLabel(labels.warmup)]
      .filter(Boolean).join(' · ');
    scrub.setAttribute('aria-valuetext', position);
    const { hasVolume } = model;
    bar.textContent = [model.name, position, ...(['open', 'high', 'low', 'close', 'volume'] as const)
      .filter(key => key !== 'volume' || hasVolume)
      .map(key => `${translateLabel(labels[key])} ${number.format(candle[key])}`)].join(' · ');
    for (const { key, value } of values) {
      const n = frame[key];
      const unit = key === 'equity' || key === 'profit' ? model.currency : '';
      value.textContent = n === undefined ? '—' : key === 'drawdown' ? percent.format(n) : [number.format(n), unit].filter(Boolean).join(' ');
      if (key === 'profit') value.className = n && n > 0 ? 'profit' : n && n < 0 ? 'loss' : '';
    }
    const lines = fills.map(fill => `${translateLabel(labels[fill.kind])} · ${fillLabel(fill)} · ${number.format(Math.abs(fill.size))} @ ${number.format(fill.price)}`);
    for (const risk of risks) {
      const distance = risk.distancePercent;
      lines.push(distance === undefined ? riskEventLabel(risk.kind)
        : `${riskEventLabel(risk.kind)} · ${number.format(distance)}% · ${number.format(risk.liquidationPrice!)}`);
    }
    events.replaceChildren(...lines.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
  }

  function showMarkers(frames: Model['frames']) {
    const colors = chartPalette();
    for (const { candle, fills, risks } of frames) {
      trades.push(...fills);
      if (risks.length) shown.push({ time: candle.time, position: 'aboveBar', color: colors.closing, shape: 'square' });
    }
    markers.setMarkers(shown);
    tradeMarkers.set(trades);
  }

  function paint() {
    paintStatus();
    if (!visible || !model?.frames.length || index === painted) return;
    initialize();
    const colors = chartPalette();
    const { hasVolume } = model;
    const volumeBar = ({ candle }: Model['frames'][number]) => ({
      time: candle.time, value: candle.volume, color: (candle.close >= candle.open ? colors.rising : colors.falling) + '75',
    });
    if (painted < 0) {
      chart!.timeScale().applyOptions({ timeVisible: model.interval < 86400, secondsVisible: model.interval < 60 });
      price.priceScale().applyOptions({ scaleMargins: { top: 0.12, bottom: hasVolume ? 0.24 : 0.1 } });
      if (!onlyPrice && !equity) {
        equity = chart!.addSeries(LineSeries, { color: colors.line, lineWidth: 2, priceLineVisible: false, title: translateLabel(labels.equity) }, 1);
      }
    }
    const frame = model.frames[index];
    if (painted >= 0 && index === painted + 1) {
      price.update(frame.candle);
      if (hasVolume) volume.update(volumeBar(frame));
      if (frame.equity !== undefined) equity?.update({ time: frame.candle.time, value: frame.equity });
      if (frame.risks.length || frame.fills.length) showMarkers([frame]);
    } else {
      const history = model.frames.slice(0, index + 1);
      price.setData(history.map(({ candle }) => candle));
      volume.setData(hasVolume ? history.map(volumeBar) : []);
      equity?.setData(history.flatMap(({ candle, equity: value }) => value === undefined ? [] : [{ time: candle.time, value }]));
      shown = [];
      trades = [];
      showMarkers(history);
    }
    painted = index;
    chart!.timeScale().setVisibleLogicalRange({ from: Math.max(0, index - 79) - 1, to: Math.max(index + 2, 10) });
  }

  function pause() {
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timer = undefined;
    syncControls();
  }

  function playNext() {
    if (!visible || document.hidden || !host.getClientRects().length || !model || index >= model.frames.length - 1) {
      pause();
      return;
    }
    timer = window.setTimeout(() => {
      index++;
      paint();
      playNext();
    }, 750 / Number(speed.value));
    syncControls();
  }

  function seek(next: number) {
    pause();
    if (!model?.frames.length) return;
    index = Math.min(model.frames.length - 1, Math.max(0, next));
    paint();
  }

  priceOnly.onclick = () => {
    onlyPrice = !onlyPrice;
    if (onlyPrice && equity) {
      chart!.removeSeries(equity);
      equity = undefined;
    }
    painted = -1;
    paint();
  };
  controls.start.onclick = () => seek(0);
  controls.previous.onclick = () => seek(index - 1);
  controls.next.onclick = () => seek(index + 1);
  function play() {
    if (timer !== undefined || !model?.frames.length) return;
    if (index === model.frames.length - 1) seek(0);
    playNext();
  }
  controls.play.onclick = () => { if (timer === undefined) play(); else pause(); };
  speed.onchange = () => {
    if (timer !== undefined) { pause(); playNext(); }
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  scrub.oninput = () => seek(scrub.valueAsNumber);

  function localize() {
    number = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 6 });
    percent = new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2 });
    for (const { name, key } of values) name.textContent = translateLabel(labels[key]);
    for (const key of ['start', 'previous', 'next'] as const) controls[key].textContent = translateLabel(labels[key]);
    find('speed-label').textContent = translateLabel(labels.speed);
    scrub.setAttribute('aria-label', translateLabel(labels.scrub));
    equity?.applyOptions({ title: translateLabel(labels.equity) });
    chart?.applyOptions({ localization: { locale: getLocale() } });
    paintStatus();
  }

  onLocaleChange(localize);
  onAppearanceChange(colors => {
    if (!chart) return;
    chart.applyOptions(chartAppearance(colors));
    price.applyOptions({ upColor: colors.rising, downColor: colors.falling, wickUpColor: colors.rising, wickDownColor: colors.falling });
    equity?.applyOptions({ color: colors.line });
    painted = -1;
    paint();
  });
  localize();

  return {
    set(dataset?: Dataset, strategy?: StrategyResult) {
      pause();
      model = dataset && strategy ? replayModel(dataset, strategy) : undefined;
      index = 0;
      painted = -1;
      if (!model?.frames.length && chart) {
        price.setData([]);
        volume.setData([]);
        equity?.setData([]);
        shown = [];
        trades = [];
        tradeMarkers.set(trades);
        markers.setMarkers(shown);
      }
      paint();
    },
    show(next: boolean) {
      visible = next;
      if (next) paint();
      else { pause(); leaveScreen(); }
    },
    play, pause,
  };
}

export function createBacktestReplayDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'backtest-replay-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'backtest-replay-title');
  dialog.innerHTML = `<header><div><h2 id="backtest-replay-title"></h2><p class="meta"></p></div>
    <button class="button" type="button"></button></header><section></section>`;
  document.body.append(dialog);
  const host = dialog.querySelector('section')!;
  const replay = createBacktestReportReplay(host);
  const exit = dialog.querySelector('button')!;
  exit.onclick = () => dialog.close();
  dialog.onclose = () => {
    replay.show(false);
    replay.set();
  };
  return (dataset: Dataset, strategy: StrategyResult, description: string, autoplay = false) => {
    if (dialog.open || !dataset.candles.length) return;
    dialog.querySelector('h2')!.textContent = translateLabel(labels.title);
    dialog.querySelector('p')!.textContent = description;
    exit.textContent = translateLabel(labels.leave);
    replay.set(dataset, strategy);
    dialog.showModal();
    replay.show(true);
    if (autoplay) replay.play();
    host.querySelector<HTMLButtonElement>('[data-replay="play"]')!.focus({ preventScroll: true });
  };
}
