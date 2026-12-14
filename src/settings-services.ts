import { workbenchHost as desktopBridge } from './workbench-host';
import { invokeResearch } from './research-client';
import { type MarketSelection } from './market-feed';
import { routeEnvironment, type MarketHealth, type MarketRegion, type RouteMode } from './market-environment';
import { getLocale, t } from './i18n';
import { backupByteLimit, exportWorkspaceBackup, parseWorkspaceBackup, restoreWorkspaceBackup } from './settings-backup';

export type SettingsMarketState = {
  selection?: MarketSelection;
  lastSync?: number;
  subscribed: boolean;
  synchronizing: boolean;
  quoteTime?: number;
  lastBar?: number;
};
type QuotePackage = { name: string; startsAt: number; endsAt: number };
type Entitlements = { connected: boolean; level?: string; packages?: QuotePackage[] };
type Delivery = { sound: boolean; quietHours?: { from: number; until: number; zone: string } };
type StorageSizes = { cacheBytes: number; userBytes: number; researchBytes: number };

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => find<HTMLButtonElement>(id);
const input = (id: string) => find<HTMLInputElement>(id);
const invoke = <T>(command: string, args: Record<string, unknown> = {}) => desktopBridge!.core.invoke<T>(command, args);
const report = (id: string, message: string) => { find(id).textContent = message; };

type MarketRegionSettings = { selected: RouteMode; active: MarketRegion };
const marketHosts: Record<MarketRegion, string> = {
  global: 'openapi.longbridge.com',
  mainland: 'openapi.longbridge.cn',
};

