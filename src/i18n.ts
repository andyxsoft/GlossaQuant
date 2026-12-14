import { workspaceStorage } from './workspace-storage';
import { eastAsianMessages } from './locales/east-asian';
import { englishMessages, englishUiPatterns } from './locales/en';
import { japaneseChartResearchMessages } from './locales/japanese-chart-research';
import { japaneseDialogMessages } from './locales/japanese-dialogs';
import { japanesePineMessages } from './locales/japanese-pine';
import { workspaceUiMessages } from './locales/workspace-ui';

const locales = ['zh-CN', 'zh-TW', 'ja', 'ko', 'en'] as const;
export type Locale = typeof locales[number];
export type LocalePreference = Locale | 'system';
export type LocaleValues = Readonly<Record<string, string | number>>;

const storageKey = 'local-indicator-workbench.locale.v1';
const textExclusions = [
  'script', 'style', 'template', 'code', 'pre', 'textarea', '[contenteditable]', '[data-i18n-ignore]',
  '.indicator-name', '.watchlist-identity', '.symbol-result-identity', '.watchlist-group-select option',
  '#preset-grid', '.preset-grid label', '#pine-input-fields', '#dataset-title', '#backtest-select option',
  '#example option:not([value=""])', '#recent-research-runs button strong', '.user-script-label', '.chart-legend-title',
].join(',');
const dynamicChrome = [
  'button', 'label', 'legend', 'summary', 'th', 'optgroup', 'option', '[role="status"]', '[data-i18n]',
  '.indicator-tag', '#indicators .empty', '#current-market-symbol', '#symbol-dialog-title',
  '#watchlist-group-dialog', '.symbol-result-market', '#market-state', '#data-error',
  '#dataset-details', '#price-strip', '#study-chart-badge', '#community-count', '#chart-navigation-status',
  '#comparison-warning', '#backtest-metrics dt', '#backtest-settings', '#backtest-warning',
  '#trade-summary',
  '.replay-panel', '.chart-tools-status', '.chart-tool-magnet', '.chart-date-header h2',
  '.chart-legend-time',
].join(',');
const attributes = ['aria-label', 'aria-description', 'aria-valuetext', 'title', 'placeholder', 'alt', 'label'] as const;
const translatableAttributes = new Set<string>(attributes);
const workspaceMessages = new Map(workspaceUiMessages.map(([source, en, ja, ko]) => [source, { en, ja, ko }]));
const japaneseMessages = new Map(Object.entries({
  ...japaneseChartResearchMessages, ...japaneseDialogMessages, ...japanesePineMessages,
}));

type Translation = { source: string; display: string };
const textSources = new WeakMap<Text, Translation>();
const attributeSources = new WeakMap<Element, Map<string, Translation>>();
const listeners = new Set<(next: Locale) => void>();

let locale: Locale = 'zh-CN';
let preference: LocalePreference = 'system';
let initialized = false;
let toTraditional: ((source: string) => string) | undefined;

async function loadTraditional() {
  try {
    const { Converter } = await import('opencc-js/cn2t');
    toTraditional ??= Converter({ from: 'cn', to: 'twp' });
    return true;
  } catch {
    return false;
  }
}

function isLocale(value: string): value is Locale {
  return locales.some((supported) => supported === value);
}

function systemLocale(): Locale {
  for (const tag of [...navigator.languages, navigator.language]) {
    const [language, ...subtags] = tag.toLowerCase().split('-');
    if (language === 'zh') {
      if (subtags.includes('hans')) return 'zh-CN';
      return subtags.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part)) ? 'zh-TW' : 'zh-CN';
    }
    if (language === 'en' || language === 'ja' || language === 'ko') return language;
  }
  return 'en';
}

function englishSegment(source: string) {
  const exact = englishMessages.get(source) ?? workspaceMessages.get(source)?.en;
  if (exact !== undefined) return exact;
  for (const [pattern, replacement] of englishUiPatterns) {
    if (pattern.test(source)) return source.replace(pattern, replacement);
  }
  return source;
}

function localizedMessage(source: string, language: 'en' | 'ja' | 'ko') {
  const message = workspaceMessages.get(source)?.[language];
  if (language === 'en') return englishMessages.get(source) ?? message;
  return message ?? (language === 'ja' ? japaneseMessages.get(source) : undefined) ?? eastAsianMessages.get(source)?.[language];
}

