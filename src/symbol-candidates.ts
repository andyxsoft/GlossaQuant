import { symbolCatalog, type SymbolItem, type SymbolMarket } from './symbols';
import type { SymbolAssetKind } from './symbol-search-facets';

export type BrowseMarket = SymbolMarket | 'JP' | 'KR';

interface DirectorySymbol {
  code: string;
  name: string;
  assetKind?: SymbolAssetKind;
  aliases?: readonly string[];
}

export interface CandidateGroup {
  market: Exclude<BrowseMarket, 'all'>;
  title: string;
  items: readonly SymbolItem[];
  directory?: readonly DirectorySymbol[];
}

const bySymbol = new Map(symbolCatalog.map((item) => [item.symbol, item]));

function known(...symbols: string[]): SymbolItem[] {
  return symbols.flatMap((symbol) => bySymbol.get(symbol) ?? []);
}

const groups: readonly CandidateGroup[] = [
  {
    market: 'US', title: '美股',
    items: known('.SPX.US', 'QQQ.US', 'NVDA.US', 'AAPL.US', '.IXIC.US', 'SPY.US', 'MSFT.US', 'AMZN.US', 'TSLA.US'),
  },
  {
    market: 'HK', title: '港股',
    items: [
      ...known('HSI.HK'),
      { symbol: '2800.HK', assetKind: 'fund', name: '盈富基金', aliases: ['Tracker Fund', '恒指 ETF'] },
      ...known('700.HK', 'HSTECH.HK'),
      { symbol: '3033.HK', assetKind: 'fund', name: '南方恒生科技 ETF', aliases: ['CSOP HS TECH', '恒科 ETF'] },
      ...known('9988.HK', '1211.HK', '1810.HK', '388.HK'),
    ],
  },
  {
    market: 'CN', title: 'A 股',
    items: known('000300.SH', '510300.SH', '600519.SH', '000001.SH', '399006.SZ', '159915.SZ', '300750.SZ', '002594.SZ'),
  },
  {
    market: 'KR', title: '韩股',
    items: [
      { symbol: 'EWY.US', assetKind: 'fund', name: 'iShares MSCI 韩国 ETF', aliases: ['iShares MSCI South Korea', '韩国指数', 'Korea ETF'] },
      { symbol: 'KB.US', assetKind: 'stock', name: 'KB 金融集团 ADR', aliases: ['KB Financial', '韩国国民银行'] },
      { symbol: 'PKX.US', assetKind: 'stock', name: '浦项控股 ADR', aliases: ['POSCO Holdings', '浦项钢铁'] },
    ],
    directory: [
      { code: '005930', assetKind: 'stock', name: '三星电子', aliases: ['Samsung Electronics', '삼성전자'] },
      { code: '000660', assetKind: 'stock', name: 'SK 海力士', aliases: ['SK Hynix', 'SK 하이닉스'] },
      { code: '069500', assetKind: 'fund', name: 'KODEX 200 ETF', aliases: ['KOSPI 200', '韩国指数'] },
    ],
  },
  {
    market: 'JP', title: '日股',
    items: [
      { symbol: 'EWJ.US', assetKind: 'fund', name: 'iShares MSCI 日本 ETF', aliases: ['iShares MSCI Japan', '日本指数', 'Japan ETF'] },
      { symbol: 'TM.US', assetKind: 'stock', name: '丰田汽车 ADR', aliases: ['Toyota Motor', 'トヨタ自動車'] },
      { symbol: 'SONY.US', assetKind: 'stock', name: '索尼集团 ADR', aliases: ['Sony Group', 'ソニーグループ'] },
    ],
    directory: [
      { code: '7203', assetKind: 'stock', name: '丰田汽车', aliases: ['Toyota Motor', 'トヨタ自動車'] },
      { code: '6758', assetKind: 'stock', name: '索尼集团', aliases: ['Sony Group', 'ソニーグループ'] },
      { code: '8306', assetKind: 'stock', name: '三菱日联金融集团', aliases: ['MUFG', 'Mitsubishi UFJ', '三菱ＵＦＪ'] },
      { code: '9984', assetKind: 'stock', name: '软银集团', aliases: ['SoftBank Group', 'ソフトバンクグループ'] },
    ],
  },
  {
    market: 'SG', title: '新加坡', items: [],
    directory: [
      { code: 'D05.SG', assetKind: 'stock', name: '星展集团', aliases: ['DBS Group'] },
      { code: 'O39.SG', assetKind: 'stock', name: '华侨银行', aliases: ['OCBC Bank'] },
      { code: 'U11.SG', assetKind: 'stock', name: '大华银行', aliases: ['United Overseas Bank', 'UOB'] },
      { code: 'ES3.SG', assetKind: 'fund', name: 'SPDR 新加坡 STI 指数 ETF', aliases: ['Straits Times Index', 'STI ETF'] },
    ],
  },
];

const normalize = (input: string) => input.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

export function browseCandidates(market: BrowseMarket, query: string): readonly CandidateGroup[] {
  const selected = market === 'all' ? groups : groups.filter((group) => group.market === market);
  const term = normalize(query);
  if (!term) return selected;
  const matches = (...words: string[]) => words.some((word) => normalize(word).includes(term));
  return selected.flatMap((group) => {
    if (matches(group.title)) return [group];
    const items = group.items.filter(({ symbol, name, aliases = [] }) => matches(symbol, name, ...aliases));
    const directory = group.directory?.filter(({ code, name, aliases = [] }) => matches(code, `${code}.${group.market}`, name, ...aliases));
    return items.length || directory?.length ? [{ ...group, items, directory }] : [];
  });
}
