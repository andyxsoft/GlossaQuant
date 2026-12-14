import './app-settings.css';
import { browserScreen } from './browser-screen';
import { backtestDefaults, bindPythonDefaultFields, readBacktestDefaults, saveBacktestDefaults } from './backtest-defaults';
import { readBacktestPresets, saveBacktestPresets } from './backtest-presets';
import { fillBacktestRangeOptions } from './backtest-sample-range';
import { chartStyleOptions } from './chart-styles';
import { getLocalePreference, onLocaleChange, setLocale, t } from './i18n';
import { hasWorkbenchHost as desktop, workbenchHost as desktopBridge } from './workbench-host';
import { marketSelection } from './market-feed';
import { marketPeriodLabel, marketPeriods, type NativeMarketPeriod } from './market-periods';
import { createMarketRegionSettings, createSettingsDiagnostics, createSettingsNotifications, createSettingsStorage, type SettingsMarketState } from './settings-services';
import { bindSoftwareUpdates } from './software-update';
import { chartVisibleBarOptions, parseWorkbenchPreferences, updateWorkbenchPreferences, workbenchPreferences } from './workbench-preferences';
import type { BacktestPosition } from './workspace-layout';

const pages = ['language', 'appearance', 'charts', 'data', 'backtest', 'notifications', 'storage', 'agents'] as const;
type SettingsPage = typeof pages[number];
const dataSources = ['online', 'local'] as const;
type DataSource = typeof dataSources[number];
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const selectElement = (id: string) => find<HTMLSelectElement>(id);
const input = (id: string) => find<HTMLInputElement>(id);

function markStatus(id: string, text: string) {
  const status = find(id);
  status.textContent = t(text);
  status.hidden = !text;
}

function installOptions(select: HTMLSelectElement, entries: readonly { value: string; label: string }[]) {
  const current = select.value;
  select.replaceChildren(...entries.map(({ value, label }) => new Option(t(label), value)));
  select.value = current;
}

function bindBacktestSettings(layout: {
  backtestPosition(): BacktestPosition;
  setBacktestPosition(position: BacktestPosition): void;
}) {
  const form = find<HTMLFormElement>('backtest-defaults-form');
  const period = selectElement('default-backtest-period');
  const range = selectElement('default-backtest-range');
  const positionChoices = document.querySelectorAll<HTMLInputElement>('[name="backtest-position"]');
  const python = bindPythonDefaultFields(form);
  const presets = selectElement('backtest-preset');
  const presetName = input('backtest-preset-name');
  const loadPreset = find<HTMLButtonElement>('load-backtest-preset');
  const deletePreset = find<HTMLButtonElement>('delete-backtest-preset');
  const intervals = Object.keys(marketPeriods) as NativeMarketPeriod[];
  const status = (text: string) => markStatus('backtest-defaults-status', text);
  const readValues = () => readBacktestDefaults({
    samplePeriod: period.value,
    sampleRange: range.value,
    python: {
      quantity_type: python.quantityType.value,
      ...Object.fromEntries(python.inputs.map(({ name, input }) => [name, input.valueAsNumber])),
    },
  });

  function showDefaults(values = backtestDefaults()) {
    period.value = values.samplePeriod;
    range.value = values.sampleRange;
    python.quantityType.value = values.python.quantity_type;
    python.localize();
    for (const { name, input } of python.inputs) input.value = String(values.python[name]);
    status('');
  }

  function updatePresetButtons() {
    loadPreset.disabled = deletePreset.disabled = !presets.value;
  }

  function showPresets(selected = presets.value) {
    const choices = readBacktestPresets().map(({ name }) => {
      const option = new Option(name, name);
      option.dataset.i18nIgnore = '';
      return option;
    });
    presets.replaceChildren(new Option(t('选择参数组'), ''), ...choices);
    presets.value = choices.some(({ value }) => value === selected) ? selected : '';
    updatePresetButtons();
  }

  function refresh() {
    showDefaults();
    showPresets('');
    presetName.value = '';
    for (const choice of positionChoices) choice.checked = choice.value === layout.backtestPosition();
  }

  function localize() {
    installOptions(period, [{ value: '', label: '随所选图表' }, ...intervals.map((value) => ({ value, label: marketPeriodLabel(value) }))]);
    fillBacktestRangeOptions(range);
    python.localize();
    showPresets();
  }

  for (const choice of positionChoices) choice.addEventListener('change', () => {
    if (choice.checked) layout.setBacktestPosition(choice.value as BacktestPosition);
  });
  presets.addEventListener('change', updatePresetButtons);
  loadPreset.addEventListener('click', () => {
    const preset = readBacktestPresets().find(({ name }) => name === presets.value);
    if (!preset) return;
    showDefaults(preset.values);
    presetName.value = preset.name;
    status('已载入参数组。保存默认值后生效。');
  });
  deletePreset.addEventListener('click', () => {
    const selected = presets.value;
    const saved = saveBacktestPresets(readBacktestPresets().filter(({ name }) => name !== selected));
    if (saved) {
      showPresets('');
      if (presetName.value === selected) presetName.value = '';
    }
    status(saved ? '参数组已删除。' : '无法保存参数组，请重试。');
  });
  find('save-backtest-preset').addEventListener('click', () => {
    const name = presetName.value.trim();
    if (!name) {
      status('请输入参数组名称。');
      presetName.focus();
      return;
    }
    if (!form.reportValidity()) return;
    const entries = readBacktestPresets();
    if (entries.some((preset) => preset.name === name)) {
      status('此名称已存在，请换一个参数组名称。');
      presetName.focus();
      return;
    }
    const saved = saveBacktestPresets([...entries, { name, values: readValues() }]);
    if (saved) showPresets(name);
    status(saved ? '参数组已保存。' : '无法保存参数组，请重试。');
  });
  form.addEventListener('input', () => status(''));
  find('reset-backtest-defaults').addEventListener('click', () => showDefaults(readBacktestDefaults(null)));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    status(saveBacktestDefaults(readValues()) ? '默认值已保存。' : '无法保存默认值，请重试。');
  });
  return { refresh, localize };
}

