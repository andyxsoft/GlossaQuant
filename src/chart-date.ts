import './chart-date.css';
import { chartLocalTime, chartTimeLabel, chartTimeValue, utcClock, type ChartClock } from './exchange-time';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';

export type ChartDateMode = 'goto' | 'replay';

export interface ChartDateRequest {
  mode: ChartDateMode;
  time: number;
  intraday: boolean;
  clock?: ChartClock;
  signal: AbortSignal;
}

export interface ChartDateResult {
  time: number;
  boundary?: 'before' | 'after';
  warning?: string;
}

export interface ChartDateRangeRequest {
  fromDate: string;
  throughDate: string;
  start: number;
  endExclusive: number;
  intraday: boolean;
  clock?: ChartClock;
  signal: AbortSignal;
}

export interface ChartDateRangeResult {
  /** Inclusive first and last trading-date labels, expressed as UTC date seconds. */
  from: number;
  through: number;
  /** A weekly or monthly candle can overlap a date after its label. */
  coarse?: boolean;
  warning?: string;
}

type ResolveDate = (request: ChartDateRequest) => ChartDateResult | Promise<ChartDateResult>;

export interface ChartDateOptions {
  mode: ChartDateMode;
  time: number;
  intraday: boolean;
  clock?: ChartClock;
  symbol?: string;
  opener?: HTMLElement;
  resolve?: ResolveDate;
  announce?: (message: string) => void;
  range?: {
    /** Default trading dates, expressed as UTC date-label seconds. */
    from?: number;
    through?: number;
    clock?: ChartClock;
    initial?: boolean;
    resolve(request: ChartDateRangeRequest): ChartDateRangeResult | Promise<ChartDateRangeResult>;
  };
}

type DateTab = 'single' | 'range';

interface DateSession {
  options: ChartDateOptions;
  opener: HTMLElement | null;
  tab: DateTab;
  pending?: AbortController;
  completed: boolean;
}

const rangeCopy = {
  modes: ['定位方式', 'Navigation mode'], single: ['单个日期', 'Single date'], range: ['自定义区间', 'Custom range'],
  from: ['起始日期', 'From'], through: ['结束日期', 'Through'], show: ['显示区间', 'Show range'],
  session: ['含首尾交易日 · {zone}', 'Includes both trading dates · {zone}'],
  labels: ['按图表的交易日标签，含首尾日期。', 'Uses the chart’s trading-date labels and includes both dates.'],
  invalid: ['请输入有效的日期。', 'Enter a valid date.'],
  reversed: ['结束日期应等于或晚于起始日期。', 'The last date must be on or after the first date.'],
  pending: ['正在查找区间行情…', 'Loading bars for this range…'],
  noBars: ['所选区间没有可用的 K 线。', 'There are no available bars in this range.'],
  shown: ['已显示 {from} 至 {through}。', 'Showing {from} through {through}.'],
  adjusted: ['已显示可用行情 {from} 至 {through}。', 'Showing available bars from {from} through {through}.'],
} as const;

function rangeText(key: keyof typeof rangeCopy, values: Record<string, string> = {}) {
  return translateLabel(rangeCopy[key], undefined, values);
}

function dateTimeValue(time: number, intraday: boolean, clock: ChartClock = utcClock): string {
  return intraday ? chartTimeValue(time, clock).slice(0, 16) : chartTimeValue(time, utcClock).slice(0, 10);
}

export function parseChartDate(value: string, intraday: boolean, clock: ChartClock = utcClock): number | undefined {
  return intraday ? chartLocalTime(value, clock) : chartLocalTime(`${value}T00:00`, utcClock);
}

function describeAnchor(request: ChartDateRequest, result: ChartDateResult): { text: string; adjusted: boolean } {
  const { intraday, clock = utcClock } = request;
  const requested = dateTimeValue(request.time, intraday, clock);
  const actual = dateTimeValue(result.time, intraday, clock);
  const displayed = intraday ? chartTimeLabel(result.time, clock, result.time % 60 !== 0) : actual;
  const anchor = request.mode === 'replay' ? `已从 ${displayed} 开始回放。` : `已跳转到 ${displayed}。`;
  if (result.boundary === 'before') return { text: `所选时间早于可用行情。${anchor}`, adjusted: true };
  if (result.boundary === 'after' || (intraday ? result.time < request.time : actual < requested)) {
    return { text: `所选时间晚于可用行情。${anchor}`, adjusted: true };
  }
  if (actual !== requested || (request.intraday && result.time !== request.time)) {
    return { text: `所选时间没有 K 线，已选择下一根。${anchor}`, adjusted: true };
  }
  return { text: anchor, adjusted: false };
}

