import type { ScreenerFilter } from './stock-screener-model';
import type { PineScreenerRow } from './pine-screener-model';

export type ScanRequest = {kind:'stock'|'pine'; previous_id?:string; scope_id?:string;
  market?:'US'|'HK'|'CN';filters?:ScreenerFilter[]; script_id?:string; period?:string;refresh?:boolean};

export function scanTicket(kind:ScanRequest['kind'], scope_id:string, details:object) {
  return {
    id:crypto.randomUUID(),kind,scope_id,started_at:new Date().toISOString(),details,
    status:'running',completed_at:undefined as string|undefined,
    progress:{checked:0} as {checked:number;total?:number},rows:[] as unknown[],error:undefined as string|undefined,
    // Never serialize a UI handle. Only the owner may allow a follow-up over its own settled results.
    resultDialog:():HTMLDialogElement|undefined=>undefined,
    cancel:()=>{},
  };
}
export type ScanTicket=ReturnType<typeof scanTicket>;
export function scanRow(row:PineScreenerRow) {
  const {symbol,warnings,error,...fields}=row;
  return {...fields,symbol:symbol.symbol,name:symbol.name,warnings:warnings.slice(0,10).map(w=>w.slice(0,520)),
    ...(error && {error:error.slice(0,520)})};
}
