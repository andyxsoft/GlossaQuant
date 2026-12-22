import { browserScreen, workbenchScreens } from './browser-screen';
import { onLocaleChange, t } from './i18n';
import { openWorkbenchScreen } from './workbench-host';
import { workspaceStorage } from './workspace-storage';
import './workspace-resize.css';

type Dock = 'closed' | 'pine' | 'backtest';
export type BacktestPosition = 'bottom' | 'right' | 'left';
type Dimension = 'watchlist' | 'indicator' | 'dock' | 'report';
type Dimensions = Record<Dimension, number>;
type Limits = Record<Dimension, { min: number; max: number }>;

const defaultSizes: Dimensions = { watchlist: 244, indicator: 296, dock: 310, report: 400 };
const minimumSizes: Dimensions = { watchlist: 186, indicator: 214, dock: 130, report: 300 };
const maximumSizes: Dimensions = { watchlist: 520, indicator: 550, dock: 660, report: 760 };
const dimensionKeys = ['watchlist', 'indicator', 'dock', 'report'] as const;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

export interface PanelLayout {
  dock: Dock;
  sideBacktestOpen?: boolean;
  sidebar: boolean;
  watchlist: boolean;
  swapped: boolean;
  sizes: Dimensions;
}

export function readPanelLayout(value: unknown): PanelLayout {
  const saved = value && typeof value === 'object' ? value as Partial<PanelLayout> : {};
  const sizes = { ...defaultSizes };
  for (const key of dimensionKeys) {
    const size = saved.sizes?.[key];
    if (typeof size === 'number' && Number.isFinite(size)) sizes[key] = clamp(size, minimumSizes[key], maximumSizes[key]);
  }
  return {
    dock: saved.dock === 'pine' || saved.dock === 'backtest' ? saved.dock : 'closed',
    ...(saved.sideBacktestOpen === true ? { sideBacktestOpen: true } : {}),
    sidebar: saved.sidebar !== false, watchlist: saved.watchlist !== false, swapped: saved.swapped === true, sizes,
  };
}

function createSeparator(dimension: Dimension, label: string, panel: HTMLElement) {
  const separator = document.createElement('div');
  separator.className = 'workspace-separator';
  separator.dataset.separator = dimension;
  separator.tabIndex = 0;
  separator.setAttribute('role', 'separator');
  separator.setAttribute('aria-orientation', dimension === 'dock' ? 'horizontal' : 'vertical');
  separator.setAttribute('aria-controls', panel.id);
  separator.setAttribute('aria-label', label);
  separator.title = `${label} · 拖动调整，双击恢复`;
  return separator;
}