function bindGeneralSettings(listProfiles: () => readonly { id: string; name: string; market: boolean }[]) {
  const locale = selectElement('locale');
  const form = find<HTMLFormElement>('startup-settings-form');
  const mode = selectElement('startup-mode');
  const profile = selectElement('startup-layout');
  const symbol = input('startup-symbol');
  const newSymbol = mode.querySelector<HTMLOptionElement>('option[value="symbol"]')!;
  newSymbol.hidden = !desktop;
  newSymbol.disabled = !desktop;
  const status = (text: string) => markStatus('startup-settings-status', text);

  function showStartupFields() {
    find('startup-layout-field').hidden = mode.value !== 'layout';
    find('startup-symbol-field').hidden = mode.value !== 'symbol';
    profile.required = mode.value === 'layout';
    symbol.required = mode.value === 'symbol';
  }

  function choices(selected = profile.value) {
    const available = listProfiles().filter(({ market }) => desktop || !market);
    profile.replaceChildren(new Option(t(available.length ? '选择启动布局' : '请先保存一个图表布局'), ''), ...available.map(({ id, name }) => {
      const option = new Option(name, id);
      option.dataset.i18nIgnore = '';
      return option;
    }));
    profile.value = available.some(({ id }) => id === selected) ? selected : '';
  }

  function refresh() {
    const saved = workbenchPreferences();
    mode.value = !desktop && saved.startup === 'symbol' ? 'last' : saved.startup;
    choices(saved.profileId);
    symbol.value = saved.symbol;
    showStartupFields();
    status('');
  }

  locale.value = getLocalePreference();
  locale.addEventListener('change', () => setLocale(locale.value));
  mode.addEventListener('change', showStartupFields);
  form.addEventListener('input', () => status(''));
  symbol.addEventListener('input', () => symbol.setCustomValidity(''));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const startup = mode.value === 'layout' || mode.value === 'symbol' ? mode.value : 'last';
    let code = workbenchPreferences().symbol;
    if (startup === 'symbol') {
      try { code = marketSelection(symbol.value, '5m').symbol; }
      catch {
        symbol.setCustomValidity(t('请输入带市场后缀的长桥标的，例如 AAPL.US、700.HK 或 600519.SH。'));
        symbol.reportValidity();
        return;
      }
    }
    status(updateWorkbenchPreferences({ startup, profileId: profile.value, symbol: code })
      ? '启动设置已保存，下次打开工作台时生效。' : '无法保存设置，请重试。');
  });
  return { refresh, localize: choices };
}

function bindAppearanceSettings() {
  const selects = [
    ['density', selectElement('settings-density')],
    ['textSize', selectElement('settings-text-size')],
    ['priceColors', selectElement('settings-price-colors')],
  ] as const;
  function refresh() {
    const preferences = workbenchPreferences();
    for (const [key, control] of selects) control.value = preferences[key];
  }
  for (const [key, control] of selects) {
    control.addEventListener('change', () => {
      const patch = parseWorkbenchPreferences({ ...workbenchPreferences(), [key]: control.value });
      const saved = updateWorkbenchPreferences(patch);
      if (!saved) refresh();
      markStatus('appearance-settings-status', saved ? '' : '无法保存设置，请重试。');
    });
  }
  return { refresh };
}

