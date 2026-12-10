import { getLocale } from './i18n';

type ProviderName = { symbol: string; nameEn?: string | null };

const englishNames = new Map<string, string>();
const listeners = new Set<(changed: ReadonlySet<string>) => void>();

export function symbolDisplayName(symbol: string, rawName?: string, nameEn?: string | null, locale = getLocale()): string {
  // The Longbridge SDK provides simplified Chinese, traditional Chinese and English names.
  if (locale === 'ja') return symbol;
  if (locale === 'en') return nameEn?.trim() || englishNames.get(symbol) || symbol;
  return rawName || symbol;
}

export function rememberProviderSymbolNames(items: readonly ProviderName[]) {
  const changed = new Set<string>();
  for (const { symbol, nameEn } of items) {
    const name = typeof nameEn === 'string' && nameEn.trim();
    if (!name || englishNames.get(symbol) === name) continue;
    englishNames.set(symbol, name);
    changed.add(symbol);
  }
  if (changed.size) for (const listener of listeners) listener(changed);
}

export function hasProviderSymbolName(symbol: string) {
  return englishNames.has(symbol);
}

export function onProviderSymbolNamesChange(listener: (changed: ReadonlySet<string>) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
