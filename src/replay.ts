import { workspaceStorage } from './workspace-storage';
import type { Candle, Dataset } from './data';
import { chartLocalTime, chartTimeLabel, chartTimeValue, exchangeClock, utcClock, type ChartClock } from './exchange-time';
import { t } from './i18n';
import { createReplayPaperView } from './replay-paper-view';

export type ReplayMode = 'idle' | 'picking' | 'replaying';
export type ReplayScope = 'primary' | 'all';

export interface ReplayFrameMeta {
  repositioned: boolean;
  source: Dataset;
}

interface ReplayOptions {
  launcher?: HTMLButtonElement;
  readSource: () => Dataset | undefined;
  readClock?: (source: Dataset) => ChartClock;
  onFrame: (frame: Dataset, meta: ReplayFrameMeta) => Promise<void>;
  onExit: () => Promise<void>;
  onCancelFrame?: () => void;
  onModeChange?: (mode: ReplayMode) => void;
  canStart?: () => boolean;
  openDatePicker?: (select: (source: Dataset, barTime: number) => boolean) => void;
}

interface ReplayPosition {
  source: Dataset;
  index: number;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}

function button(text: string, label: string, activate: () => void) {
  const item = element('button', 'button replay-button', text);
  item.type = 'button';
  item.title = label;
  item.setAttribute('aria-label', label);
  item.addEventListener('click', activate);
  return item;
}

