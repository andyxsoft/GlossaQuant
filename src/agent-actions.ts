import {agentPage, AgentOperationError} from './agent-workspace';
import type {ViewTarget} from './agent-views';
import {watchlistDifference, type Change} from './agent-watchlist';
import type {ScanTicket,ScanRequest} from './agent-scan';
import type {AlertCondition,AlertFrequency} from './alerts-workspace';
import type {ScriptAlertInput} from './script-alerts';
import type {WatchlistAlertRule} from './watchlist-alerts';
import type {Watchlists} from './symbols';
import { workbenchHost as desktopBridge } from './workbench-host';
import {t} from './i18n';

type Command={request_id:string;target:ViewTarget};
type Alert={condition:AlertCondition;threshold:number} & (
  {kind:'price';symbol:string}|{kind:'watchlist';scope_id:string;section_id?:string}|
  {kind:'script';instance_id:string;plot:string});
export type WorkspaceAction=
  | {method:'preview_watchlist_change';args:Command & Change}
  | {method:'apply_watchlist_change';args:{request_id:string;preview_id:string}}
  | {method:'start_screener';args:Command & {scan:ScanRequest}}
  | {method:'get_screener_scan';args:{scan_id:string;offset?:number;limit?:number}}
  | {method:'cancel_screener';args:{scan_id:string}}
  | {method:'prepare_alert';args:Command & {alert:Alert;frequency:AlertFrequency}}
  | {method:'get_alert_request';args:{request_id:string}};
type Rule={id:number;status:string};
interface Ports {
  watchlist:{agentState():Watchlists;agentReplace(a:Watchlists,b:Watchlists):Promise<boolean>};
  guard(target:ViewTarget):void;
  check(results?:HTMLDialogElement):void;
  script(id:string,plot:string):Omit<ScriptAlertInput,'condition'|'frequency'>|undefined;
  scanner(kind:ScanRequest['kind']):Promise<{agentStart(request:ScanRequest):ScanTicket}>;
}
type Scope='watchlist'|'screener'|'alerts';
type Access={epoch:string;actions:Record<Scope,boolean>};
type Receipt={key:string;epoch:string;status:string;data:Record<string,unknown>;expires:number;
  commit?:()=>Promise<void>;cancel?:()=>void};
const fail=(code:string,message:string):never=>{throw new AgentOperationError(code,message);};
const compare=(value:unknown)=>JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([,item])=>item!=null).sort(([a],[b])=>a.localeCompare(b))) : v);

function confirmAction(summary:string,action:Receipt,commit:()=>Promise<void>) {
  // The caller checks all open dialogs immediately before this synchronous step.
  const dialog=document.createElement('dialog');
  dialog.id='agent-action-confirm';
  const heading=document.createElement('h2');
  heading.textContent=t('确认 Agent 操作');
  const text=document.createElement('p');
  text.textContent=summary;
  const no=document.createElement('button');
  no.className='button subtle';no.textContent=t('取消');no.autofocus=true;
  const yes=document.createElement('button');
  yes.className='button primary';yes.textContent=t('确认');yes.dataset.commit='true';
  dialog.append(heading,text,no,yes);
  document.body.append(dialog);
  action.status='pending_confirmation';
  const timer=setTimeout(()=>{if(action.status==='pending_confirmation'){action.status='expired';dialog.close();}},Math.max(1,action.expires-Date.now()));
  action.cancel=()=>dialog.close();
  dialog.onclose=()=>{
    clearTimeout(timer);
    if(action.status==='pending_confirmation') action.status='cancelled';
    action.commit=undefined;action.cancel=undefined;
    dialog.remove();
  };
  no.onclick=()=>dialog.close();
  yes.onclick=async()=>{
    if(action.status!=='pending_confirmation')return;
    yes.disabled=no.disabled=true;
    action.status='submitting';
    try {await commit();dialog.close();}
    catch(error){
      action.status='rejected';
      text.textContent=error instanceof Error?error.message:String(error);
      action.data.error=text.textContent;
      no.disabled=false;yes.hidden=true;
    }
  };
  dialog.showModal();
}