export function createMarketRegionSettings() {
  const select = find<HTMLSelectElement>('market-region');
  const hint = find('market-region-hint');
  const test = button('market-route-test');
  const apply = button('market-route-apply');
  let health: MarketHealth | undefined;
  let checking = false;
  let probeError = false;
  let settings: MarketRegionSettings | undefined;
  let error = '';
  let pending = false;

  function paint() {
    select.disabled = pending || !settings;
    select.value = settings?.selected ?? 'auto';
    test.disabled = checking || !settings || !!health?.custom;
    apply.hidden = !settings || !health?.recommended || settings.selected === 'auto'
      || settings.selected === health.recommended || health.custom || !navigator.onLine;
    apply.disabled = pending || checking;
    const reasons = {
      region: '延迟接近，参考本机地区和时区', language: '延迟接近，参考系统语言',
      failure: '当前线路连续失败', available: '仅该线路可达', latency: '实测延迟较低', unavailable: '两条线路均未通过检测',
    };
    const choice = health?.recommended;
    const label = (region: MarketRegion) => t(region === 'global' ? '全球（.com）' : '中国内地（.cn）');
    const age = (value?: number | null) => value == null ? '—' : t('{n} 秒前', { n: value });
    const latency = (value: number | null) => value == null ? t('不可达') : value + ' ms';
    const advice = health?.custom ? '已使用自定义服务地址，自动选线已停用。'
      : !navigator.onLine ? '本机网络已断开' : checking ? '正在检测两条线路…'
      : probeError ? '线路检测失败' : health?.probeAge == null ? '等待检测'
      : choice ? undefined : reasons.unavailable;
    report('market-route-advice', advice ? t(advice) : t('建议使用 {route} · {reason}', {
      route: label(choice!), reason: t(reasons[health!.reason]),
    }));
    for (const region of ['global', 'mainland'] as const) {
      const p = health?.measurements[region];
      report('market-probe-' + region, p ? t('接口 {api} · 行情网关 {quote}', {
        api: latency(p.apiMs), quote: latency(p.quoteMs),
      }) : '—');
    }
    report('market-push-age', age(health?.pushAge));
    const repair = health?.checkAge == null ? [] : [
      t('已核对 {n} 组', { n: health.checkedSources }),
    ];
    if (health?.repairAge != null) repair.push(t('{age} 补齐 {count} 根', { age: age(health.repairAge), count: health.repaired }));
    else if (health?.checkAge != null && !health.pending) repair.push(t('未发现缺口'), age(health.checkAge));
    if (health?.pending) repair.push(t('待核对 {n} 组', { n: health.pending }));
    report('market-repair', repair.join(' · ') || '—');
    const failure = health?.lastFault;
    const faults = {
      handshake: '行情握手中断或超时', stream: '行情连接未响应', history: '历史请求连接失败', probe: '网关测速失败',
    };
    report('market-route-details', [
      failure ? [age(failure[0]), label(failure[1]), t(faults[failure[2]])].join(' ') : '',
      health?.recovering ? t('正在恢复连接') : '',
      health?.failures ? t('连续失败 {n} 次', { n: health.failures }) : '',
      health?.switchAge != null ? t('上次切换 {age}', { age: age(health.switchAge) }) : '',
      health?.probeAge != null ? t('HTTPS 测速于 {age}', { age: age(health.probeAge) }) : '',
      health && !health.custom ? t('每组最多核对最近 1,000 根 K 线。') : '',
    ].filter(Boolean).join(' · '));
    hint.hidden = getLocale() !== 'zh-CN' || settings?.selected !== 'global';
    let message = '';
    if (error) {
      message = t(error);
    } else if (settings) {
      const host = marketHosts[health?.active ?? settings.active];
      message = health?.custom && settings.selected === health.mode ? '' : t(settings.selected !== (health?.mode ?? settings.active)
        ? '当前使用 {host}。重启工作台后应用所选域名。'
        : '当前使用 {host}。', { host });
    }
    report('market-region-status', message);
  }

  async function update(request: () => Promise<MarketRegionSettings>, failure: string) {
    pending = true;
    select.disabled = true;
    try {
      settings = await request();
      error = '';
    } catch {
      error = failure;
    } finally {
      pending = false;
      paint();
    }
  }

  async function check(refresh = false) {
    if (!desktopBridge || checking) return;
    checking = true;
    if (refresh) paint();
    try {
      health = await invoke<MarketHealth>('market_health', { refresh, environment: routeEnvironment() });
      probeError = false;
    } catch { probeError = true; }
    finally { checking = false; paint(); }
  }
  test.addEventListener('click', () => void check(true));
  apply.addEventListener('click', () => {
    if (pending || !health?.recommended) return;
    const region = health.recommended;
    void update(() => invoke('set_market_region', { region }), '无法保存长桥域名设置，请重试。');
  });
  if (desktopBridge) {
    window.setInterval(() => {
      if (!document.hidden && settings && select.getClientRects().length) void check();
    }, 5_000);
  }
  select.addEventListener('change', () => {
    if (pending || !settings) return;
    void update(() => invoke('set_market_region', { region: select.value }), '无法保存长桥域名设置，请重试。');
  });
  return {
    paint,
    async load() {
      if (!desktopBridge || pending) return;
      await update(() => invoke('get_market_region'), '无法读取长桥域名设置，请重新打开在线数据接入。');
      await check();
      if (!health?.custom && (health?.probeAge == null || health.probeAge >= 90)) await check(true);
    },
  };
}

function displayDate(milliseconds: number | undefined, includeTime = true) {
  if (!milliseconds || !Number.isFinite(milliseconds)) return '—';
  return new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'medium', ...(includeTime ? { timeStyle: 'medium' } : {}),
  }).format(milliseconds);
}