function bindChartSettings() {
  const form = find<HTMLFormElement>('chart-default-settings');
  const period = selectElement('default-chart-period');
  const visibleBars = selectElement('default-chart-visible-bars');
  const style = selectElement('default-chart-style');
  const session = selectElement('default-chart-session');
  const clock = selectElement('default-chart-clock');
  const status = (text: string) => markStatus('chart-default-settings-status', text);
  const intervals = Object.keys(marketPeriods) as NativeMarketPeriod[];

  function localize() {
    installOptions(period, [{ value: '', label: '沿用当前设置' }, ...intervals.map((value) => ({ value, label: marketPeriodLabel(value) }))]);
    installOptions(style, chartStyleOptions);
    installOptions(visibleBars, chartVisibleBarOptions.map(count => ({ value: String(count), label: String(count) })));
  }

  function refresh() {
    const saved = workbenchPreferences();
    period.value = saved.chartPeriod;
    visibleBars.value = String(saved.chartVisibleBars);
    style.value = saved.chartStyle;
    session.value = saved.chartSession;
    clock.value = saved.chartClock;
    status('');
  }

  form.addEventListener('input', () => status(''));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = parseWorkbenchPreferences({ ...workbenchPreferences(), ...Object.fromEntries(new FormData(form)) });
    status(updateWorkbenchPreferences(values) ? '默认值已保存。' : '无法保存设置，请重试。');
  });
  return { refresh, localize };
}

function bindAgentSettings() {
  const bridge = desktopBridge;
  if (!bridge) return;
  const host = selectElement('agent-settings-host');
  const command = input('agent-setup-command');
  const control = input('agent-control-enabled');
  const follow = input('agent-follow-windows');
  const scopes = ['watchlist','screener','alerts'].map(name=>({name,box:input('agent-action-'+name)}));
  for(const {box} of scopes) box.addEventListener('change', async()=>{
    for(const item of scopes) item.box.disabled=true;
    const actions=Object.fromEntries(scopes.map(item=>[item.name,item.box.checked]));
    try { await bridge.core.invoke('set_agent_actions',{actions}); }
    catch { box.checked=!box.checked; status('无法更改本机 Agent 控制状态。'); }
    finally { updateConnection(); }
  });
  find('agent-follow-windows-setting').hidden = !browserScreen;
  follow.addEventListener('change', async () => {
    follow.disabled = true;
    try { follow.checked = await bridge.core.invoke<boolean>('set_agent_window_scope', { enabled: follow.checked }); }
    catch { follow.checked = false; status('无法更改本机 Agent 控制状态。'); }
    finally { follow.disabled = !control.checked; }
  });
  const copy = find<HTMLButtonElement>('copy-agent-command');
  const status = (message: string) => markStatus('agent-settings-status', message);
  let setupCommands: Record<string, string> = {};
  let connection: boolean | undefined;
  find('agent-settings-browser-note').hidden = true;
  find('agent-settings-desktop').hidden = false;

  function updateCommand() {
    command.value = setupCommands[host.value.toLowerCase()] ?? '';
    copy.disabled = !command.value;
  }
  function updateConnection() {
    for (const {box} of scopes) {
      box.disabled=!connection;
      if(!connection) box.checked=false;
    }
    follow.disabled = !connection;
    if (!connection) follow.checked = false;
    find('agent-settings-connection').textContent = connection === undefined ? '—'
      : t(connection ? '已授权当前界面' : '未授权当前界面');
  }
  async function load() {
    control.disabled = true;
    status('');
    try {
      const info = await bridge!.core.invoke<{
        enabled: boolean; access?: {actions:Record<string,boolean>}; followNewWindows?: boolean; workspaceDirectory: string | null; setupCommands: Record<string, string>;
        versions: { mcp_version: string; contract_version: number; skill_bundle_version: string };
      }>('agent_control_info', {});
      setupCommands = info.setupCommands;
      updateCommand();
      control.checked = info.enabled;
      for(const {box,name} of scopes) box.checked=Boolean(info.access?.actions[name]);
      follow.checked = Boolean(info.followNewWindows);
      connection = info.enabled;
      updateConnection();
      find('agent-settings-workspace').textContent = info.workspaceDirectory ?? '—';
      find('agent-settings-version').textContent = info.versions
        ? `${info.versions.mcp_version} · ${t('契约版本 {version}', { version: info.versions.contract_version })}` : '—';
      find('agent-settings-skill-version').textContent = info.versions?.skill_bundle_version ?? '—';
      control.disabled = false;
    } catch { status('无法读取 Agent 接入状态。'); }
  }
  host.addEventListener('change', updateCommand);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(command.value);
      status('已复制安装命令。');
    } catch {
      command.focus();
      command.select();
      status('已选中安装命令，请复制。');
    }
  });
  control.addEventListener('change', async () => {
    const enabled = control.checked;
    control.disabled = true;
    try {
      control.checked = await bridge.core.invoke<boolean>('set_agent_control', { enabled });
      connection = control.checked;
      updateConnection();
      status('');
    } catch {
      control.checked = !enabled;
      status('无法更改本机 Agent 控制状态。');
    } finally { control.disabled = false; }
  });
  updateCommand();
  return load;
}

