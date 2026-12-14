import { AgentOperationError } from './agent-workspace';
import { exactSymbol, symbolCatalog, type Watchlists } from './symbols';

export type Change = {scope_id:string; section_id?:string; operation:'add'|'remove'; symbols:string[]};
export function watchlistDifference(state:Watchlists,args:Change) {
  const group=state.groups.find(item=>'watchlist:'+item.id===args.scope_id);
  const section=group?.sections?.find(item=>item.id===args.section_id);
  if(!group || (args.section_id && !section)) throw new AgentOperationError('watchlist_scope_not_found','未找到目标列表或分组。');
  const codes=[...new Set(args.symbols)];
  const added:string[]=[],removed:string[]=[],existing:string[]=[],skipped:string[]=[];
  const items=[...group.items];
  for(const symbol of codes){
    if (exactSymbol(symbol)!==symbol) throw new AgentOperationError('invalid_market_symbol','请先确认完整代码。');
    const index=items.findIndex(item=>item.symbol===symbol);
    if(args.operation==='add'){
      if(index>=0) {
        (section && items[index].sectionId!==section.id ? skipped : existing).push(symbol);
        continue;
      }
      const item=symbolCatalog.find(item=>item.symbol===symbol) ?? {symbol,name:symbol};
      items.push({...item,sectionId:section?.id});
      added.push(symbol);
    }else if(index<0 || (section && items[index].sectionId!==section.id)) skipped.push(symbol);
    else { items.splice(index,1);removed.push(symbol); }
  }
  if(!items.length && removed.length) throw new AgentOperationError('clear_forbidden','不支持清空自选列表。');
  const next={...state,groups:state.groups.map(item=>item===group?{...group,items}:item)};
  return {next,group,section,diff:{scope_id:args.scope_id,list:group.name,section:section?.name,
    added,removed,existing,skipped,confirmation_required:args.operation==='remove'||codes.length>1}};
}
