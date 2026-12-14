export type MarketRegion = 'global' | 'mainland';
export type RouteMode = MarketRegion | 'auto';
export type RouteProbe = { apiMs: number | null; quoteMs: number | null };
export interface MarketHealth {
  mode: RouteMode;
  active: MarketRegion;
  custom: boolean;
  measurements: Record<MarketRegion, RouteProbe | null>;
  recommended: MarketRegion | null;
  reason: 'region' | 'language' | 'available' | 'latency' | 'failure' | 'unavailable';
  probeAge: number | null;
  pushAge: number | null;
  switchAge: number | null;
  failures: number;
  lastFault: [number, MarketRegion, 'handshake' | 'stream' | 'history' | 'probe'] | null;
  recovering: boolean;
  checkAge: number | null;
  repairAge: number | null;
  checkedSources: number;
  repaired: number;
  pending: number;
}

// Use explicit local preferences. Never infer a country from a bare language,
// query a location service, or send raw locales and time zones to the backend.
export function routeEnvironment(
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  locale = navigator.languages?.[0] || navigator.language,
  online = navigator.onLine,
) {
  let region: MarketRegion | undefined;
  let language: MarketRegion | undefined;
  if (['Asia/Shanghai', 'Asia/Urumqi', 'Asia/Chongqing', 'Asia/Harbin'].includes(zone)) region = 'mainland';
  else if (/^(America|Europe|Australia|Africa|Pacific|Asia)\//.test(zone)) region = 'global';
  try {
    const tag = new Intl.Locale(locale);
    if (!region && tag.region) region = tag.region === 'CN' ? 'mainland' : 'global';
    if (tag.language === 'zh' && (tag.region === 'CN' || (!tag.region && tag.script === 'Hans'))) language = 'mainland';
    else if (tag.region || tag.script === 'Hant') language = 'global';
  } catch { /* An unavailable locale leaves network measurements in charge. */ }
  return { region, language, online };
}