export function createAppSettings(layout: Parameters<typeof bindBacktestSettings>[0], options: {
  profiles: Parameters<typeof bindGeneralSettings>[0];
  market(): SettingsMarketState;
}) {
  const dialog = find<HTMLDialogElement>('app-settings-dialog');
  const tabs = pages.map((page) => find<HTMLButtonElement>(`settings-tab-${page}`));
  const sourceTabs = dataSources.map((source) => find<HTMLButtonElement>(`settings-data-tab-${source}`));
  const backtest = bindBacktestSettings(layout);
  const general = bindGeneralSettings(options.profiles);
  const appearance = bindAppearanceSettings();
  const charts = bindChartSettings();
  const marketRegion = createMarketRegionSettings();
  const diagnostics = createSettingsDiagnostics(options.market);
  const notifications = createSettingsNotifications();
  const storage = createSettingsStorage();
  const loadAgentSettings = bindAgentSettings();
  let selected: SettingsPage = 'language';
  let dataSource: DataSource = 'online';

  function localize() {
    backtest.localize();
    charts.localize();
    marketRegion.paint();
    if (dialog.open) {
      general.localize();
      diagnostics.paint();
    }
  }

  function select(page: SettingsPage) {
    selected = page;
    pages.forEach((name, index) => {
      tabs[index].setAttribute('aria-selected', String(name === page));
      tabs[index].tabIndex = name === page ? 0 : -1;
      find(`settings-${name}`).hidden = name !== page;
    });
    tabs[pages.indexOf(page)].focus();
    find('settings-content').scrollTop = 0;
    if (page === 'data') selectDataSource(dataSource);
    if (page === 'notifications') void notifications.load();
    if (page === 'storage') void storage.load();
    if (page === 'agents') void loadAgentSettings?.();
  }

  function selectDataSource(source: DataSource) {
    dataSource = source;
    dataSources.forEach((name, index) => {
      const active = name === source;
      sourceTabs[index].setAttribute('aria-selected', String(active));
      sourceTabs[index].tabIndex = active ? 0 : -1;
      find(`settings-data-${name}`).hidden = !active;
    });
    find('settings-content').scrollTop = 0;
    if (source === 'online') {
      void marketRegion.load();
      void diagnostics.load();
    }
  }

  function open(page = selected) {
    if (!dialog.open) {
      backtest.refresh();
      general.refresh();
      appearance.refresh();
      charts.refresh();
      dialog.showModal();
    }
    select(page);
  }

  bindSoftwareUpdates(() => {
    open('language');
    find('software-update-heading').scrollIntoView({ block: 'nearest' });
    find('install-software-update').focus();
  });
  find('open-app-settings').addEventListener('click', () => open());
  find('close-app-settings').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', storage.clearPreview);
  find('browser-data-source-note').hidden = desktop;
  find('browser-local-data-source-note').hidden = desktop;
  sourceTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectDataSource(dataSources[index]));
    tab.addEventListener('keydown', (event) => {
      const next = event.key === 'ArrowRight' || event.key === 'ArrowLeft' ? 1 - index
        : event.key === 'Home' ? 0 : event.key === 'End' ? dataSources.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      selectDataSource(dataSources[next]);
      sourceTabs[next].focus();
    });
  });
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(pages[index]));
    tab.addEventListener('keydown', (event) => {
      const count = tabs.length;
      const next = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (index + 1) % count
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (index + count - 1) % count
        : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      select(pages[next]);
    });
  });
  onLocaleChange(localize);
  localize();
  return {
    open,
    openDataSource(source: DataSource) {
      dataSource = source;
      open('data');
      sourceTabs[dataSources.indexOf(source)].focus();
    },
  };
}
