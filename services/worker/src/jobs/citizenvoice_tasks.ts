import {forumSelector} from './citizenvoice_forum.js';
import {civicGuidanceSelector} from './citizenvoice_civic.js';
import {requestedNewsState} from './citizenvoice_whatsapp.js';
type CivicSelector=NonNullable<ReturnType<typeof civicGuidanceSelector>>;
type ForumSelector=NonNullable<ReturnType<typeof forumSelector>>;
type Task={kind:'news';state?:string}|{kind:'civic';selector:CivicSelector}|{kind:'forum';selector:ForumSelector};
type HistoryRow={body?:unknown;source_body?:unknown};
export type TaskCommand='list'|'news'|'civic'|'forum';
export function serviceTaskCommand(text:string):TaskCommand|null{
 const s=text.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
 if(/^(?:my tasks|recent services|recent tasks|continue a task|ayyukana)$/.test(s))return 'list';
 if(/^(?:resume news|continue news|continue my news|resume headlines|ci gaba da labarai)$/.test(s))return 'news';
 if(/^(?:resume guide|continue guide|resume civic guidance|continue civic guidance|ci gaba da bayani)$/.test(s))return 'civic';
 if(/^(?:resume forum|continue forum|continue forum updates|ci gaba da forum)$/.test(s))return 'forum';
 return null;
}
/** Only derive read-only selectors from previously delivered assistant results
 * and the corresponding inbound question. Never replay financial actions. */
export function recentServiceTasks(rows:readonly HistoryRow[],scopes:{news:boolean;civic:boolean;forum?:boolean}):Task[]{
 const result:Task[]=[];
 for(const row of rows.slice(0,40)){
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
  if(result.length===3)break;
 }
 return result;
}