export function createSettingsDiagnostics(readMarket: () => SettingsMarketState) {
  const container = find('settings-market-diagnostics');
  const refresh = button('refresh-quote-diagnostics');
  const list = find('diagnostic-packages');
  container.hidden = !desktopBridge;
  let entitlements: Entitlements | undefined;

  function paint() {
    const current = readMarket();
    report('diagnostic-session', t(entitlements?.connected ? '已连接' : entitlements ? '尚未连接' : '未确认'));
    report('diagnostic-symbol', current.selection?.symbol ?? '—');
    report('diagnostic-level', entitlements?.level ?? '—');
    const source = current.synchronizing ? '正在同步' : current.subscribed ? '已订阅 K 线推送'
      : current.lastSync ? '已同步的历史行情' : current.lastBar ? '仅本机缓存' : '无行情';
    report('diagnostic-source', t(source));
    report('diagnostic-delay', t(current.selection ? '未确认' : '无行情'));
    report('diagnostic-sync', displayDate(current.lastSync));
    report('diagnostic-quote', displayDate(current.quoteTime === undefined ? undefined : current.quoteTime * 1000));
    report('diagnostic-bar', displayDate(current.lastBar === undefined ? undefined : current.lastBar * 1000));
    list.replaceChildren();
    for (const quotePackage of entitlements?.packages ?? []) {
      const item = document.createElement('li');
      item.dataset.i18nIgnore = '';
      item.textContent = [quotePackage.name, `${displayDate(quotePackage.startsAt * 1000, false)} – ${displayDate(quotePackage.endsAt * 1000, false)}`].join(' · ');
      list.append(item);
    }
    if (list.childElementCount === 0) {
      const item = document.createElement('li');
      item.textContent = t(entitlements?.packages ? '未返回行情套餐' : '暂无可核实的套餐信息');
      list.append(item);
    }
  }

  async function load() {
    if (!desktopBridge || refresh.disabled) return;
    refresh.disabled = true;
    paint();
    report('diagnostic-status', t('正在检查行情会话…'));
    try {
      entitlements = await invoke<Entitlements>('read_quote_entitlements');
      report('diagnostic-status', '');
    } catch {
      entitlements = undefined;
      report('diagnostic-status', t('无法读取行情诊断，请重试。'));
    } finally {
      refresh.disabled = false;
      paint();
    }
  }

  refresh.addEventListener('click', () => void load());
  return { load, paint };
}

function clockInput(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, '0')).join(':');
}

function clockMinutes(field: HTMLInputElement) {
  const [hours, minutes] = field.value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function createSettingsNotifications() {
  find('settings-browser-notifications').hidden = Boolean(desktopBridge);
  find('settings-native-notifications').hidden = !desktopBridge;
  const enabled = input('settings-alert-enabled');
  const sound = input('settings-alert-sound');
  const quiet = input('settings-quiet-hours');
  const from = input('settings-quiet-from');
  const until = input('settings-quiet-until');
  const save = button('save-alert-delivery');
  let savedZone = '';
  let busy = false;
  const systemZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const status = (text: string) => report('settings-alert-status', t(text));

  function showRange() {
    find('settings-quiet-range').hidden = !quiet.checked;
    from.required = until.required = quiet.checked;
    report('settings-quiet-zone', quiet.checked ? t('免打扰时区 {zone}', { zone: savedZone || systemZone() }) : '');
  }

  function paint(delivery: Delivery) {
    const hours = delivery.quietHours;
    sound.checked = delivery.sound;
    quiet.checked = Boolean(hours);
    from.value = clockInput(hours?.from ?? (22 * 60));
    until.value = clockInput(hours?.until ?? (7 * 60));
    savedZone = hours?.zone ?? '';
    showRange();
  }

  async function load() {
    if (!desktopBridge || busy) return;
    busy = true;
    enabled.disabled = save.disabled = true;
    const [toggle, preferences] = await Promise.allSettled([
      invoke<boolean>('get_alert_notifications_enabled'),
      invoke<Delivery>('get_alert_delivery'),
    ]);
    if (toggle.status === 'fulfilled') {
      enabled.checked = toggle.value;
      enabled.disabled = false;
    }
    if (preferences.status === 'fulfilled') {
      paint(preferences.value);
      save.disabled = false;
    }
    status(toggle.status === 'fulfilled' && preferences.status === 'fulfilled' ? '' : '无法读取通知设置，请重新打开此页。');
    busy = false;
  }

  enabled.addEventListener('change', async () => {
    const desired = enabled.checked;
    enabled.disabled = true;
    try {
      enabled.checked = await invoke<boolean>('set_alert_notifications_enabled', { enabled: desired });
      status('通知设置已保存。');
    } catch {
      enabled.checked = !desired;
      status('无法保存通知设置，请重试。');
    } finally { enabled.disabled = false; }
  });
  quiet.addEventListener('change', showRange);
  find<HTMLFormElement>('alert-delivery-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const quietHours = quiet.checked ? { from: clockMinutes(from), until: clockMinutes(until), zone: savedZone || systemZone() } : null;
    if (quietHours && quietHours.from === quietHours.until) {
      status('免打扰开始与结束时间须不同。');
      return;
    }
    save.disabled = true;
    try {
      paint(await invoke<Delivery>('set_alert_delivery', { preference: { quietHours, sound: sound.checked } }));
      status('通知设置已保存。');
    } catch { status('无法保存通知设置，请重试。'); }
    finally { save.disabled = false; }
  });
  return { load };
}

