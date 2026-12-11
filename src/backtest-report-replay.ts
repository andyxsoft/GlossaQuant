import { CandlestickSeries, LineSeries, createChart, createSeriesMarkers, type ISeriesApi, type SeriesMarker, type Time } from 'lightweight-charts';
import type { Dataset } from './data';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import type { BacktestRiskEvent, StrategyResult } from './pine';
import { chartAppearance, chartPalette, onAppearanceChange } from './theme';

const labels = {
  start: ['回到首根', 'First bar'], previous: ['上一根', 'Previous bar'], next: ['下一根', 'Next bar'],
  play: ['播放', 'Play'], pause: ['暂停', 'Pause'], speed: ['速度', 'Speed'], position: ['持仓', 'Position'],
  scrub: ['回放进度', 'Replay position'], equity: ['收盘净值', 'Closing equity'], entry: ['入场', 'Entry'], exit: ['出场', 'Exit'],
  drawdown: ['当前收盘回撤', 'Current closing drawdown'],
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

type Fill = { kind: 'entry' | 'exit'; time: number; price: number; size: number };
type Model = ReturnType<typeof replayModel>;

function replayModel(dataset: Dataset, strategy: StrategyResult) {
  const end = strategy.scoringWindow?.through ?? Infinity;
  const candles = dataset.candles.filter(({ time }) => time <= end);
  const fills = new Map<number, Fill[]>();
  function addFill(fill: Fill) {
    const group = fills.get(fill.time);
    if (group) group.push(fill);
    else fills.set(fill.time, [fill]);
  }

  for (const trade of [...strategy.closedTrades, ...strategy.openTrades]) {
    addFill({ kind: 'entry', time: trade.entryTime, price: trade.entryPrice, size: trade.size });
  }
  for (const trade of strategy.closedTrades) {
    addFill({ kind: 'exit', time: trade.exitTime, price: trade.exitPrice, size: -trade.size });
  }
  const risks = new Map<number, BacktestRiskEvent[]>();
  for (const event of strategy.riskEvents ?? []) {
    const group = risks.get(event.time);
    if (group) group.push(event);
    else risks.set(event.time, [event]);
  }

  const equity = new Map(strategy.equity.map(({ time, value }) => [time, value]));
  let position = 0;
  let peak = strategy.initialCapital;
  return { interval: dataset.interval, currency: strategy.currency, frames: candles.map(candle => {
    const moves = fills.get(candle.time) ?? [];
    for (const { size } of moves) position += size;
    const value = equity.get(candle.time) ?? (candle.time < (strategy.scoringWindow?.from ?? -Infinity) ? strategy.initialCapital : undefined);
    if (value !== undefined) peak = Math.max(peak, value);
    const drawdown = value === undefined || peak <= 0 ? undefined : 1 - value / peak;
    return { candle, position, value, drawdown, fills: moves, risks: risks.get(candle.time) ?? [] };
  }) };
}

export function createBacktestReportReplay(host: HTMLElement) {
  host.innerHTML = `<div class="backtest-replay-controls">
    <button class="button" type="button" data-replay="start"></button>
    <button class="button" type="button" data-replay="previous"></button>
    <button class="button primary" type="button" data-replay="play"></button>
    <button class="button" type="button" data-replay="next"></button>
    <label><span data-replay="speed-label"></span><select data-replay="speed"><option value="1">1×</option><option value="4">4×</option><option value="16">16×</option></select></label>
    <input type="range" min="0" value="0" data-replay="scrub">
  </div>
  <p class="meta backtest-replay-status" data-replay="status"></p>
  <div class="backtest-replay-plot" data-replay="chart"></div>
  <ul class="backtest-replay-events meta" data-replay="events"></ul>`;
  const find = <T extends HTMLElement>(name: string) => host.querySelector<T>(`[data-replay="${name}"]`)!;
  const controls = {
    start: find<HTMLButtonElement>('start'), previous: find<HTMLButtonElement>('previous'),
    play: find<HTMLButtonElement>('play'), next: find<HTMLButtonElement>('next'),
  };
  const speed = find<HTMLSelectElement>('speed');
  const scrub = find<HTMLInputElement>('scrub');
  const status = find('status');
  const events = find('events');
  const plot = find('chart');
  let chart: ReturnType<typeof createChart> | undefined;
  let price: ISeriesApi<'Candlestick'>;
  let equity: ISeriesApi<'Line'>;
  let markers: ReturnType<typeof createSeriesMarkers<Time>>;
  let shown: SeriesMarker<Time>[] = [];
  let model: Model | undefined;
  let visible = false;
  let index = 0;
  let painted = -1;
  let timer: number | undefined;

  function initialize() {
    if (chart) return;
    const colors = chartPalette();
    const appearance = chartAppearance(colors);
    chart = createChart(plot, { ...appearance, autoSize: true, layout: { ...appearance.layout, attributionLogo: false } });
    price = chart.addSeries(CandlestickSeries, { upColor: colors.rising, downColor: colors.falling,
      wickUpColor: colors.rising, wickDownColor: colors.falling, borderVisible: false });
    equity = chart.addSeries(LineSeries, { color: colors.line, lineWidth: 2, priceLineVisible: false }, 1);
    markers = createSeriesMarkers(price, []);
  }

  function syncControls() {
    const last = (model?.frames.length ?? 0) - 1;
    scrub.disabled = last < 1;
    scrub.max = String(Math.max(last, 0));
    scrub.value = String(index);
    controls.start.disabled = controls.previous.disabled = index === 0;
    controls.next.disabled = index >= last;
    controls.play.disabled = index >= last && timer === undefined;
    controls.play.textContent = translateLabel(labels[timer === undefined ? 'play' : 'pause']);
  }

  function paintStatus() {
    const frame = model?.frames[index];
    syncControls();
    if (!frame || !model) {
      status.textContent = '';
      events.replaceChildren();
      return;
    }
    const number = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 6 });
    const percent = new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2 });
    const { candle, value, drawdown, position, fills, risks } = frame;
    const stamp = new Date(candle.time * 1000).toISOString().replace('T', ' ').slice(0, model.interval >= 86400 ? 10 : 19);
    status.textContent = [
      `${index + 1} / ${model.frames.length}`, `${stamp} UTC`,
      `${translateLabel(labels.equity)} ${value === undefined ? '—' : number.format(value)} ${model.currency}`,
      `${translateLabel(labels.drawdown)} ${drawdown === undefined ? '—' : percent.format(drawdown)}`,
      `${translateLabel(labels.position)} ${number.format(position)}`,
    ].join(' · ');
    scrub.setAttribute('aria-valuetext', status.textContent);
    const lines = fills.map(fill => `${translateLabel(labels[fill.kind])} · ${number.format(fill.size)} @ ${number.format(fill.price)}`);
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
      if (fills.some(fill => fill.kind === 'entry')) shown.push({ time: candle.time, position: 'belowBar', color: colors.rising, shape: 'arrowUp' });
      if (fills.some(fill => fill.kind === 'exit')) shown.push({ time: candle.time, position: 'aboveBar', color: colors.falling, shape: 'circle' });
      if (risks.length) shown.push({ time: candle.time, position: 'aboveBar', color: colors.closing, shape: 'square' });
    }
    markers.setMarkers(shown);
  }

  function paint() {
    paintStatus();
    if (!visible || !model?.frames.length || index === painted) return;
    initialize();
    chart!.timeScale().applyOptions({ timeVisible: model.interval < 86400, secondsVisible: model.interval < 60 });
    const frame = model.frames[index];
    if (painted >= 0 && index === painted + 1) {
      price.update(frame.candle);
      if (frame.value !== undefined) equity.update({ time: frame.candle.time, value: frame.value });
      if (frame.risks.length || frame.fills.length) showMarkers([frame]);
    } else {
      const history = model.frames.slice(0, index + 1);
      price.setData(history.map(({ candle }) => candle));
      equity.setData(history.flatMap(({ candle, value }) => value === undefined ? [] : [{ time: candle.time, value }]));
      shown = [];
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
    if (!visible || !host.getClientRects().length || !model || index >= model.frames.length - 1) {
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

  controls.start.onclick = () => seek(0);
  controls.previous.onclick = () => seek(index - 1);
  controls.next.onclick = () => seek(index + 1);
  controls.play.onclick = () => { if (timer === undefined) playNext(); else pause(); };
  scrub.oninput = () => seek(scrub.valueAsNumber);

  function localize() {
    for (const key of ['start', 'previous', 'next'] as const) controls[key].textContent = translateLabel(labels[key]);
    find('speed-label').textContent = translateLabel(labels.speed);
    scrub.setAttribute('aria-label', translateLabel(labels.scrub));
    chart?.applyOptions({ localization: { locale: getLocale() } });
    paintStatus();
  }

  onLocaleChange(localize);
  onAppearanceChange(colors => {
    if (!chart) return;
    chart.applyOptions(chartAppearance(colors));
    price.applyOptions({ upColor: colors.rising, downColor: colors.falling, wickUpColor: colors.rising, wickDownColor: colors.falling });
    equity.applyOptions({ color: colors.line });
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
      paint();
    },
    show(next: boolean) {
      visible = next;
      if (next) paint();
      else pause();
    },
    pause,
  };
}
