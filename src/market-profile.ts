import { marketSelection } from './market-feed';

export type MarketProfileStatus = 'available' | 'unavailable' | 'error';

export interface MarketReference {
  nameCn: string | null;
  nameEn: string | null;
  nameHk: string | null;
  exchange: string | null;
  currency: string | null;
  board: string | null;
  lotSize: number | null;
  totalShares: number | null;
  circulatingShares: number | null;
  hkShares: number | null;
  epsTtm: number | null;
  bookValuePerShare: number | null;
}

export interface MarketMetrics {
  marketCap: number | null;
  peTtm: number | null;
  priceToBook: number | null;
  dividendYieldPercent: number | null;
  ytdChangePercent: number | null;
}

export interface MarketProfileData {
  symbol: string;
  reference: MarketReference | null;
  referenceStatus: MarketProfileStatus;
  metrics: MarketMetrics | null;
  metricsStatus: MarketProfileStatus;
}

export interface MarketProfile extends MarketProfileData {
  fetchedAt: number;
}

interface ProfileRequest {
  refresh: boolean;
  signal: AbortSignal;
}

const maxProfiles = 48;
const profileLifetime = 180_000;
const partialLifetime = 30_000;

export function createMarketProfileCache(fetchProfile: (symbol: string) => Promise<MarketProfileData>) {
  const cache = new Map<string, MarketProfile>();
  const pending = new Map<string, Promise<MarketProfile>>();

  return {
    get(symbol: string) {
      return cache.get(symbol);
    },
    async load(input: string, { refresh, signal }: ProfileRequest): Promise<MarketProfile> {
      signal.throwIfAborted();
      const { symbol } = marketSelection(input, '1D');
      const saved = cache.get(symbol);
      const lifetime = saved?.referenceStatus === 'error' || saved?.metricsStatus === 'error' ? partialLifetime : profileLifetime;
      let request = pending.get(symbol);
      if (!request && !refresh && saved && Date.now() - saved.fetchedAt < lifetime) return saved;
      if (!request) {
        request = fetchProfile(symbol).then((result) => {
          if (result?.symbol !== symbol) throw new Error('长桥返回了不匹配的标的资料。');
          const profile = { ...result, fetchedAt: Date.now() };
          cache.delete(symbol);
          cache.set(symbol, profile);
          if (cache.size > maxProfiles) cache.delete(cache.keys().next().value!);
          return profile;
        }).finally(() => pending.delete(symbol));
        pending.set(symbol, request);
      }
      const profile = await request;
      signal.throwIfAborted();
      return profile;
    },
  };
}
