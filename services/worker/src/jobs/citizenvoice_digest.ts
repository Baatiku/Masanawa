import type {Pool} from '@masanawa/postgres';
import {availableCitizenvoiceSkills,isCitizenvoicePilot,requestedNewsState,getCitizenvoiceNews,citizenvoiceReplyLanguage} from './citizenvoice_whatsapp.js';
import {forumSelector,getForum} from './citizenvoice_forum.js';
type Context=Parameters<typeof isCitizenvoicePilot>[0];
type Env=Parameters<typeof isCitizenvoicePilot>[1];
type Kind='news'|'forum';
type Command={action:'subscribe';kind:Kind;scope:string}|{action:'unsubscribe';kind:Kind|'all'}|{action:'list'};
type Subject={tenantId:string;channelId:string;threadId:string;messageId:string;createdAt:string|Date};
const nextDay="(date_trunc('day',clock_timestamp() AT TIME ZONE 'Africa/Lagos')+interval '1 day 9 hours') AT TIME ZONE 'Africa/Lagos'";
export function digestChannels(env:Env):string[]{
 const pilot=new Set((env.MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS??'').split(',').map(x=>x.trim()));
 return [...new Set((env.MASANAWA_CITIZENVOICE_WHATSAPP_DIGEST_CHANNELS??'').split(',').map(x=>x.trim()).filter(x=>/^[a-f0-9-]{36}$/i.test(x)&&pilot.has(x)))];
}
export function digestAllowed(ctx:Context,env:Env,kind:Kind):boolean{
 return availableCitizenvoiceSkills(ctx,env).some(skill=>skill.id===(kind==='news'?'news_digest':'forum_digest'));
}
export function digestCommand(text:string):Command|null{
 const s=text.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
 if(/^(?:subscriptions|my subscriptions|digest settings|rajistar bayanai na)$/.test(s))return {action:'list'};
 const off=s.match(/^(?:unsubscribe|stop updates|stop)(?: (news|forum|all))?$/)??s.match(/^dakatar da (labarai|forum|dukkan bayanai)$/);
 if(off)return {action:'unsubscribe',kind:off[1]==='news'||off[1]==='labarai'?'news':off[1]==='forum'?'forum':'all'};
 if(s==='subscribe news'||s==='subscribe news nigeria'||s==='karɓi labarai kullum'||s==='karbi labarai kullum')return {action:'subscribe',kind:'news',scope:'national'};
 const news=s.match(/^subscribe news ([a-z -]+)$/)??s.match(/^kar[ɓb]i labaran ([a-z -]+) kullum$/);
 if(news){const value=news[1]!.replace(/ /g,'-'),state=requestedNewsState(value);
  if(state&&(value===state||(value==='abuja'&&state==='fct')))return {action:'subscribe',kind:'news',scope:state};}
 const forum=s.match(/^subscribe forum ([a-z]+)$/)??s.match(/^kar[ɓb]i bayanan forum ([a-z]+) kullum$/),selector=forum?forumSelector('forum '+forum[1]):null;
 if(selector?.kind==='topics')return {action:'subscribe',kind:'forum',scope:selector.room};
 return null;
}
export async function changeDigest(pool:Pick<Pool,'query'>,subject:Subject,command:Exclude<Command,{action:'list'}>){
 const kinds=command.action==='subscribe'?[command.kind]:command.kind==='all'?['news','forum']:[command.kind];
 for(const kind of kinds){
  await pool.query("INSERT INTO security.whatsapp_digest_subscriptions(tenant_id,channel_id,thread_id,kind,scope,enabled,consent_message_id,consent_at,next_due_at) "+
   "VALUES($1,$2,$3,$4,$5,$6,$7,$8,"+nextDay+") ON CONFLICT(tenant_id,thread_id,kind) DO UPDATE SET "+
   "scope=EXCLUDED.scope,enabled=EXCLUDED.enabled,consent_message_id=EXCLUDED.consent_message_id,consent_at=EXCLUDED.consent_at,next_due_at=EXCLUDED.next_due_at "+
   "WHERE whatsapp_digest_subscriptions.channel_id=EXCLUDED.channel_id AND whatsapp_digest_subscriptions.consent_at<EXCLUDED.consent_at",
   [subject.tenantId,subject.channelId,subject.threadId,kind,command.action==='subscribe'?command.scope:'national',command.action==='subscribe',subject.messageId,subject.createdAt]);
 }
}
export async function listDigests(pool:Pick<Pool,'query'>,subject:Subject){
 return (await pool.query("SELECT kind,scope FROM security.whatsapp_digest_subscriptions WHERE tenant_id=$1 AND channel_id=$2 AND thread_id=$3 AND enabled ORDER BY kind",
 [subject.tenantId,subject.channelId,subject.threadId])).rows;
}
const allowedSql="c.enabled AND c.state='connected' AND a.number_purpose='service' AND a.reply_mode='always' AND a.role_level>=1 AND a.permissions ? 'faq' AND t.mode='ai' AND a.text_replies AND (a.working_hours->'days') @> to_jsonb(ARRAY[extract(dow from clock_timestamp() AT TIME ZONE 'Africa/Lagos')::int]) AND to_char(clock_timestamp() AT TIME ZONE 'Africa/Lagos','HH24:MI') BETWEEN (a.working_hours->>'start') AND (a.working_hours->>'end')";
const joinSql="JOIN security.whatsapp_threads t ON t.tenant_id=s.tenant_id AND t.channel_id=s.channel_id AND t.thread_id=s.thread_id "+
 "JOIN security.whatsapp_channels c ON c.tenant_id=s.tenant_id AND c.channel_id=s.channel_id "+
 "JOIN security.whatsapp_assistants a ON a.tenant_id=s.tenant_id AND a.channel_id=s.channel_id";