function lowerBound(candles: readonly Candle[], time: number) {
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (candles[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

function prefix({ source, index }: ReplayPosition): Dataset {
  return { ...source, candles: source.candles.slice(0, index + 1).map((bar) => ({ ...bar })) };
}

function utc(time: number) {
  return new Date(time * 1000).toISOString();
}

export function createReplayPanel(host: HTMLElement, options: ReplayOptions) {
  const launcher = options.launcher ?? button('K 线回放', '开始 K 线回放', toggleReplay);
  if (options.launcher) launcher.addEventListener('click', toggleReplay);
  else {
    launcher.classList.add('replay-launcher');
    host.append(launcher);
  }

  if (host.id) launcher.setAttribute('aria-controls', host.id);
  const panel = element('div', 'replay-panel');
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', 'K 线回放控制');
  const title = element('strong', 'replay-title', 'K 线回放');
  const scope = element('select', 'replay-scope');
  scope.setAttribute('aria-label', '回放范围');
  scope.append(new Option('所有图表', 'all'), new Option('仅主图', 'primary'));
  const scopePreference = 'local-indicator-workbench.replay-scope.v1';
  try { if (workspaceStorage.getItem(scopePreference) === 'primary') scope.value = 'primary'; }
  catch { /* Use the default while storage is unavailable. */ }
  scope.addEventListener('change', () => {
    try { workspaceStorage.setItem(scopePreference, scope.value); }
    catch { /* Keep the selected scope for this session. */ }
  });
  const transport = element('div', 'replay-transport');
  transport.setAttribute('role', 'group');
  transport.setAttribute('aria-label', '回放播放控制');
  const previous = button('‹', '上一根 K 线', () => step(-1));
  const play = button('播放', '播放回放', togglePlayback);
  const next = button('›', '下一根 K 线', () => step(1));
  const speed = element('select', 'replay-speed');
  speed.setAttribute('aria-label', '回放速度');
  for (const multiplier of [0.5, 1, 2, 4, 8]) {
    const choice = element('option', '', `${multiplier}×`);
    choice.value = String(multiplier);
    speed.append(choice);
  }
  speed.value = '1';
  speed.addEventListener('change', () => {
    stopTimer();
    schedule();
  });
  transport.append(previous, play, next, speed);

  const progressGroup = element('div', 'replay-progress-group');
  const progress = element('progress', 'replay-progress');
  progress.setAttribute('aria-label', '已确认 K 线样本回放进度');
  const counter = element('span', 'replay-counter');
  const currentTime = element('time', 'replay-time');
  progressGroup.append(progress, counter, currentTime);

  const routes = element('div', 'replay-routes');
  const repick = button('重选起点', '在图表上重选回放起点', beginPicking);
  const cancelPick = button('取消选点', '取消选择回放起点', cancelPicking);
  const dateButton = button('按日期', '按日期选择回放起点', chooseDate);
  const exitButton = button('退出回放', '退出 K 线回放', () => { void exit(); });
  routes.append(repick, cancelPick, dateButton, exitButton);

  const dateForm = element('form', 'replay-date-form');
  const dateLabel = element('label', 'replay-date-label');
  const dateCaption = document.createTextNode('');
  const dateInput = element('input', 'replay-date');
  dateInput.required = true;
  dateLabel.append(dateCaption, dateInput);
  const dateSubmit = element('button', 'button replay-button', '开始');
  dateSubmit.type = 'submit';
  dateForm.append(dateLabel, dateSubmit);
  dateForm.hidden = true;
  dateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = position?.source ?? options.readSource();
    if (!data || !dateInput.value) return;
    const time = dateInput.type === 'date'
      ? chartLocalTime(`${dateInput.value}T00:00`, utcClock)
      : chartLocalTime(dateInput.value, readClock(data));
    if (time === undefined) return;
    const index = lowerBound(data.candles, time);
    if (index >= data.candles.length) {
      notice = '此时间之后没有已确认 K 线。';
      render();
      return;
    }
    pick(data.candles[index].time, data);
  });

  const status = element('p', 'replay-status');
  status.setAttribute('role', 'status');
  const body = element('div', 'replay-controls');
  body.append(title, scope, transport, progressGroup, routes);
  const paper = createReplayPaperView(render);
  panel.append(body, dateForm, status, paper.panel);
  host.classList.add('replay-host');
  host.append(panel);

  let mode: ReplayMode = 'idle';
  let position: ReplayPosition | undefined;
  let pending: ReplayPosition | undefined;
  let frameWork: Promise<void> | undefined;
  let exitWork: Promise<void> | undefined;
  let playing = false;
  let timer: number | undefined;
  let notice = '';
  let mustRestore = false;
  let pickRequest = 0;
  let hasPeers = false;

  function available() {
    return (options.canStart?.() ?? true) && (Boolean(options.openDatePicker) || Boolean(options.readSource()?.candles.length));
  }

  function readClock(source: Dataset): ChartClock {
    return options.readClock?.(source) ?? exchangeClock(source);
  }

  function render() {
    const active = mode !== 'idle' || Boolean(exitWork);
    const atEnd = Boolean(position && position.index === position.source.candles.length - 1);
    const blocked = Boolean(frameWork || exitWork);
    const hasTrades = paper.hasActivity();
    panel.hidden = !active;
    if (options.launcher) host.hidden = !active;
    else launcher.hidden = active;
    launcher.disabled = Boolean(exitWork) || (!active && !available());
    launcher.title = active ? '退出回放' : '开始 K 线回放';
    launcher.setAttribute('aria-expanded', String(active));
    panel.dataset.mode = mode;
    panel.setAttribute('aria-busy', String(blocked));
    scope.hidden = !hasPeers;
    scope.disabled = blocked || mode !== 'picking' || mustRestore;
    transport.hidden = progressGroup.hidden = !position;
    previous.disabled = blocked || hasTrades || mode !== 'replaying' || !position || position.index === 0;
    next.disabled = blocked || mode !== 'replaying' || !position || atEnd;
    play.disabled = mode !== 'replaying' || !position || Boolean(exitWork) || (!playing && (blocked || atEnd));
    play.textContent = playing ? '暂停' : '播放';
    play.setAttribute('aria-label', playing ? '暂停回放' : '播放回放');
    speed.disabled = Boolean(exitWork);
    repick.hidden = mode !== 'replaying';
    repick.disabled = blocked || hasTrades;
    cancelPick.hidden = mode !== 'picking' || !position;
    cancelPick.disabled = blocked;
    dateButton.disabled = blocked || hasTrades;
    exitButton.textContent = mustRestore ? '退出回放' : '取消';
    exitButton.disabled = Boolean(exitWork);
    dateInput.disabled = dateSubmit.disabled = blocked;
    if (position) {
      const { source, index } = position;
      progress.max = source.candles.length;
      progress.value = index + 1;
      counter.textContent = `${index + 1} / ${source.candles.length} 根`;
      const time = source.candles[index].time;
      const iso = utc(time);
      currentTime.dateTime = iso;
      currentTime.textContent = source.interval >= 86400 ? iso.slice(0, 10) : chartTimeLabel(time, readClock(source));
    }
    const message = notice || (exitWork ? '正在恢复工作图表…'
      : mode === 'picking' ? '在图表上点击已确认 K 线，或按日期选择起点。'
        : frameWork && !position ? '正在显示回放起点…' : atEnd ? '已到样本末尾。' : '');
    if (message !== status.textContent) status.textContent = message;
    status.hidden = !message;
    const frame = position;
    paper.update(frame ? {
      bar: frame.source.candles[frame.index], hasNext: !atEnd, locked: blocked || mode !== 'replaying' || playing,
      timeLabel: (time) => frame.source.interval >= 86400 ? utc(time).slice(0, 10) : chartTimeLabel(time, readClock(frame.source)),
    } : undefined);
  }

  function transition(nextMode: ReplayMode) {
    const changed = mode !== nextMode;
    mode = nextMode;
    render();
    if (changed) options.onModeChange?.(mode);
  }

  function stopTimer() {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  }

  function pausePlayback() {
    playing = false;
    stopTimer();
  }

  function schedule() {
    if (!playing || timer !== undefined || frameWork || exitWork || mode !== 'replaying'
      || !position || position.index >= position.source.candles.length - 1) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (playing && !frameWork && !exitWork && position) {
        showFrame({ ...position, index: position.index + 1 }, false);
      }
    }, 1000 / Number(speed.value));
  }

  function togglePlayback() {
    if (playing) pausePlayback();
    else if (mode === 'replaying' && position && !frameWork && !exitWork && position.index < position.source.candles.length - 1) {
      notice = '';
      playing = true;
      schedule();
    }
    render();
  }

  function step(delta: number) {
    if (mode !== 'replaying' || !position || frameWork || exitWork || (delta < 0 && paper.hasActivity())) return;
    pausePlayback();
    const index = position.index + delta;
    if (index < 0 || index >= position.source.candles.length) return;
    showFrame({ ...position, index }, false);
  }

  function showFrame(frame: ReplayPosition, repositioned: boolean) {
    const previousPosition = position;
    pending = frame;
    notice = '';
    dateForm.hidden = true;
    frameWork = Promise.resolve().then(async () => {
      if (exitWork) return;
      try {
        mustRestore = true;
        await options.onFrame(prefix(frame), { repositioned, source: frame.source });
        if (!exitWork && previousPosition && frame.index === previousPosition.index + 1
          && frame.source === previousPosition.source) paper.advance(frame.source.candles[frame.index]);
        position = frame;
      } catch {
        pausePlayback();
        if (exitWork) return;
        if (previousPosition) {
          try {
            await options.onFrame(prefix(previousPosition), { repositioned: false, source: previousPosition.source });
            notice = '回放出错，已停在上一根成功显示的 K 线。';
            return;
          } catch { /* Restore the work chart if the previous replay frame also fails. */ }
        }
        if (exitWork) return;
        try {
          await options.onExit();
          mustRestore = false;
          position = undefined;
          pending = undefined;
          paper.clear();
          notice = '无法显示该起点，请重新选择 K 线。';
          if (!exitWork) transition('picking');
        } catch {
          notice = '图表恢复失败，请点击「退出回放」重试。';
        }
      }
    }).finally(() => {
      frameWork = undefined;
      pending = undefined;
      if (!exitWork) {
        if (position && position.index === position.source.candles.length - 1) pausePlayback();
        render();
        schedule();
      }
    });
    transition('replaying');
  }

  function start() {
    if (mode !== 'idle' || exitWork || !available()) return false;
    pickRequest++;
    notice = '';
    transition('picking');
    dateButton.focus({ preventScroll: true });
    return true;
  }

  function toggleReplay() {
    if (mode === 'idle') start();
    else void exit();
  }

  function beginPicking() {
    if (frameWork || exitWork || mode === 'idle' || paper.hasActivity()) return;
    pickRequest++;
    pausePlayback();
    notice = '';
    transition('picking');
  }

  function cancelPicking() {
    if (mode !== 'picking' || frameWork || exitWork) return;
    pickRequest++;
    dateForm.hidden = true;
    notice = '';
    if (position) {
      transition('replaying');
      repick.focus({ preventScroll: true });
    } else {
      void exit();
    }
  }

  function chooseDate() {
    if (frameWork || exitWork || paper.hasActivity()) return;
    beginPicking();
    if (options.openDatePicker) {
      const request = pickRequest;
      options.openDatePicker((source, time) => request === pickRequest && pick(time, source));
      return;
    }
    const data = position?.source ?? options.readSource();
    if (!data?.candles.length) {
      notice = '当前没有已确认 K 线。';
      render();
      return;
    }
    const calendarDate = data.interval >= 86400;
    const clock = calendarDate ? utcClock : readClock(data);
    dateInput.type = calendarDate ? 'date' : 'datetime-local';
    const length = calendarDate ? 10 : 16;
    dateCaption.textContent = calendarDate ? t('起点（交易所交易日）') : t('起点（{zone}）', { zone: t(clock.label) });
    dateInput.min = chartTimeValue(data.candles[0].time, clock).slice(0, length);
    dateInput.max = chartTimeValue(data.candles[data.candles.length - 1].time, clock).slice(0, length);
    dateInput.value = chartTimeValue(data.candles[position?.index ?? 0].time, clock).slice(0, length);
    dateForm.hidden = false;
    dateInput.focus();
  }

  async function openDate() {
    if (mode === 'idle' || exitWork || paper.hasActivity()) return;
    pausePlayback();
    render();
    await frameWork;
    if (!exitWork) chooseDate();
  }

  function startWith(source: Dataset, time: number) {
    if (frameWork || exitWork || paper.hasActivity() || (mode === 'idle' && !(options.canStart?.() ?? true))) return false;
    const index = lowerBound(source.candles, time);
    if (!Number.isFinite(time) || source.candles[index]?.time !== time) {
      notice = '请选择样本中的已确认 K 线。';
      render();
      return false;
    }
    pausePlayback();
    pickRequest++;
    const snapshot = source === position?.source
      ? source
      : { ...source, candles: source.candles.map((bar) => ({ ...bar })) };
    showFrame({ source: snapshot, index }, true);
    return true;
  }

  function pick(time: number, sourceOverride?: Dataset) {
    if (mode !== 'picking' || frameWork || exitWork) return false;
    const source = sourceOverride ?? position?.source ?? options.readSource();
    if (!source) {
      notice = '当前没有已确认 K 线。';
      render();
      return false;
    }
    return startWith(source, time);
  }

  function exit() {
    if (exitWork) return exitWork;
    if (mode === 'idle') return Promise.resolve();
    pausePlayback();
    options.onCancelFrame?.();
    pickRequest++;
    notice = '';
    dateForm.hidden = true;
    let restored = false;
    exitWork = Promise.resolve().then(async () => {
      await frameWork;
      if (mustRestore) await options.onExit();
      mustRestore = false;
      position = undefined;
      paper.clear();
      restored = true;
    }).catch(() => {
      notice = '无法恢复工作图表，请重试退出。';
    }).finally(() => {
      exitWork = undefined;
      if (restored) {
        transition('idle');
        launcher.focus({ preventScroll: true });
      } else render();
    });
    render();
    return exitWork;
  }

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (mode === 'picking') {
      event.preventDefault();
      cancelPicking();
    } else if (playing) {
      event.preventDefault();
      pausePlayback();
      render();
    }
  });

  render();
  return {
    start,
    startWith,
    pick,
    openDate,
    exit,
    refresh: render,
    setHasPeers(value: boolean) { hasPeers = value; render(); },
    scope: (): ReplayScope => hasPeers && scope.value === 'all' ? 'all' : 'primary',
    isPicking: () => mode === 'picking',
    isActive: () => mode !== 'idle' || Boolean(exitWork),
    isReplaying: () => Boolean(position || pending || mustRestore),
  };
}