function rangeClock(options: ChartDateOptions): ChartClock {
  return options.intraday ? options.range?.clock ?? options.clock ?? utcClock : utcClock;
}

function withWarning(text: string, warning?: string) {
  const detail = warning?.trim();
  return detail ? `${text} · ${t(detail)}` : text;
}

export function createChartDateDialog(
  resolve: ResolveDate,
  announce?: (message: string) => void,
) {
  const dialog = document.createElement('dialog');
  dialog.className = 'chart-date-dialog';
  dialog.setAttribute('aria-labelledby', 'chart-date-title');
  dialog.innerHTML = `
    <form class="chart-date-form" novalidate>
      <header class="chart-date-header">
        <div>
          <h2 id="chart-date-title"></h2>
          <p class="chart-date-symbol" hidden></p>
        </div>
        <button class="button subtle chart-date-close" type="button" aria-label="关闭日期选择">×</button>
      </header>
      <div class="chart-date-tabs" role="tablist" hidden>
        <button id="chart-date-tab-single" type="button" role="tab" data-chart-date-tab="single" aria-controls="chart-date-single"></button>
        <button id="chart-date-tab-range" type="button" role="tab" data-chart-date-tab="range" aria-controls="chart-date-range"></button>
      </div>
      <div id="chart-date-single" class="chart-date-fields">
        <label class="chart-date-label" for="chart-date-value"></label>
        <input id="chart-date-value" type="date" step="60" required aria-describedby="chart-date-status">
      </div>
      <div id="chart-date-range" class="chart-date-fields" role="tabpanel" aria-labelledby="chart-date-tab-range" hidden>
        <div class="chart-date-ends">
          <label><span data-date-range-label="from"></span><input id="chart-date-range-from" type="date" required aria-describedby="chart-date-range-clock chart-date-status"></label>
          <label><span data-date-range-label="through"></span><input id="chart-date-range-through" type="date" required aria-describedby="chart-date-range-clock chart-date-status"></label>
        </div>
        <p id="chart-date-range-clock" class="chart-date-range-clock"></p>
      </div>
      <p class="chart-date-status" id="chart-date-status" role="status" hidden></p>
      <div class="chart-date-actions">
        <button class="button subtle chart-date-cancel" type="button">取消</button>
        <button class="button primary" type="submit"></button>
      </div>
    </form>
  `;
  document.body.append(dialog);

  const form = dialog.querySelector('form')!;
  const title = form.querySelector('h2')!;
  const symbol = form.querySelector('.chart-date-symbol') as HTMLParagraphElement;
  const label = form.querySelector('.chart-date-label')!;
  const input = form.querySelector<HTMLInputElement>('#chart-date-value')!;
  const tablist = form.querySelector<HTMLElement>('.chart-date-tabs')!;
  const tabs = {
    single: form.querySelector<HTMLButtonElement>('#chart-date-tab-single')!,
    range: form.querySelector<HTMLButtonElement>('#chart-date-tab-range')!,
  };
  const singlePanel = form.querySelector<HTMLElement>('#chart-date-single')!;
  const rangePanel = form.querySelector<HTMLElement>('#chart-date-range')!;
  const from = form.querySelector<HTMLInputElement>('#chart-date-range-from')!;
  const through = form.querySelector<HTMLInputElement>('#chart-date-range-through')!;
  const rangeHelp = form.querySelector<HTMLElement>('#chart-date-range-clock')!;
  const status = form.querySelector('.chart-date-status') as HTMLParagraphElement;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const cancel = form.querySelector<HTMLButtonElement>('.chart-date-cancel')!;
  let session: DateSession | undefined;

  function action(current: DateSession): string {
    if (current.tab === 'range') return rangeText('show');
    return current.options.mode === 'replay' ? '开始回放' : '跳转';
  }

  function setStatus(text: string, error = false, invalid: readonly HTMLInputElement[] = []) {
    status.dataset.error = String(error);
    status.hidden = !text;
    status.textContent = text;
    for (const field of [input, from, through]) field.setAttribute('aria-invalid', String(invalid.includes(field)));
  }

  function localizeTabs() {
    tablist.setAttribute('aria-label', rangeText('modes'));
    tabs.single.textContent = rangeText('single');
    tabs.range.textContent = rangeText('range');
    for (const element of form.querySelectorAll<HTMLElement>('[data-date-range-label]')) {
      element.textContent = rangeText(element.dataset.dateRangeLabel as 'from' | 'through');
    }
    if (session) {
      rangeHelp.textContent = session.options.intraday
        ? rangeText('session', { zone: t(rangeClock(session.options).label) }) : rangeText('labels');
      if (!session.completed) submit.textContent = action(session);
    }
  }

  function renderTab(current: DateSession) {
    const hasRange = current.options.mode === 'goto' && Boolean(current.options.range);
    tablist.hidden = !hasRange;
    if (hasRange) {
      singlePanel.setAttribute('role', 'tabpanel');
      singlePanel.setAttribute('aria-labelledby', tabs.single.id);
    } else {
      singlePanel.removeAttribute('role');
      singlePanel.removeAttribute('aria-labelledby');
    }
    singlePanel.hidden = current.tab !== 'single';
    rangePanel.hidden = current.tab !== 'range';
    for (const key of ['single', 'range'] as const) {
      tabs[key].tabIndex = key === current.tab ? 0 : -1;
      tabs[key].setAttribute('aria-selected', String(key === current.tab));
    }
    localizeTabs();
  }

  function selectTab(key: DateTab) {
    if (!session || session.pending || session.completed || tablist.hidden || key === session.tab) return;
    session.tab = key;
    setStatus('');
    renderTab(session);
  }

  function setPending(pending: boolean) {
    for (const control of [input, from, through, tabs.single, tabs.range, submit]) control.disabled = pending;
  }

  function readRange(options: ChartDateOptions): Omit<ChartDateRangeRequest, 'signal'> | undefined {
    const fromDay = parseChartDate(from.value, false);
    const throughDay = parseChartDate(through.value, false);
    if (fromDay === undefined || throughDay === undefined) {
      const invalid = fromDay === undefined ? from : through;
      setStatus(rangeText('invalid'), true, [invalid]);
      invalid.focus();
      return;
    }
    if (throughDay < fromDay) {
      setStatus(rangeText('reversed'), true, [through]);
      through.focus();
      return;
    }
    const clock = rangeClock(options);
    // Advance the UTC calendar label first, then resolve the next local midnight.
    // That preserves a full local day when a clock advances or falls back.
    const nextDay = dateTimeValue(throughDay + 86_400, false);
    const start = chartLocalTime(`${from.value}T00:00`, clock);
    const endExclusive = chartLocalTime(`${nextDay}T00:00`, clock);
    if (start === undefined || endExclusive === undefined || start >= endExclusive) {
      setStatus(rangeText('invalid'), true, [from, through]);
      through.focus();
      return;
    }
    return { fromDate: from.value, throughDate: through.value, start, endExclusive, intraday: options.intraday, clock };
  }

  function describeRange(request: Omit<ChartDateRangeRequest, 'signal'>, result: ChartDateRangeResult) {
    const from = dateTimeValue(result.from, false);
    const through = dateTimeValue(result.through, false);
    if (!from || !through || from > through || (!result.coarse && from < request.fromDate) || through > request.throughDate) {
      throw new Error(rangeText('noBars'));
    }
    const adjusted = from !== request.fromDate || through !== request.throughDate;
    return { adjusted, text: withWarning(rangeText(adjusted ? 'adjusted' : 'shown', { from, through }), result.warning) };
  }

  function finishSession() {
    const closing = session;
    session = undefined;
    closing?.pending?.abort();
    if (dialog.open) dialog.close();
    const opener = closing?.opener;
    if (opener?.isConnected && !opener.closest('[hidden], [inert]') && !opener.matches(':disabled')) opener.focus();
  }

  function open(options: ChartDateOptions): boolean {
    if (dialog.open || document.querySelector('dialog[open]')) return false;
    const opener = options.opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const tab = options.mode === 'goto' && options.range?.initial ? 'range' : 'single';
    session = { options, opener, tab, completed: false };
    const replay = options.mode === 'replay';
    title.textContent = replay ? '选择回放起点' : '跳转到日期';
    symbol.textContent = options.symbol ?? '';
    symbol.hidden = !options.symbol;
    label.textContent = options.intraday
      ? t('日期和时间（{zone}）', { zone: t((options.clock ?? utcClock).label) })
      : t('日期（交易所交易日）');
    input.type = options.intraday ? 'datetime-local' : 'date';
    input.step = options.intraday ? '60' : '1';
    input.value = dateTimeValue(options.time, options.intraday, options.clock);
    const fallbackDate = chartTimeValue(options.time, rangeClock(options)).slice(0, 10);
    from.value = options.range?.from === undefined ? fallbackDate : dateTimeValue(options.range.from, false);
    through.value = options.range?.through === undefined ? fallbackDate : dateTimeValue(options.range.through, false);
    setPending(false);
    renderTab(session);
    cancel.hidden = false;
    setStatus('');
    dialog.showModal();
    (tab === 'range' ? from : input).focus();
    return true;
  }

  form.querySelector('.chart-date-close')!.addEventListener('click', finishSession);
  cancel.addEventListener('click', finishSession);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); finishSession(); });
  dialog.addEventListener('close', () => { if (!dialog.open && session) finishSession(); });
  for (const field of [input, from, through]) field.addEventListener('input', () => setStatus(''));
  for (const key of ['single', 'range'] as const) {
    tabs[key].onclick = () => selectTab(key);
    tabs[key].onkeydown = (event) => {
      const next = event.key === 'Home' ? 'single' : event.key === 'End' ? 'range'
        : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? key === 'single' ? 'range' : 'single' : undefined;
      if (!next || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
      event.preventDefault();
      selectTab(next);
      tabs[next].focus();
    };
  }
  onLocaleChange(localizeTabs);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = session;
    if (!current || current.pending) return;
    if (current.completed) { finishSession(); return; }
    const { mode, intraday, clock, range } = current.options;
    const pending = new AbortController();
    let perform: () => Promise<{ text: string; adjusted: boolean }>;
    let focus: HTMLInputElement;
    if (current.tab === 'range' && range) {
      const dates = readRange(current.options);
      if (!dates) return;
      perform = async () => describeRange(dates, await range.resolve({ ...dates, signal: pending.signal }));
      focus = from;
    } else {
      const time = parseChartDate(input.value, intraday, clock);
      if (time === undefined) {
        setStatus(intraday ? '请输入有效的日期和时间。' : '请输入有效的日期。', true, [input]);
        input.focus();
        return;
      }
      const request: ChartDateRequest = { mode, intraday, clock, time, signal: pending.signal };
      perform = async () => {
        const result = await (current.options.resolve ?? resolve)(request);
        if (!dateTimeValue(result.time, intraday, clock)) throw new Error('没有可用的 K 线。');
        const { text, adjusted } = describeAnchor(request, result);
        return { text: withWarning(text, result.warning), adjusted };
      };
      focus = input;
    }
    current.pending = pending;
    setPending(true);
    setStatus(current.tab === 'range' ? rangeText('pending') : '正在查找 K 线…');
    let statusResult: { text: string; adjusted: boolean };
    try {
      statusResult = await perform();
      if (pending.signal.aborted || session !== current) return;
    } catch (failure) {
      if (pending.signal.aborted || session !== current) return;
      const message = failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : '';
      setStatus(message || '无法定位到 K 线，请重试。', true, [focus]);
      current.pending = undefined;
      setPending(false);
      focus.focus();
      return;
    }
    current.pending = undefined;
    const { text, adjusted } = statusResult;
    if (adjusted) {
      current.completed = true;
      setStatus(text);
      submit.disabled = false;
      submit.textContent = '完成';
      cancel.hidden = true;
      submit.focus();
    } else {
      finishSession();
    }
    (current.options.announce ?? announce)?.(text);
  });

  return { open, close: finishSession };
}
