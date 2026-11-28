import {forumSelector} from './citizenvoice_forum.js';
import {civicGuidanceSelector} from './citizenvoice_civic.js';
import {requestedNewsState} from './citizenvoice_whatsapp.js';
type CivicSelector=NonNullable<ReturnType<typeof civicGuidanceSelector>>;
type ForumSelector=NonNullable<ReturnType<typeof forumSelector>>;
import type {WalletAction} from './citizenvoice_wallet.js';
export type ServiceTask={kind:'wallet';action:WalletAction}|{kind:'data'}|{kind:'news';state?:string}|{kind:'civic';selector:CivicSelector}|{kind:'forum';selector:ForumSelector};
type HistoryRow={body?:unknown;source_body?:unknown;service_task?:unknown};
type Scopes={news:boolean;civic:boolean;forum?:boolean;wallet?:boolean;bills?:boolean;data?:boolean};
export type TaskCommand='list'|'news'|'civic'|'forum'|'wallet'|{key:string};
export function serviceTaskCommand(text:string):TaskCommand|null{
 const s=text.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
 if(/^(?:my tasks|recent services|recent tasks|continue a task|ayyukana)$/.test(s))return 'list';
 const selection=s.match(/^(?:resume task|continue task|ci gaba da aiki) ([a-z0-9:-]{1,160})$/);
 if(selection)return {key:selection[1]!};
 if(/^(?:resume news|continue news|continue my news|resume headlines|ci gaba da labarai)$/.test(s))return 'news';
 if(/^(?:resume guide|continue guide|resume civic guidance|continue civic guidance|ci gaba da bayani)$/.test(s))return 'civic';
 if(/^(?:resume forum|continue forum|continue forum updates|ci gaba da forum)$/.test(s))return 'forum';
 if(/^(?:resume wallet|continue wallet|ci gaba da duba asusu)$/.test(s))return 'wallet';
 return null;
}
const object=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
export function checkedServiceTask(value:unknown):ServiceTask|null{
 const v=object(value);
 if(v.kind==='wallet'&&typeof v.action==='string'&&['send','request','activity','airtime','utility'].includes(v.action)&&Object.keys(v).length===2)return {kind:'wallet',action:v.action as WalletAction};
 if(v.kind==='data'&&Object.keys(v).length===1)return {kind:'data'};
 if(v.kind==='news'&&Object.keys(v).every(k=>k==='kind'||k==='state')){
  if(v.state===undefined)return {kind:'news'};
  if(typeof v.state==='string'&&requestedNewsState(v.state)===v.state)return {kind:'news',state:v.state};
 }
 if(v.kind==='forum'&&Object.keys(v).length===2){
  const z=object(v.selector);
  if(z.kind==='rooms'&&Object.keys(z).length!==1||z.kind==='topics'&&Object.keys(z).length!==2)return null;
  const selector=z.kind==='rooms'?forumSelector('forum rooms'):z.kind==='topics'&&typeof z.room==='string'?forumSelector('forum '+z.room):null;
  if(selector)return {kind:'forum',selector};
 }
 if(v.kind==='civic'&&Object.keys(v).length===2){
  const z=object(v.selector);
  if(!Object.keys(z).every(k=>k==='article'||k==='room'||k==='state')||('article' in z)===('room' in z))return null;
  const state=typeof z.state==='string'&&requestedNewsState(z.state)===z.state?z.state:undefined;
  if(z.state!==undefined&&!state)return null;
  const selector=typeof z.article==='string'?civicGuidanceSelector('guide '+z.article):typeof z.room==='string'?civicGuidanceSelector('guidance '+z.room):null;
  if(selector&&((z.article&&selector.article===z.article)||(z.room&&selector.room===z.room)))return {kind:'civic',selector:{...selector,...(state?{state}:{})}};
 }
 return null;
}
export function taskCheckpoint(task:ServiceTask|undefined,text:string):ServiceTask|null{
 const checked=checkedServiceTask(task);if(!checked)return null;
 if(checked.kind==='news'&&!text.startsWith('Citizenvoice News · '))return null;
 if(checked.kind==='civic'&&!text.startsWith('Citizenvoice civic guidance\n\n'))return null;
 if(checked.kind==='forum'&&!text.startsWith('Citizenvoice Forum · '))return null;
 return checked;
}
/** Stable, public-only selector keys, not database IDs or mutable slot numbers. */
export function serviceTaskKey(t:ServiceTask):string{
 if(t.kind==='news')return 'news:'+(t.state??'national');
 if(t.kind==='wallet')return 'wallet:'+t.action;
 if(t.kind==='data')return 'data';
 if(t.kind==='forum')return 'forum:'+(t.selector.kind==='rooms'?'rooms':'topics:'+t.selector.room);
 return 'civic:'+(t.selector.article?'article:'+t.selector.article:'room:'+t.selector.room)+':'+(t.selector.state??'national');
}
export function selectServiceTask(tasks:readonly ServiceTask[],command:TaskCommand):ServiceTask|undefined{
 return typeof command==='object'?tasks.find(t=>serviceTaskKey(t)===command.key):tasks.find(t=>t.kind===command);
}
const identity=serviceTaskKey;
const permitted=(t:ServiceTask,s:Scopes)=>t.kind==='wallet'?(t.action==='airtime'||t.action==='utility'?s.bills:s.wallet):s[t.kind];
/** Only derive read-only selectors from previously delivered assistant results
 * and the corresponding inbound question. Never replay financial actions. */
export function recentServiceTasks(rows:readonly HistoryRow[],scopes:Scopes):ServiceTask[]{
 const result:ServiceTask[]=[];
 for(const row of rows.slice(0,40)){
  if(result.length>=12)break;
  const stored=checkedServiceTask(row.service_task);
  if(stored){if(permitted(stored,scopes)&&!result.some(t=>identity(t)===identity(stored)))result.push(stored);continue;}
  if(row.service_task!=null)continue;
  if(typeof row.body!=='string'||typeof row.source_body!=='string')continue;
  if(scopes.news&&!result.some(t=>t.kind==='news')){
   const header=row.body.match(/^Citizenvoice News · (Nigeria|[A-Z-]+)\n\n/);
   if(header){
    const region=header[1]!;
    if(region==='Nigeria')result.push({kind:'news'});
    else{
     const state=requestedNewsState(region);
     if(state&&state.toUpperCase()===region)result.push({kind:'news',state});
    }
   }
  }
  if(scopes.civic&&!result.some(t=>t.kind==='civic')&&row.body.startsWith('Citizenvoice civic guidance\n\n')){
   const selector=civicGuidanceSelector(row.source_body);
   if(selector)result.push({kind:'civic',selector});
  }
  if(scopes.forum&&!result.some(t=>t.kind==='forum')){
   const header=row.body.match(/^Citizenvoice Forum · (Service rooms|[A-Z]+)\n\n/);
   const selector=header?forumSelector(header[1]==='Service rooms'?'forum rooms':'forum '+header[1]):null;
   if(selector)result.push({kind:'forum',selector});
  }
 }
 return result;
}