export function createWorkspaceLayout() {
  const root = document.querySelector<HTMLElement>('#workspace')!;
  const indicatorToggle = document.querySelector<HTMLButtonElement>('#toggle-indicators')!;
  const indicatorPanel = document.querySelector<HTMLElement>('#indicator-panel')!;
  const watchlistToggle = document.querySelector<HTMLButtonElement>('#toggle-watchlist')!;
  const watchlistPanel = document.querySelector<HTMLElement>('#watchlist-panel')!;
  const dockPanel = root.querySelector<HTMLElement>('.workbench-dock')!;
  const sidePanel = document.querySelector<HTMLElement>('#side-backtest')!;
  const topbar = document.querySelector<HTMLElement>('.topbar')!;
  const topActions = topbar.querySelector<HTMLElement>('.top-actions')!;
  const close = document.querySelector<HTMLButtonElement>('#close-dock')!;
  const tabs = {
    pine: document.querySelector<HTMLButtonElement>('#tab-pine')!,
    backtest: document.querySelector<HTMLButtonElement>('#tab-backtest')!,
  };
  const panels = {
    pine: document.querySelector<HTMLElement>('#pine-panel')!,
    backtest: document.querySelector<HTMLElement>('#backtest-panel')!,
  };
  const layoutKey = 'local-indicator-workbench.layout.v1';
  const backtestPositionKey = 'local-indicator-workbench.backtest-position.v1';
  let { dock, sideBacktestOpen, sidebar, watchlist, swapped, sizes: preferred } = readPanelLayout(null);
  let position: BacktestPosition = 'bottom';
  let preArchive: Pick<PanelLayout, 'dock' | 'sideBacktestOpen'> | undefined;

  try {
    ({ dock, sideBacktestOpen, sidebar, watchlist, swapped, sizes: preferred } = readPanelLayout(JSON.parse(workspaceStorage.getItem(layoutKey) ?? 'null')));
    const savedPosition = workspaceStorage.getItem(backtestPositionKey);
    if (savedPosition === 'left' || savedPosition === 'right') position = savedPosition;
  } catch {
    // Renderer preferences are optional when local storage is unavailable.
  }

  dockPanel.id ||= 'workbench-dock';
  const separators = {
    watchlist: createSeparator('watchlist', '调整自选面板宽度', watchlistPanel),
    indicator: createSeparator('indicator', '调整指标面板宽度', indicatorPanel),
    dock: createSeparator('dock', '调整研究面板高度', dockPanel),
    report: createSeparator('report', '调整回测面板宽度', sidePanel),
  };
  root.append(...Object.values(separators));

  const layoutMenu = document.createElement('details');
  layoutMenu.className = 'workspace-layout-menu';
  layoutMenu.innerHTML = `
    <summary class="button">布局</summary>
    <div class="workspace-layout-choices">
      <button class="button subtle" type="button" id="manage-chart-layouts" aria-haspopup="dialog">管理图表布局</button>
      <button class="button subtle" type="button" data-panel-side="regular">自选在左，指标在右</button>
      <button class="button subtle" type="button" data-panel-side="swapped">指标在左，自选在右</button>
      <button class="button subtle" type="button" data-reset-layout>恢复默认布局</button>
    </div>
  `;
  const layoutSummary = layoutMenu.querySelector('summary')!;
  const choices = layoutMenu.querySelectorAll<HTMLButtonElement>('[data-panel-side]');
  topActions.append(layoutMenu);
  if (browserScreen) {
    const screens = document.createElement('details');
    screens.className = 'workspace-layout-menu';
    const summary = document.createElement('summary');
    summary.className = 'button';
    const options = document.createElement('div');
    options.className = 'workspace-layout-choices';
    const status = document.createElement('p');
    status.className = 'meta';
    status.setAttribute('role', 'status');
    status.hidden = true;
    const buttons = workbenchScreens.map(screen => {
      const button = document.createElement('button');
      button.className = 'button subtle';
      button.type = 'button';
      button.disabled = screen === browserScreen;
      if (screen === browserScreen) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', () => {
        status.hidden = true;
        void openWorkbenchScreen(screen).then(() => { screens.open = false; }, () => {
          status.textContent = t('无法打开分屏，请允许工作台打开新标签页后重试。');
          status.hidden = false;
        });
      });
      options.append(button);
      return { button, screen };
    });
    const title = document.title;
    function renderScreens() {
      summary.textContent = t('多屏');
      for (const { button, screen } of buttons) {
        button.textContent = t(screen === browserScreen ? '屏幕 {screen}（当前）' : '打开屏幕 {screen}', { screen });
      }
      document.title = `${title} · ${t('屏幕 {screen}', { screen: browserScreen! })}`;
    }
    options.append(status);
    screens.append(summary, options);
    topActions.append(screens);
    renderScreens();
    onLocaleChange(renderScreens);
  }
  const dimBounds: Limits = {
    watchlist: { min: minimumSizes.watchlist, max: maximumSizes.watchlist },
    indicator: { min: minimumSizes.indicator, max: maximumSizes.indicator },
    dock: { min: minimumSizes.dock, max: maximumSizes.dock },
    report: { min: minimumSizes.report, max: maximumSizes.report },
  };
  const applied = { ...defaultSizes };
  const stackedViewport = window.matchMedia('(max-width: 710px)');
  const compactViewport = window.matchMedia('(max-width: 1110px)');
  const sideViewport = window.matchMedia('(min-width: 1000px)');
  let drag: { key: Dimension; pointer: number; origin: number; size: number; prior: number; direction: number } | undefined;

  function updateDimensions() {
    const width = root.clientWidth || document.documentElement.clientWidth;
    const stacked = stackedViewport.matches;
    const compact = compactViewport.matches;
    const archived = root.dataset.archive === 'true';
    const showWatchlist = watchlist && !archived;
    const showSidebar = sidebar && !archived;
    const horizontalWatchlist = showWatchlist && !stacked;
    const horizontalSidebar = showSidebar && !compact;
    const showReport = position !== 'bottom' && sideBacktestOpen === true;
    const horizontalReport = showReport && sideViewport.matches;
    const styles = getComputedStyle(root);
    const padding = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
    const gap = parseFloat(styles.columnGap) || 0;
    const chartBudget = horizontalReport ? 360 : compact ? 400 : 480;
    const sideCount = Number(horizontalWatchlist) + Number(horizontalSidebar) + Number(horizontalReport);
    const budget = width - padding - gap * sideCount - chartBudget;
    const minimumOuter = (horizontalWatchlist ? minimumSizes.watchlist : 0) + (horizontalSidebar ? minimumSizes.indicator : 0);
    const reportMax = clamp(budget - minimumOuter, minimumSizes.report, maximumSizes.report);
    applied.report = clamp(preferred.report, minimumSizes.report, reportMax);
    const sideBudget = budget - (horizontalReport ? applied.report : 0);
    const watchlistMax = sideBudget - (horizontalSidebar ? minimumSizes.indicator : 0);
    applied.watchlist = clamp(preferred.watchlist, minimumSizes.watchlist, clamp(watchlistMax, minimumSizes.watchlist, maximumSizes.watchlist));
    const indicatorMax = sideBudget - (horizontalWatchlist ? applied.watchlist : 0);
    applied.indicator = clamp(preferred.indicator, minimumSizes.indicator, clamp(indicatorMax, minimumSizes.indicator, maximumSizes.indicator));
    dimBounds.watchlist.max = clamp(sideBudget - (horizontalSidebar ? applied.indicator : 0), minimumSizes.watchlist, maximumSizes.watchlist);
    dimBounds.indicator.max = clamp(indicatorMax, minimumSizes.indicator, maximumSizes.indicator);
    dimBounds.report.max = clamp(budget - (horizontalWatchlist ? applied.watchlist : 0)
      - (horizontalSidebar ? applied.indicator : 0), minimumSizes.report, maximumSizes.report);
    dimBounds.dock.max = clamp(compact ? window.innerHeight * .65
      : window.innerHeight - topbar.getBoundingClientRect().height - 250 - gap - 54, minimumSizes.dock, maximumSizes.dock);
    applied.dock = clamp(preferred.dock, minimumSizes.dock, dimBounds.dock.max);

    const rows = [];
    const sideTracks = [];
    if (horizontalWatchlist) sideTracks.push({ area: 'symbols', width: applied.watchlist, right: swapped });
    if (horizontalSidebar) sideTracks.push({ area: 'sidebar', width: applied.indicator, right: !swapped });
    const left = sideTracks.find((track) => !track.right);
    const right = sideTracks.find((track) => track.right);
    const reportLeft = horizontalReport && position === 'left';
    const reportRight = horizontalReport && position === 'right';
    const reportWidth = `${applied.report}px`;
    const columns = [left && `${left.width}px`, reportLeft && reportWidth, 'minmax(0, 1fr)',
      reportRight && reportWidth, right && `${right.width}px`].filter(Boolean);
    if (showWatchlist && stacked) rows.push('symbols');
    for (const center of ['chart', 'dock']) {
      rows.push([left?.area, reportLeft && 'report', center, reportRight && 'report', right?.area].filter(Boolean).join(' '));
    }
    if (showReport && !horizontalReport) rows.push([left?.area, 'report', right?.area].filter(Boolean).join(' '));
    if (showSidebar && compact) rows.push(columns.map(() => 'sidebar').join(' '));

    root.style.setProperty('--workspace-layout-columns', columns.join(' '));
    root.style.setProperty('--workspace-layout-areas', rows.map((row) => `"${row}"`).join(' '));
    root.style.setProperty('--workspace-layout-dock-height', `${applied.dock}px`);
    root.dataset.panelLayout = swapped ? 'swapped' : 'regular';
    root.dataset.panelDensity = stacked ? 'stacked' : compact ? 'compact' : 'wide';
    root.dataset.backtestPlacement = horizontalReport ? position : showReport ? 'stacked' : 'bottom';
    separators.watchlist.hidden = !horizontalWatchlist;
    separators.indicator.hidden = !horizontalSidebar;
    separators.dock.hidden = dock === 'closed';
    separators.report.hidden = !horizontalReport;
    layoutMenu.hidden = archived;
    if (archived) layoutMenu.open = false;
    for (const key of dimensionKeys) {
      const handle = separators[key];
      handle.setAttribute('aria-valuemin', String(dimBounds[key].min));
      handle.setAttribute('aria-valuemax', String(dimBounds[key].max));
      handle.setAttribute('aria-valuenow', String(applied[key]));
      handle.setAttribute('aria-valuetext', `${applied[key]} 像素`);
    }
  }

  function update() {
    root.dataset.dock = dock;
    root.dataset.sidebar = sidebar ? 'shown' : 'hidden';
    root.dataset.watchlist = watchlist ? 'shown' : 'hidden';
    indicatorPanel.hidden = !sidebar;
    indicatorToggle.setAttribute('aria-expanded', String(sidebar));
    watchlistPanel.hidden = !watchlist;
    watchlistToggle.setAttribute('aria-expanded', String(watchlist));
    const backtest = position === 'bottom' ? dock === 'backtest' : sideBacktestOpen === true;
    const reportHost = position === 'bottom' ? dockPanel : sidePanel;
    if (panels.backtest.parentElement !== reportHost) reportHost.append(panels.backtest);
    panels.pine.hidden = dock !== 'pine';
    panels.backtest.hidden = !backtest;
    sidePanel.hidden = position === 'bottom' || !backtest;
    tabs.pine.setAttribute('aria-expanded', String(dock === 'pine'));
    tabs.backtest.setAttribute('aria-expanded', String(backtest));
    close.hidden = dock === 'closed';
    for (const choice of choices) choice.setAttribute('aria-pressed', String(swapped === (choice.dataset.panelSide === 'swapped')));
    updateDimensions();
  }

  function persist() {
    try {
      workspaceStorage.setItem(layoutKey, JSON.stringify(snapshot()));
    } catch { /* Current state remains usable. */ }
  }

  function snapshot(): PanelLayout {
    const state = preArchive ?? { dock, sideBacktestOpen };
    return { dock: state.dock, ...(state.sideBacktestOpen ? { sideBacktestOpen: true } : {}),
      sidebar, watchlist, swapped, sizes: { ...preferred } };
  }

  function fitDockToPosition() {
    if (position === 'bottom' && sideBacktestOpen) {
      dock = 'backtest';
      sideBacktestOpen = false;
    } else if (position !== 'bottom' && dock === 'backtest') {
      dock = 'closed';
      sideBacktestOpen = true;
    }
  }

  function restore(next: PanelLayout) {
    ({ dock, sideBacktestOpen, sidebar, watchlist, swapped, sizes: preferred } = readPanelLayout(next));
    fitDockToPosition();
    update();
    persist();
  }

  function direction(key: Dimension) {
    if (key === 'dock') return -1;
    if (key === 'report') return position === 'left' ? 1 : -1;
    return (key === 'watchlist') !== swapped ? 1 : -1;
  }

  function resize(key: Dimension, value: number) {
    const { min, max } = dimBounds[key];
    preferred[key] = clamp(value, min, max);
    updateDimensions();
  }

  function resetSize(key: Dimension) {
    preferred[key] = defaultSizes[key];
    updateDimensions();
    persist();
  }

  function endDrag(revert: boolean) {
    if (!drag) return;
    const { key, pointer, prior } = drag;
    drag = undefined;
    delete root.dataset.resizing;
    if (separators[key].hasPointerCapture(pointer)) separators[key].releasePointerCapture(pointer);
    if (revert) {
      preferred[key] = prior;
      updateDimensions();
    } else if (preferred[key] !== prior) persist();
  }

  for (const key of dimensionKeys) {
    const handle = separators[key];
    const coordinate = (event: PointerEvent) => key === 'dock' ? event.clientY : event.clientX;
    handle.addEventListener('pointerdown', (event) => {
      if (drag || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(event.pointerId);
      drag = { key, pointer: event.pointerId, origin: coordinate(event), size: applied[key], prior: preferred[key], direction: direction(key) };
      root.dataset.resizing = key === 'dock' ? 'vertical' : 'horizontal';
    });
    handle.addEventListener('pointermove', (event) => {
      if (drag?.pointer !== event.pointerId) return;
      const value = drag.size + (coordinate(event) - drag.origin) * drag.direction;
      const { min, max } = dimBounds[key];
      if (clamp(value, min, max) !== applied[key]) resize(key, value);
    });
    handle.addEventListener('pointerup', (event) => { if (drag?.pointer === event.pointerId) endDrag(false); });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      handle.addEventListener(type, (event) => {
        if (drag?.pointer === (event as PointerEvent).pointerId) endDrag(true);
      });
    }
    handle.addEventListener('dblclick', () => resetSize(key));
    handle.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && drag) { endDrag(true); return; }
      const left = key === 'dock' ? 'ArrowUp' : 'ArrowLeft';
      const right = key === 'dock' ? 'ArrowDown' : 'ArrowRight';
      if (event.key === 'Enter') {
        event.preventDefault();
        resetSize(key);
        return;
      }
      if (![left, right, 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const jump = (event.shiftKey ? 40 : 10) * direction(key) * (event.key === left ? -1 : 1);
      resize(key, event.key === 'Home' ? dimBounds[key].min : event.key === 'End' ? dimBounds[key].max : applied[key] + jump);
      persist();
    });
  }

  function closeLayoutMenu() {
    layoutMenu.open = false;
    layoutSummary.focus();
  }
  for (const choice of choices) choice.addEventListener('click', () => {
    swapped = choice.dataset.panelSide === 'swapped';
    update();
    persist();
    closeLayoutMenu();
  });
  layoutMenu.querySelector('[data-reset-layout]')!.addEventListener('click', () => {
    swapped = false;
    preferred = { ...defaultSizes };
    update();
    persist();
    closeLayoutMenu();
  });
  layoutMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && layoutMenu.open) {
      event.preventDefault();
      closeLayoutMenu();
    }
  });
  document.addEventListener('click', (event) => {
    if (layoutMenu.open && event.target instanceof Node && !layoutMenu.contains(event.target)) layoutMenu.open = false;
  });
  window.addEventListener('resize', updateDimensions);
  new ResizeObserver(updateDimensions).observe(topbar);
  new MutationObserver(updateDimensions).observe(root, { attributeFilter: ['data-archive'] });

  function open(next: Dock) {
    if (position !== 'bottom' && next === 'backtest') sideBacktestOpen = true;
    else dock = next;
    update();
    if (!preArchive) persist();
  }

  function closeSideReport() {
    sideBacktestOpen = false;
    update();
    if (!preArchive) persist();
  }

  function setBacktestPosition(next: BacktestPosition) {
    if (position === next) return;
    endDrag(true);
    position = next;
    fitDockToPosition();
    update();
    try { workspaceStorage.setItem(backtestPositionKey, position); } catch { /* Keep the current session choice. */ }
    persist();
  }

  function enterArchive() {
    preArchive ??= { dock, sideBacktestOpen };
    dock = 'closed';
    open('backtest');
  }

  function leaveArchive() {
    if (!preArchive) return;
    ({ dock, sideBacktestOpen } = preArchive);
    preArchive = undefined;
    fitDockToPosition();
    update();
  }

  function toggleSidebar() {
    sidebar = !sidebar;
    update();
    persist();
  }

  function syncBacktest() {
    const report = document.querySelector<HTMLElement>('#backtest')!;
    document.querySelector<HTMLElement>('#backtest-empty')!.hidden = !report.hidden;
  }

  tabs.pine.addEventListener('click', () => open(dock === 'pine' ? 'closed' : 'pine'));
  tabs.backtest.addEventListener('click', () => {
    if (position !== 'bottom' && sideBacktestOpen) closeSideReport();
    else open(dock === 'backtest' ? 'closed' : 'backtest');
  });
  document.querySelector('#close-side-backtest')?.addEventListener('click', () => {
    closeSideReport();
    tabs.backtest.focus();
  });
  close.addEventListener('click', () => open('closed'));
  indicatorPanel.querySelector('#close-indicator-panel')?.addEventListener('click', () => {
    toggleSidebar();
    indicatorToggle.focus();
  });
  indicatorToggle.addEventListener('click', () => {
    if (!compactViewport.matches) return toggleSidebar();
    // The narrow layout stacks the panel below the chart, often entirely off screen.
    const search = indicatorPanel.querySelector<HTMLInputElement>('#preset-search')!;
    const bounds = search.getBoundingClientRect();
    if (sidebar && bounds.top >= 0 && bounds.bottom <= window.innerHeight) return toggleSidebar();
    if (!sidebar) toggleSidebar();
    indicatorPanel.scrollIntoView({ block: 'start' });
    search.focus({ preventScroll: true });
  });
  watchlistToggle.addEventListener('click', () => {
    watchlist = !watchlist;
    update();
    persist();
  });
  document.querySelector('#jump-backtest')?.addEventListener('click', (event) => {
    event.preventDefault();
    open('backtest');
  });
  fitDockToPosition();
  update();
  function focusedPanel() {
    const active = document.activeElement;
    if (!document.hasFocus() || !active) return null;
    if (watchlistPanel.contains(active)) return 'watchlist';
    if (indicatorPanel.contains(active)) return 'indicators';
    if (panels.pine.contains(active)) return 'pine';
    if (panels.backtest.contains(active)) return 'backtest';
    return null;
  }

  function panelState() {
    return { watchlist: !watchlistPanel.hidden, indicators: !indicatorPanel.hidden,
      pine: !panels.pine.hidden, backtest: !panels.backtest.hidden, position,
      placement: root.dataset.backtestPlacement, sizes: { ...applied }, swapped, resizing: Boolean(drag) };
  }

  // Keep transient Agent presentation out of the user's named layouts and preferences.
  function temporaryPanel(panel: 'watchlist' | 'indicators' | 'pine' | 'backtest', visible: boolean,
    nextPosition?: BacktestPosition, fraction?: number) {
    const prior = { dock, sideBacktestOpen, position, sidebar, watchlist, preferred: { ...preferred } };
    if (panel === 'watchlist') watchlist = visible;
    if (panel === 'indicators') sidebar = visible;
    if (panel === 'pine') {
      if (visible) dock = 'pine';
      else if (dock === 'pine') dock = 'closed';
    }
    if (panel === 'backtest') {
      if (nextPosition) { position = nextPosition; fitDockToPosition(); }
      if (position !== 'bottom') sideBacktestOpen = visible;
      else if (visible) dock = 'backtest';
      else if (dock === 'backtest') dock = 'closed';
    }
    if (fraction) {
      const key = panel === 'indicators' ? 'indicator' : panel === 'watchlist' ? 'watchlist'
        : panel === 'pine' || position === 'bottom' ? 'dock' : 'report';
      preferred[key] = clamp(fraction * (key === 'dock' ? window.innerHeight : root.clientWidth), minimumSizes[key], maximumSizes[key]);
    }
    update();
    return () => {
      ({ dock, sideBacktestOpen, position, sidebar, watchlist, preferred } = prior);
      update();
    };
  }

  return { open, toggleSidebar, syncBacktest, enterArchive, leaveArchive, snapshot, restore, panelState, focusedPanel, temporaryPanel,
    backtestPosition: () => position, setBacktestPosition };
}
