import { workspaceStorage } from './workspace-storage';
import { ColorType, type ChartOptions, type DeepPartial } from 'lightweight-charts';
import { onWorkbenchPreferencesChange, workbenchPreferences } from './workbench-preferences';

export type Appearance = 'light' | 'dark' | 'system';

const storageKey = 'local-indicator-workbench.appearance.v1';
const chartColors = {
  background: '--surface',
  foreground: '--chart-foreground',
  text: '--chart-text',
  grid: '--chart-grid',
  border: '--chart-border',
  crosshair: '--chart-crosshair',
  crosshairLabel: '--chart-crosshair-label',
  paneHover: '--accent-border',
  rising: '--chart-rising',
  falling: '--chart-falling',
  closing: '--chart-closing',
  line: '--chart-line',
} as const;

type ChartPalette = Record<keyof typeof chartColors, string>;
type NativeAppearance = { __TAURI__?: { window?: { getCurrentWindow: () => {
  setTheme: (mode: Exclude<Appearance, 'system'> | null) => Promise<void>;
} } } };

let preference: Appearance = 'light';
let systemDark: MediaQueryList | undefined;
let palette: ChartPalette;
const listeners = new Set<(colors: ChartPalette) => void>();

function isAppearance(value: unknown): value is Appearance {
  return value === 'light' || value === 'dark' || value === 'system';
}

function applyAppearance() {
  const root = document.documentElement;
  const { density, textSize, priceColors } = workbenchPreferences();
  root.dataset.uiDensity = density;
  root.dataset.uiText = textSize;
  root.dataset.priceColors = priceColors;
  root.dataset.appearance = preference;
  root.dataset.theme = preference === 'system' ? (systemDark?.matches ? 'dark' : 'light') : preference;
  for (const choice of document.querySelectorAll<HTMLInputElement>('[name="appearance-choice"]')) {
    choice.checked = choice.value === preference;
  }
  const style = getComputedStyle(root);
  palette = Object.fromEntries(Object.entries(chartColors).map(([role, variable]) =>
    [role, style.getPropertyValue(variable).trim()])) as ChartPalette;
  if (priceColors === 'red-up') [palette.rising, palette.falling] = [palette.falling, palette.rising];
  for (const listener of listeners) listener(palette);
}

function syncWindowAppearance() {
  const nativeWindow = (window as Window & NativeAppearance).__TAURI__?.window?.getCurrentWindow();
  void nativeWindow?.setTheme(preference === 'system' ? null : preference).catch(() => {
    // The workbench can render its own appearance if the native window does not support it.
  });
}

function initialize() {
  if (systemDark) return;
  systemDark = matchMedia('(prefers-color-scheme: dark)');
  onWorkbenchPreferencesChange(applyAppearance);
  systemDark.addEventListener('change', () => { if (preference === 'system') applyAppearance(); });
  try {
    const saved = workspaceStorage.getItem(storageKey);
    if (isAppearance(saved)) preference = saved;
  } catch {
    // A restricted storage context can still choose an appearance for this session.
  }
  for (const choice of document.querySelectorAll<HTMLInputElement>('[name="appearance-choice"]')) {
    choice.addEventListener('change', () => { if (choice.checked && isAppearance(choice.value)) setAppearance(choice.value); });
  }
  applyAppearance();
  syncWindowAppearance();
}

export function setAppearance(value: Appearance) {
  initialize();
  if (preference === value) return;
  preference = value;
  try {
    workspaceStorage.setItem(storageKey, preference);
  } catch {
    // Keep the selection for the current session.
  }
  applyAppearance();
  syncWindowAppearance();
}

export function chartPalette() {
  initialize();
  return palette;
}

export function onAppearanceChange(listener: (colors: ChartPalette) => void) {
  initialize();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function chartAppearance({ background, border, crosshair, crosshairLabel, grid, paneHover, text }: ChartPalette): DeepPartial<ChartOptions> {
  return {
    layout: {
      background: { type: ColorType.Solid, color: background }, textColor: text,
      fontSize: workbenchPreferences().textSize === 'large' ? 14 : 12,
      panes: { separatorColor: border, separatorHoverColor: paneHover, enableResize: true },
    },
    grid: { vertLines: { color: grid }, horzLines: { color: grid } },
    crosshair: {
      vertLine: { color: crosshair, labelBackgroundColor: crosshairLabel },
      horzLine: { color: crosshair, labelBackgroundColor: crosshairLabel },
    },
    leftPriceScale: { borderColor: border },
    rightPriceScale: { borderColor: border },
    timeScale: { borderColor: border },
  };
}

export function pineColor(value: unknown, fallback: string) {
  if (typeof value !== 'string' || !value) return fallback;
  if (value.length !== 7 && value.length !== 9) return value;
  // PineTS resolves chart.fg_color and chart.bg_color to fixed hex values, including optional alpha.
  const base = value.slice(0, 7).toLowerCase();
  if (base === '#d1d4dc') return chartPalette().foreground + value.slice(7);
  if (base === '#1e293b') return chartPalette().background + value.slice(7);
  return value;
}
