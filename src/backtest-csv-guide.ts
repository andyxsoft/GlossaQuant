import { onLocaleChange, translateLabel } from './i18n';

const copy = {
  title: ['CSV 格式说明', 'CSV format guide'], close: ['关闭', 'Close'],
  columns: ['标准列', 'Standard columns'],
  required: ['每行代表一根 K 线。时间、开盘、最高、最低、收盘必填。批量导入应提供 symbol 和 timeframe。volume 可选，提供这列时同一组应填写成交量。',
    'Each row is one candle. Time and OHLC are required. Include symbol and timeframe for batches. Volume is optional, but values must be present throughout a series when the column is used.'],
  times: ['时间与状态', 'Timestamps and bar status'],
  clock: ['日线及更长周期用交易日标签 trading_date。分钟和小时线用 ISO 8601 时间，带 UTC 偏移，或指明时区。用 bar_open 或 bar_close 标明文件记录的是开盘还是收盘。标记 provisional 的行先排除。',
    'Use trading_date labels for daily and higher intervals. For intraday candles use ISO 8601 with an offset or specify the timezone. Declare whether time is bar_open or bar_close. Rows marked provisional are excluded.'],
  directory: ['目录刷新和 SQLite', 'Directory refresh and SQLite'],
  files: ['在「设置 → 数据接入 → 本地数据接入」填入目录和刷新间隔。依股票代码命名，例如 AAPL.US.csv，每个文件使用一个固定周期，数据更新后写完整行，并以换行结束。',
    'Set a directory and refresh interval in Settings → Data Sources → Local Data Sources. Name files by ticker, for example AAPL.US.csv. Use one interval per file and terminate each complete row with a newline.'],
  changes: ['工作台按标的、周期和时间核对价量，更新 SQLite，显示新增、修订和未变根数。重复时间、无效价格或未写完的数据会报告，之前有效的数据仍可使用。回测历史使用已冻结的样本。',
    'The workbench compares candles by ticker, interval and timestamp, updates SQLite, and reports inserted, revised, and unchanged rows. It reports incomplete or invalid records and keeps previously valid data. Historical backtests use their frozen samples.'],
} as const;

export function installBacktestCsvGuide() {
  const dialog = document.createElement('dialog');
  dialog.className = 'backtest-csv-guide';
  dialog.setAttribute('aria-labelledby', 'backtest-csv-guide-title');
  dialog.innerHTML = `<header><h2 id="backtest-csv-guide-title" data-guide="title"></h2><button type="button" class="button" data-guide="close"></button></header>
    <h3 data-guide="columns"></h3><p data-guide="required"></p>
    <pre>symbol,timeframe,time,open,high,low,close,volume,bar_status,time_basis,currency
AAPL.US,1D,2026-11-02,342.67,343.80,335.82,338.32,64757691,confirmed,trading_date,USD</pre>
    <h3 data-guide="times"></h3><p data-guide="clock"></p>
    <h3 data-guide="directory"></h3><p data-guide="files"></p><p data-guide="changes"></p>`;
  const render = () => dialog.querySelectorAll<HTMLElement>('[data-guide]').forEach(node => {
    node.textContent = translateLabel(copy[node.dataset.guide as keyof typeof copy]);
  });
  dialog.querySelector('button')!.addEventListener('click', () => dialog.close());
  document.body.append(dialog);
  render();
  onLocaleChange(render);
  window.addEventListener('workbench-csv-guide', () => { if (!dialog.open) dialog.showModal(); });
}