function readableSize(bytes: number) {
  const [value, unit] = bytes >= 1024 ** 3 ? [bytes / 1024 ** 3, 'GiB'] : bytes >= 1024 ** 2 ? [bytes / 1024 ** 2, 'MiB']
    : bytes >= 1024 ? [bytes / 1024, 'KiB'] : [bytes, 'B'];
  return `${new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 }).format(value)} ${unit}`;
}

export function createSettingsStorage() {
  find('settings-native-storage').hidden = !desktopBridge;
  const refresh = button('refresh-storage-info');
  const fileInput = input('workbench-backup-file');
  const preview = find('workbench-restore-preview');
  let checkedBackup: ReturnType<typeof parseWorkspaceBackup>;
  let previewVersion = 0;
  const status = (message: string) => report('workbench-storage-status', message);

  async function load() {
    if (!desktopBridge || refresh.disabled) return;
    refresh.disabled = true;
    const [storage, service] = await Promise.allSettled([
      invoke<StorageSizes>('read_workbench_storage'), invokeResearch('get_research_engines', {}),
    ]);
    const sizes = storage.status === 'fulfilled' ? storage.value : undefined;
    report('storage-market-size', sizes ? readableSize(sizes.cacheBytes) : '—');
    report('storage-user-size', sizes ? readableSize(sizes.userBytes) : '—');
    report('storage-research-size', sizes ? readableSize(sizes.researchBytes) : '—');
    report('storage-research-service', t(service.status === 'fulfilled' ? '可用' : '当前无法检查'));
    refresh.disabled = false;
  }

  function clearPreview() {
    previewVersion++;
    fileInput.value = '';
    checkedBackup = undefined;
    preview.hidden = true;
  }

  refresh.addEventListener('click', () => void load());
  button('open-workbench-data').addEventListener('click', async () => {
    try { await invoke('open_workbench_data'); }
    catch { status(t('无法打开工作台数据目录。')); }
  });
  button('export-workbench-backup').addEventListener('click', async () => {
    try {
      const contents = exportWorkspaceBackup();
      if (!parseWorkspaceBackup(contents)) throw Error('Invalid backup');
      if (desktopBridge) {
        const name = await invoke<string>('save_workbench_preferences_backup', { contents });
        status(t('已保存到下载目录 · {name}', { name }));
      } else {
        const blob = new Blob([contents], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'workbench-settings.json';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        status(t('已导出工作区备份。'));
      }
    } catch { status(t('无法导出工作区备份。')); }
  });
  button('choose-workbench-backup').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    clearPreview();
    if (!file) return;
    const version = previewVersion;
    let backup;
    try { backup = file.size <= backupByteLimit ? parseWorkspaceBackup(await file.text()) : undefined; }
    catch { /* The input can be replaced after an unreadable file. */ }
    if (version !== previewVersion) return;
    if (!backup) {
      status(t('文件不是有效的工作区备份，或超过大小上限。'));
      return;
    }
    checkedBackup = backup;
    status('');
    report('workbench-restore-summary', t('将恢复备份中包含的 {count} 项配置。', { count: Object.keys(backup.values).length }));
    preview.hidden = false;
    button('restore-workbench-backup').focus();
  });
  button('cancel-workbench-restore').addEventListener('click', () => {
    clearPreview();
    button('choose-workbench-backup').focus();
  });
  const restore = button('restore-workbench-backup');
  const restoreControls = [restore, button('choose-workbench-backup'), button('cancel-workbench-restore')];
  restore.addEventListener('click', async () => {
    if (!checkedBackup || restore.disabled) return;
    for (const control of restoreControls) control.disabled = true;
    try {
      await restoreWorkspaceBackup(checkedBackup);
      clearPreview();
      location.reload();
    } catch { status(t('无法恢复工作区备份，请重试。')); }
    finally { for (const control of restoreControls) control.disabled = false; }
  });
  return { load, clearPreview };
}