export function createAgentActions(ports:Ports){
  const records=new Map<string,Receipt>();
  const scans=new Map<string,{scan:ScanTicket;epoch:string}>();
  function checkAction(epoch:string){
    for(const entry of scans.values()){
      if(entry.epoch!==epoch) continue;
      const results=entry.scan.resultDialog();
      if(results) return ports.check(results);
    }
    ports.check();
  }
  const invoke=<T>(command:string,args:Record<string,unknown>={})=>desktopBridge!.core.invoke<T>(command,args);
  async function access(scope?:Scope,epoch?:string){
    const {access}=await invoke<{access?:Access}>('agent_control_info');
    if(!access || (epoch && epoch!==access.epoch) || (scope && !access.actions[scope]))
      return fail('permission_required','当前操作许可已失效，请重新核实工作台授权。');
    return access.epoch;
  }
  function reply(receipt:Receipt){
    if(Date.now()>receipt.expires && ['preview','pending_confirmation'].includes(receipt.status)){
      receipt.status='expired';receipt.cancel?.();receipt.commit=undefined;
    }
    return {...receipt.data,status:receipt.status};
  }
  function record(id:string,key:string,epoch:string,data:object){
    if(records.size>=128){
      const first=[...records].find(([,entry])=>!['pending_confirmation','submitting','running'].includes(entry.status));
      if(!first)return fail('workspace_busy','待处理操作过多。');
      records.delete(first[0]);
    }
    const entry:Receipt={key,epoch,status:'preview',expires:Date.now()+120000,data:{request_id:id,...data}};
    records.set(id,entry);return entry;
  }
  function queryScan(id:string,options:{offset?:number;limit?:number},cancel=false){
    const scan=scans.get(id)?.scan;
    if(!scan)return fail('scan_not_found','当前页没有此扫描。');
    if(cancel && scan.status==='running') scan.cancel();
    const {cancel:_,resultDialog,rows,...details}=scan;
    return {...details,scan_id:id,complete:scan.status==='completed',...agentPage(rows,options)};
  }
  const affected=async(listId:string,sections:Set<string>)=>{
    const {rules}=await invoke<{rules:WatchlistAlertRule[]}>('list_watchlist_alerts');
    return rules.filter(rule=>rule.listId===listId && (!rule.sectionId||sections.has(rule.sectionId)))
      .map(({id,name,status})=>({id,name,status}));
  };
  function alertInfo(alert:Alert,frequency:AlertFrequency){
    const {condition,threshold}=alert;
    if(alert.kind==='price')return {list:'list_alerts',create:'create_alert',
      input:{symbol:alert.symbol,condition,price:threshold,frequency},symbols:undefined};
    if(alert.kind==='watchlist'){
      const group=ports.watchlist.agentState().groups.find(item=>'watchlist:'+item.id===alert.scope_id);
      const section=group?.sections?.find(item=>item.id===alert.section_id);
      const symbols=group?.items.filter(item=>!alert.section_id || item.sectionId===alert.section_id).map(item=>item.symbol);
      if(!group || !symbols?.length || (alert.section_id && !section)) return fail('watchlist_scope_not_found','找不到目标自选或成员。');
      return {list:'list_watchlist_alerts',create:'create_watchlist_alert',symbols,
        input:{listId:group.id,sectionId:section?.id,name:group.name+(section?' · '+section.name:''),condition,threshold,frequency}};
    }
    const script=ports.script(alert.instance_id,alert.plot);
    if(!script)return fail('script_changed','找不到可用的主图脚本实例。');
    return {list:'list_script_alerts',create:'create_script_alert',symbols:undefined,
      input:{...script,market:{...script.market,tradeSessions:script.market.tradeSessions??'intraday'},condition:{kind:'plot',plot:alert.plot,comparison:condition,threshold},frequency,realtime:false}};
  }
  async function existing(info:ReturnType<typeof alertInfo>){
    const {rules}=await invoke<{rules:(Rule&Record<string,unknown>)[]}>(info.list);
    return rules.find(rule=>rule.status!=='expired' && rule.status!=='triggered' && !rule.expiresAt &&
      Object.entries(info.input).every(([key,value])=>compare(rule[key]??null)===compare(value??null)));
  }
  function saved(entry:Receipt,rule:Rule,status:string){
    entry.status=status;
    entry.data.rule_id=rule.id;
    entry.data.rule_status=rule.status;
    entry.data.enabled=rule.status==='active';
  }
  return async function handle(request:WorkspaceAction,check:()=>Promise<void>){
    const epoch=await access();
    for(const entry of records.values()){
      if (entry.epoch!==epoch && ['preview','pending_confirmation'].includes(entry.status)){
        entry.status='expired';entry.cancel?.();entry.commit=undefined;
      }
    }
    if(request.method==='get_screener_scan')return queryScan(request.args.scan_id,request.args);
    if(request.method==='cancel_screener')return queryScan(request.args.scan_id,{},true);
    const id=request.args.request_id,prior=records.get(id);
    const key=JSON.stringify(request);
    if(prior && prior.epoch!==epoch){
      prior.cancel?.();
      return fail('permission_required','请求所属授权已失效。');
    }
    if(request.method==='get_alert_request'){
      if(!prior || !prior.data.alert)return fail('request_not_found','本页无此提醒请求。');
      return reply(prior);
    }
    if(request.method==='apply_watchlist_change'){
      if(!prior || prior.data.preview_id!==request.args.preview_id)return fail('preview_not_found','没有匹配的自选预览。');
      if(reply(prior).status==='preview' && prior.commit){
        await check();
        checkAction(epoch);
        if(prior.data.confirmation_required)confirmAction(String(prior.data.summary),prior,prior.commit);
        else {
          prior.status='submitting';
          try{await prior.commit();}catch(error){prior.status='rejected';throw error;}
        }
      }
      return reply(prior);
    }
    if(prior){
      if(prior.key!==key)return fail('request_conflict','请求号已用于其他内容。');
      return prior.data.scan_id ? queryScan(String(prior.data.scan_id),{}) : reply(prior);
    }
    const {target}=request.args;
    ports.guard(target);
    if(request.method==='start_screener'){
      const view=await ports.scanner(request.args.scan.kind);
      await check();ports.guard(target);
      const scan=view.agentStart(request.args.scan);
      if(scans.size>=32)scans.delete(scans.keys().next().value!);
      scans.set(scan.id,{scan,epoch});
      record(id,key,epoch,{scan_id:scan.id});
      return queryScan(scan.id,{});
    }
    checkAction(epoch);
    if(request.method==='preview_watchlist_change'){
      const before=ports.watchlist.agentState();
      const {next,group,section,diff}=watchlistDifference(before,request.args);
      const sections=new Set([...group.items.filter(i=>diff.removed.includes(i.symbol)).map(i=>i.sectionId??''),section?.id??'']);
      const rules=await affected(group.id,sections);
      await check();ports.guard(target);
      const summary=[group.name,section?.name,diff.added.length?'加入 '+diff.added.join('、'):'',
        diff.removed.length?'移除 '+diff.removed.join('、'):'',diff.skipped.length?'跳过 '+diff.skipped.join('、'):'',
        '影响此范围的后续筛选。关联提醒 '+(rules.map(r=>r.name+' #'+r.id).join('、')||'无')].filter(Boolean).join('\n');
      const entry=record(id,key,epoch,{...diff,affected_alerts:rules,preview_id:crypto.randomUUID(),summary});
      entry.commit=async()=>{
        if(compare(await affected(group.id,sections))!==compare(rules))return fail('watchlist_changed','关联提醒已改变，请重新预览。');
        await access('watchlist',epoch);
        ports.guard(target);
        if(Date.now()>entry.expires || ports.watchlist.agentState()!==before ||
          ((diff.added.length||diff.removed.length) && !await ports.watchlist.agentReplace(before,next)))
          return fail('watchlist_changed','自选已改变或预览过期，请重新读取。');
        entry.status='applied';entry.commit=undefined;
      };
      return reply(entry);
    }
    const {alert,frequency}=request.args;
    const info=alertInfo(alert,frequency);
    const duplicate=await existing(info);
    const notifications=await invoke<boolean>('get_alert_notifications_enabled');
    await check();ports.guard(target);checkAction(epoch);
    const entry=record(id,key,epoch,{alert,frequency,notifications});
    if(duplicate){saved(entry,duplicate,'existing');return reply(entry);}
    const title=alert.kind==='price'?alert.symbol:alert.kind==='watchlist' && 'name' in info.input?info.input.name:
      'scriptName' in info.input?info.input.scriptName+' · '+info.input.market.symbol+' '+info.input.market.period+
      ' · 收盘 '+(alert.kind==='script'?alert.plot:'')+'\n'+JSON.stringify(info.input.inputs):'';
    const summary=[title,({above:'高于',below:'低于',crossesAbove:'上穿',crossesBelow:'下穿'})[alert.condition]+' '+alert.threshold+(alert.kind==='watchlist'?'%':''),
      frequency==='once'?'仅一次':'重复','沿用工作台监控时段和免打扰设置。系统通知'+(notifications?'已开启':'已关闭')].join('\n');
    confirmAction(summary,entry,async()=>{
      const found=await existing(info);
      await access('alerts',epoch);
      ports.guard(target);
      if(Date.now()>entry.expires || compare(info)!==compare(alertInfo(alert,frequency)))return fail('alert_changed','条件已变更，请重新准备。');
      if(found){saved(entry,found,'existing');return;}
      const rule=await invoke<Rule>(info.create,{input:info.input,...(info.symbols && {symbols:info.symbols})});
      saved(entry,rule,'created');
    });
    return reply(entry);
  };
}
