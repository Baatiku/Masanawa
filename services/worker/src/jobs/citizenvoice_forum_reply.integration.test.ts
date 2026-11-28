import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {describe,expect,it} from 'vitest';
import {submitForumReply} from './citizenvoice_forum_reply.js';
describe('WhatsApp single-use civic contribution in PostgreSQL',()=>{
 it('consumes one grant, preserves the original reply and rejects expired or revoked authority',async()=>{
  const db=new PGlite();
  try{
   await db.exec("CREATE SCHEMA identity;CREATE SCHEMA security;CREATE SCHEMA agents;CREATE TABLE identity.users(tenant_id text NOT NULL,user_id text NOT NULL,state text NOT NULL,PRIMARY KEY(tenant_id,user_id));");
   for(const file of ['security/0123_whatsapp_ai.sql','security/0124_whatsapp_number_identity.sql','security/0199_citizenvoice_whatsapp_subscriptions.sql','agents/0034_citizen_forum.sql']){
    const [owner,name]=file.split('/');
    await db.exec(await readFile(new URL('../../../../packages/'+owner+'/migrations/'+name,import.meta.url),'utf8'));
   }
   await db.exec("INSERT INTO identity.users VALUES('tenant_1','user_1','active');");
   const channel=(await db.query<{channel_id:string}>("INSERT INTO security.whatsapp_channels(tenant_id,display_phone,linked_jid,state,enabled) VALUES('tenant_1','+2348000000000','2348000000000@s.whatsapp.net','connected',true) RETURNING channel_id")).rows[0]!.channel_id;
   await db.query("INSERT INTO security.whatsapp_assistants(tenant_id,channel_id,role_level,permissions,number_purpose,reply_mode) VALUES('tenant_1',$1,5,'[\"faq\",\"advanced_actions\"]','service','always')",[channel]);
   const thread=(await db.query<{thread_id:string}>("INSERT INTO security.whatsapp_threads(tenant_id,channel_id,customer_wa_id,mode) VALUES('tenant_1',$1,'2348012345678@s.whatsapp.net','ai') RETURNING thread_id",[channel])).rows[0]!.thread_id;
   await db.query("INSERT INTO security.whatsapp_account_links(tenant_id,thread_id,user_id) VALUES('tenant_1',$1,'user_1')",[thread]);
   const grant=()=>db.query("INSERT INTO security.whatsapp_access_grants(tenant_id,thread_id,user_id,scope,expires_at) VALUES('tenant_1',$1,'user_1','forum.reply',clock_timestamp()+interval '10 minutes') ON CONFLICT(tenant_id,thread_id,scope) DO UPDATE SET granted_at=clock_timestamp(),expires_at=EXCLUDED.expires_at",[thread]);
   const incoming=async()=>{
    const result=await db.query<{message_id:string;created_at:Date}>("INSERT INTO security.whatsapp_messages(tenant_id,thread_id,channel_id,direction,kind,body) VALUES('tenant_1',$1,$2,'inbound','text','Reply in CAC: My own words') RETURNING message_id,created_at",[thread,channel]);
    return {tenantId:'tenant_1',channelId:channel,threadId:thread,messageId:result.rows[0]!.message_id,createdAt:result.rows[0]!.created_at};
   };
   const pool={query:(sql:string,params?:unknown[])=>db.query(sql,params)} as never;
   const reply={room:'cac',body:'My own words'};
   expect(await submitForumReply(pool,await incoming(),reply)).toBeNull();
   await grant();const original=await incoming();
   expect(await submitForumReply(pool,original,reply)).toBe('pending');
   expect(await submitForumReply(pool,original,reply)).toBe('pending');
   expect((await db.query('SELECT body,state,user_id FROM agents.forum_messages')).rows).toEqual([{body:'My own words',state:'pending',user_id:'user_1'}]);
   expect((await db.query("SELECT 1 FROM security.whatsapp_access_grants WHERE scope='forum.reply'")).rows).toHaveLength(0);
   expect(await submitForumReply(pool,await incoming(),reply)).toBeNull();
   const old=await incoming();await grant();
   expect(await submitForumReply(pool,old,reply)).toBeNull();
   await db.query("UPDATE security.whatsapp_account_links SET revoked_at=clock_timestamp() WHERE tenant_id='tenant_1' AND thread_id=$1",[thread]);
   expect(await submitForumReply(pool,await incoming(),reply)).toBeNull();
   expect((await db.query('SELECT count(*)::int AS n FROM agents.forum_messages')).rows[0]).toEqual({n:1});
   expect((await db.query('SELECT attempts FROM agents.forum_write_budget')).rows[0]).toEqual({attempts:1});
  }finally{await db.close();}
 },30000);
});