export async function queueDailyDigests(pool:Pick<Pool,'query'>,env:Env,origin:string,fetcher:typeof fetch){
 const channels=digestChannels(env);if(!channels.length)return;
 // A single local morning delivery window. Missed days are not replayed.
 const due=await pool.query("SELECT s.*,a.role_level,a.permissions,a.number_purpose,a.language,(SELECT m.body FROM security.whatsapp_messages m WHERE m.tenant_id=s.tenant_id AND m.channel_id=s.channel_id AND m.thread_id=s.thread_id AND m.message_id=s.consent_message_id AND m.direction='inbound' AND m.kind='text') AS consent_body,to_char(clock_timestamp() AT TIME ZONE 'Africa/Lagos','YYYY-MM-DD') AS day "+
  "FROM security.whatsapp_digest_subscriptions s "+joinSql+" WHERE s.enabled AND s.channel_id=ANY($1::uuid[]) AND s.next_due_at<=clock_timestamp() AND "+allowedSql+
  " AND (clock_timestamp() AT TIME ZONE 'Africa/Lagos')::time BETWEEN time '09:00' AND time '09:59:59' ORDER BY s.next_due_at LIMIT 3",[channels]);
 for(const s of due.rows){
  const kind=s.kind as Kind,ctx={channelId:String(s.channel_id),numberPurpose:String(s.number_purpose),roleLevel:Number(s.role_level),permissions:s.permissions as string[]};
  if(!digestAllowed(ctx,env,kind))continue;
  const selector=kind==='forum'?forumSelector('forum '+String(s.scope)):null;
  const state=kind==='news'&&s.scope!=='national'?requestedNewsState(String(s.scope)):undefined;
  if(kind==='forum'&&!selector||kind==='news'&&s.scope!=='national'&&state!==s.scope)continue;
  const ha=citizenvoiceReplyLanguage(String(s.language??'auto'),String(s.consent_body??''))==='ha';
  const content=kind==='news'?await getCitizenvoiceNews(origin,state,fetcher,ha):await getForum(origin,selector!,fetcher,ha);
  // No empty or error digests, and never send stale accumulated batches.
  const useful=kind==='news'?content.startsWith('Citizenvoice News · '):content.startsWith('Citizenvoice Forum · ')&&content.includes('/?tab=forum&topic=');
  const key='wa_digest_'+kind+'_'+String(s.consent_message_id)+'_'+String(s.day);
  const body=content.slice(0,3700)+(ha?'\n\nBayanin kullum da ka nema. Rubuta dakatar da '+(kind==='news'?'labarai':'forum')+' domin dakatarwa.':'\n\nDaily update you requested. Reply unsubscribe '+kind+' to stop.');
  await pool.query("WITH advanced AS (UPDATE security.whatsapp_digest_subscriptions SET next_due_at="+nextDay+
   " WHERE tenant_id=$1 AND channel_id=$2 AND thread_id=$3 AND kind=$4 AND enabled AND consent_message_id=$5 AND next_due_at<=clock_timestamp() RETURNING tenant_id,channel_id,thread_id), "+
   "outbound AS (INSERT INTO security.whatsapp_messages(tenant_id,channel_id,thread_id,direction,kind,body,delivery_state,operator_request_id) "+
   "SELECT tenant_id,channel_id,thread_id,'outbound','text',$6,'queued',$7 FROM advanced WHERE $8::boolean ON CONFLICT(operator_request_id) DO NOTHING RETURNING tenant_id,channel_id,message_id) "+
   "INSERT INTO security.whatsapp_jobs(tenant_id,channel_id,message_id,kind) SELECT tenant_id,channel_id,message_id,'send' FROM outbound ON CONFLICT DO NOTHING",
   [s.tenant_id,s.channel_id,s.thread_id,kind,s.consent_message_id,body,key,useful]);
 }
}
export async function verifyDigest(pool:Pick<Pool,'query'>,env:Env,ctx:Context,subject:{tenantId:string;threadId:string;key:string}):Promise<boolean>{
 const m=subject.key.match(/^wa_digest_(news|forum)_([a-f0-9-]{36})_(\d{4}-\d{2}-\d{2})$/i);
 if(!m||!digestAllowed(ctx,env,m[1] as Kind))return false;
 const r=await pool.query("SELECT 1 FROM security.whatsapp_digest_subscriptions s "+joinSql+
  " WHERE s.tenant_id=$1 AND s.channel_id=$2 AND s.thread_id=$3 AND s.kind=$4 AND s.consent_message_id=$5 AND s.enabled AND "+allowedSql+
  " AND to_char(clock_timestamp() AT TIME ZONE 'Africa/Lagos','YYYY-MM-DD')=$6 AND (clock_timestamp() AT TIME ZONE 'Africa/Lagos')::time BETWEEN time '09:00' AND time '10:00'"+
  " AND NOT EXISTS(SELECT 1 FROM security.whatsapp_messages m WHERE m.tenant_id=s.tenant_id AND m.channel_id=s.channel_id AND m.thread_id=s.thread_id AND m.direction='inbound' AND m.created_at>=s.consent_at AND m.kind='text' AND lower(trim(m.body)) ~ ('^((unsubscribe|stop updates|stop)( (all|'||s.kind||'))?|dakatar da (dukkan bayanai|'||CASE WHEN s.kind='news' THEN 'labarai' ELSE 'forum' END||'))[.!?]*$'))",
  [subject.tenantId,ctx.channelId,subject.threadId,m[1],m[2],m[3]]);
 return r.rows.length>0;
}