function translate(source: string, englishFallback?: string, language = locale) {
  if (language === 'zh-CN' || !/\p{Script=Han}/u.test(source)) return source;
  if (language === 'zh-TW') {
    return toTraditional?.(source).replaceAll('資料接入', '資料來源') ?? source;
  }
  const content = source.trim();
  const translated = localizedMessage(content, language) ?? englishFallback ?? englishMessages.get(content)
    ?? content.split(' · ').map((segment) => localizedMessage(segment, language) ?? englishSegment(segment)).join(' · ');
  return translated === content ? source : source.replace(content, () => translated);
}

function formatMessage(message: string, values?: LocaleValues) {
  return values ? message.replace(/{([A-Za-z0-9_]+)}/g, (token, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : token) : message;
}

export function t(source: string, values?: LocaleValues) {
  return formatMessage(translate(source), values);
}

export function translateLabel([source, english]: readonly [string, string], language = locale, values?: LocaleValues) {
  return formatMessage(language === 'en' ? english : translate(source, english, language), values);
}

export function getLocale(): Locale {
  return locale;
}

export function getLocalePreference(): LocalePreference {
  return preference;
}

function translateText(node: Text, staticChrome: boolean) {
  const container = node.parentElement;
  if (!container || container.closest(textExclusions)) return;
  const previous = textSources.get(node);
  if (!previous && !staticChrome && !container.closest(dynamicChrome)) return;
  const original = previous?.display === node.data ? previous.source : node.data;
  const display = translate(original);
  if (previous || staticChrome || display !== original) {
    textSources.set(node, { source: original, display });
  }
  if (node.data !== display) node.data = display;
}

function translateAttribute(node: Element, attribute: string) {
  if (node.closest('[data-i18n-ignore], [contenteditable]')) return;
  const current = node.getAttribute(attribute);
  let tracked = attributeSources.get(node);
  if (current === null) {
    tracked?.delete(attribute);
    return;
  }
  const previous = tracked?.get(attribute);
  const original = previous?.display === current ? previous.source : current;
  const display = translate(original);
  if (!previous && display === original) return;
  if (!tracked) {
    tracked = new Map();
    attributeSources.set(node, tracked);
  }
  tracked.set(attribute, { source: original, display });
  if (current !== display) node.setAttribute(attribute, display);
}

function translateNode(node: Node, staticChrome: boolean) {
  if (node.nodeType === Node.TEXT_NODE) translateText(node as Text, staticChrome);
  else if (node instanceof Element) {
    for (const attribute of attributes) {
      if (node.hasAttribute(attribute)) translateAttribute(node, attribute);
    }
  }
}

function translateTree(root: Node, staticChrome = false) {
  translateNode(root, staticChrome);
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) translateNode(node, staticChrome);
}

export function translateChrome(root: ParentNode = document) {
  translateTree(root as Node);
}

export async function initializeLocale() {
  if (initialized) return;
  initialized = true;
  try {
    const saved = workspaceStorage.getItem(storageKey);
    if (saved && isLocale(saved)) preference = saved;
  } catch { /* App language can still change for this session. */ }
  locale = preference === 'system' ? systemLocale() : preference;
  if (locale === 'zh-TW' && !await loadTraditional()) locale = 'zh-CN';
  document.documentElement.lang = locale;
  // The initial HTML is app chrome. Later renders can contain user text and use the narrower allowlist.
  translateTree(document, true);
  const observer = new MutationObserver((records) => {
    for (const { type, target, attributeName, addedNodes } of records) {
      if (!target.isConnected) continue;
      if (type === 'attributes' && target instanceof Element && attributeName && translatableAttributes.has(attributeName)) {
        translateAttribute(target, attributeName);
      }
      if (type === 'characterData') translateNode(target, false);
      for (const node of addedNodes) {
        if (node.isConnected) translateTree(node);
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...attributes],
  });
  window.addEventListener('languagechange', refreshLocale);
}

function refreshLocale() {
  const next = preference === 'system' ? systemLocale() : preference;
  if (locale === next) return;
  if (next === 'zh-TW' && !toTraditional) {
    // Re-read the preference on completion in case another language won.
    void loadTraditional().then(ready => { if (ready) refreshLocale(); });
    return;
  }
  locale = next;
  document.documentElement.lang = locale;
  translateChrome();
  for (const notify of listeners) notify(locale);
}

export function setLocale(next: string) {
  void initializeLocale();
  if (next !== 'system' && !isLocale(next)) return;
  preference = next;
  try { workspaceStorage.setItem(storageKey, preference); } catch { /* Current app language remains usable. */ }
  refreshLocale();
}

export function onLocaleChange(listener: (next: Locale) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
