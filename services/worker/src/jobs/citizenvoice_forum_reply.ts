import {createHash} from 'node:crypto';
import type {Pool} from '@masanawa/postgres';
import {availableCitizenvoiceSkills,isCitizenvoicePilot} from './citizenvoice_whatsapp.js';
import {forumSelector} from './citizenvoice_forum.js';
type Context=Parameters<typeof isCitizenvoicePilot>[0];
type Env=Parameters<typeof isCitizenvoicePilot>[1];
export type ForumReply={room:string;body:string};
export function forumReplyCommand(text:string):ForumReply|null{
 const m=text.trim().match(/^(?:reply in|forum reply|rubuta saƙo a|rubuta sako a)\s+([a-z]+)\s*:\s*([\s\S]+)$/i);
 if(!m)return null;
 const selector=forumSelector('forum '+m[1]),body=m[2]!.trim();
 if(selector?.kind!=='topics'||body.length<1||body.length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body))return null;
 return {room:selector.room,body};
}
export function canSubmitForumReply(ctx:Context,env:Env){
 return availableCitizenvoiceSkills(ctx,env).some(s=>s.id==='forum_reply');
}
type Subject={tenantId:string;channelId:string;threadId:string;messageId:string;createdAt:Date|string};
export async function submitForumReply(pool:Pick<Pool,'query'>,s:Subject,reply:ForumReply):Promise<string|null>{
 const selector=forumSelector('forum '+reply.room);
 if(selector?.kind!=='topics'||reply.body.length<1||reply.body.length>2000)return null;
 // Match the canonical permanent room channel identity; this is a free
 // moderation-pending message, never a paid topic, poll or political rating.
 const h=createHash('sha256').update('citizenvoice:general:'+reply.room).digest('hex');
 const topicId=h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
 const result=await pool.query(
  "WITH eligible AS MATERIALIZED (SELECT l.user_id FROM security.whatsapp_account_links l "+
  "JOIN security.whatsapp_threads t USING(tenant_id,thread_id) JOIN security.whatsapp_channels c USING(tenant_id,channel_id) "+
  "JOIN security.whatsapp_assistants a USING(tenant_id,channel_id) JOIN identity.users u ON u.tenant_id=l.tenant_id AND u.user_id=l.user_id "+
  "WHERE l.tenant_id=$1 AND t.channel_id=$2 AND l.thread_id=$3 AND l.revoked_at IS NULL AND u.state='active' "+
  "AND c.enabled AND c.state='connected' AND t.mode='ai' AND a.number_purpose='service' AND a.reply_mode='always' AND a.role_level>=5 AND a.permissions ? 'faq' AND a.permissions ? 'advanced_actions' FOR UPDATE OF l), "+
  "known AS (SELECT m.id,m.state FROM agents.forum_messages m JOIN eligible e ON e.user_id=m.user_id WHERE m.tenant_id=$1 AND m.id=$4 AND m.topic_id=$5 AND m.body=$6), "+
  "grant_row AS MATERIALIZED (SELECT g.user_id FROM security.whatsapp_access_grants g JOIN eligible e ON e.user_id=g.user_id JOIN security.whatsapp_messages src ON src.tenant_id=g.tenant_id AND src.thread_id=g.thread_id AND src.channel_id=$2 AND src.message_id=$4 AND src.direction='inbound' AND src.kind='text' "+
  "WHERE g.tenant_id=$1 AND g.thread_id=$3 AND g.scope='forum.reply' AND g.granted_at<=src.created_at AND g.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM known) FOR UPDATE OF g), "+
  "budget AS (INSERT INTO agents.forum_write_budget(tenant_id,user_id,hour_start,attempts) SELECT $1,user_id,date_trunc('hour',clock_timestamp()),1 FROM grant_row "+
  "ON CONFLICT(tenant_id,user_id) DO UPDATE SET hour_start=excluded.hour_start,attempts=CASE WHEN forum_write_budget.hour_start=excluded.hour_start THEN forum_write_budget.attempts+1 ELSE 1 END "+
  "WHERE forum_write_budget.hour_start<>excluded.hour_start OR forum_write_budget.attempts<60 RETURNING user_id), "+
  "room AS (INSERT INTO agents.forum_topics(tenant_id,id,user_id,room,title,body,kind,jurisdiction,state,system_channel) "+
  "SELECT $1,$5,NULL,$7,'General discussion','A permanent public discussion for this civic room. Keep contributions constructive.','general','National','published',true FROM budget "+
  "ON CONFLICT(tenant_id,id) DO UPDATE SET room=EXCLUDED.room WHERE forum_topics.system_channel AND forum_topics.room=EXCLUDED.room AND forum_topics.state='published' RETURNING id), "+
  "submitted AS (INSERT INTO agents.forum_messages(tenant_id,id,topic_id,user_id,body) SELECT $1,$4,room.id,budget.user_id,$6 FROM room CROSS JOIN budget "+
  "ON CONFLICT(tenant_id,id) DO NOTHING RETURNING id,state,user_id), "+
  "consumed AS (DELETE FROM security.whatsapp_access_grants g USING submitted m WHERE g.tenant_id=$1 AND g.thread_id=$3 AND g.user_id=m.user_id AND g.scope='forum.reply' RETURNING g.user_id) "+
  "SELECT state FROM known UNION ALL SELECT state FROM submitted WHERE EXISTS(SELECT 1 FROM consumed)",
  [s.tenantId,s.channelId,s.threadId,s.messageId,topicId,reply.body,reply.room]);
 const state=result.rows[0]?.state;return typeof state==='string'?state:null;
}
