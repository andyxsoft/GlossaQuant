// A reviewed bundle. Dates describe our review window, not the issuer's listing dates.
type Market = 'US' | 'HK' | 'CN' | 'SG';
type Listing = { symbol: string; exchange: string; security_type: string; status?: 'active'|'retired' };
type Group = { issuer_id: string; evidence: string; listings: Listing[]; crossMarket: boolean;
  verified_on?: string; review_by?: string };
type Bundle = { version: string; verified_on: string; review_by: string; groups: Group[] };
const listing = (symbol: string, exchange: string, security_type: string): Listing => ({ symbol, exchange, security_type });
export const listingBundle: Bundle = {
  version: '2026-12-14.1', verified_on: '2026-12-14', review_by: '2027-12-14',
  groups: [
    {issuer_id: 'alibaba', crossMarket:true, evidence:'https://www.alibabagroup.com/en-US/faqs-investor-information',
      listings:[listing('9988.HK','HKEX','ordinary'),listing('BABA.US','NYSE','ADS')]},
    {issuer_id: 'jd', crossMarket:true, evidence:'https://ir.jd.com/system/files-encrypted/nasdaq_kms/assets/2026/04/17/11-33-24/Form%2020-F%20for%20JD%20filed%2004162026.pdf',
      listings:[listing('9618.HK','HKEX','class_A'),listing('JD.US','NASDAQ','ADS')]},
    {issuer_id: 'byd', crossMarket:true, evidence:'https://en.byd.com/news_category/global/page/73/',
      listings:[listing('1211.HK','HKEX','H_share'),listing('002594.SZ','SZSE','A_share')]},
    {issuer_id: 'nio', crossMarket:true, evidence:'https://ir.nio.com/resources/investor-faqs',
      listings:[listing('9866.HK','HKEX','ordinary'),listing('NIO.US','NYSE','ADS'),listing('NIO.SG','SGX','ordinary')]},
    {issuer_id:'alphabet', crossMarket:false, evidence:'https://abc.xyz/investor/faqs-and-general-information/default.aspx',
      listings:[listing('GOOGL.US','NASDAQ','class_A'),listing('GOOG.US','NASDAQ','class_C')]},
    {issuer_id:'direxion', crossMarket:false, evidence:'https://www.direxion.com/product/daily-ftse-china-bull-bear-3x-etfs',
      listings:[listing('YINN.US','NYSEARCA','bull_3x_etf'),listing('YANG.US','NYSEARCA','bear_3x_etf')]},
  ],
};

const exchanges: Record<string,[string,Market]> = {HKEX:['HK','HK'], NASDAQ:['US','US'], NYSE:['US','US'],
  NYSEARCA:['US','US'], SZSE:['SZ','CN'], SSE:['SH','CN'], SGX:['SG','SG']};
function date(value:string) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0,10) === value;
}
type RecordInfo = Listing & {market:Market; issuer_id:string; evidence:string; verified_on:string; review_by:string; crossMarket:boolean };

export function compileDirectory(bundle: Bundle, catalog: readonly {symbol:string;assetKind?:string}[],
  today = () => new Date().toISOString().slice(0,10)) {
  const {version} = bundle;
  const issuers = new Set<string>();
  const items = new Map<string, RecordInfo>();
  if (!/^[\d.-]{1,40}$/.test(version) || !bundle.groups.length) throw Error('无效证券目录版本');
  for (const group of bundle.groups) {
    const {issuer_id, evidence, crossMarket} = group;
    const verified_on = group.verified_on ?? bundle.verified_on;
    const review_by = group.review_by ?? bundle.review_by;
    if (!date(verified_on) || !date(review_by) || verified_on >= review_by || !issuer_id || issuers.has(issuer_id)
      || new URL(evidence).protocol !== 'https:' || typeof crossMarket !== 'boolean'
      || group.listings.length < (crossMarket ? 2 : 1)) throw Error('无效证券关系或核实日期');
    issuers.add(issuer_id);
    for (const entry of group.listings) {
      const { symbol, exchange, status = 'active' } = entry;
      const [suffix,market] = exchanges[exchange] ?? [];
      const match = catalog.filter(row => row.symbol === symbol);
      if (!market || !symbol.endsWith('.'+suffix) || items.has(symbol) || match.length !== 1
        || (crossMarket && match[0].assetKind !== 'stock') || !entry.security_type || !['active','retired'].includes(status))
        throw Error('无效或重复的上市记录 '+symbol);
      items.set(symbol,{ ...entry, status, issuer_id, evidence, verified_on, review_by, crossMarket, market });
    }
  }
  function describe(symbol:string) {
    const row = items.get(symbol);
    if (!row) return {catalog_version:version,issuer_id:null,security_type:null,exchange:null,verified_on:null,evidence:null,
      listing_status:'unknown' as const};
    const {status,crossMarket, ...details} = row;
    const now = today();
    return { ...details, catalog_version:version, listing_status: status === 'retired' ? 'retired'
      : now < row.verified_on || now > row.review_by ? 'unverified' : 'active' };
  }
  function peers(symbol:string, market:Market) {
    const row=items.get(symbol);
    if (!row?.crossMarket || describe(symbol).listing_status !== 'active') return [];
    return [...items.values()].filter(entry => entry.issuer_id===row.issuer_id && entry.market===market
      && entry.symbol!==symbol && describe(entry.symbol).listing_status==='active').map(entry=>entry.symbol);
  }
  // No index or partial records become observable until the entire batch has passed validation.
  return {version,describe,peers};
}
