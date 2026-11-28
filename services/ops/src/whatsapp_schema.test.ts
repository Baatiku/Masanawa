import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {describe,expect,it} from 'vitest';
import {readWhatsAppOperationalHealth} from './whatsapp_health.js';

describe('WhatsApp linked-device canonical PostgreSQL migration',()=>{
  it('creates independent sessions, assistant policy, encrypted credentials and immutable audit',async()=>{
    const db=new PGlite();
    try{
      await db.exec(`CREATE SCHEMA identity;CREATE SCHEMA security;
        CREATE TABLE identity.users(tenant_id text NOT NULL,user_id text NOT NULL,state text NOT NULL,
        PRIMARY KEY(tenant_id,user_id));`);
      const migration=await readFile(new URL('../../../packages/security/migrations/0123_whatsapp_ai.sql',import.meta.url),'utf8');
      await db.exec(migration);
      await db.exec(await readFile(new URL('../../../packages/security/migrations/0124_whatsapp_number_identity.sql',import.meta.url),'utf8'));
      await db.exec(await readFile(new URL('../../../packages/security/migrations/0199_citizenvoice_whatsapp_subscriptions.sql',import.meta.url),'utf8'));
      const tables=await db.query<{table_name:string}>(`SELECT table_name FROM information_schema.tables
        WHERE table_schema='security' AND table_name LIKE 'whatsapp_%'`);
      expect(tables.rows.map(r=>r.table_name)).toContain('whatsapp_auth_keys');
      expect(tables.rows.map(r=>r.table_name)).toContain('whatsapp_access_grants');
      expect(tables.rows.map(r=>r.table_name)).toContain('whatsapp_jobs');
      expect(tables.rows.map(r=>r.table_name)).toContain('whatsapp_purchase_approvals');
      expect(tables.rows.map(r=>r.table_name)).toContain('whatsapp_digest_subscriptions');
      await db.exec(`INSERT INTO identity.users(tenant_id,user_id,state) VALUES('tenant_1','user_1','active');
        INSERT INTO security.whatsapp_channels(tenant_id,display_phone,linked_jid)
        VALUES('tenant_1','+2348000000000','2348000000000@s.whatsapp.net');`);
      const result=await db.query<{channel_id:string}>('SELECT channel_id FROM security.whatsapp_channels');
      expect(result.rows).toHaveLength(1);
      await db.query(`INSERT INTO security.whatsapp_assistants(tenant_id,channel_id) VALUES('tenant_1',$1)`,[result.rows[0]!.channel_id]);
      const assistant=await db.query<{voice_replies:boolean;transcribe_voice:boolean;reply_mode:string;away_after_seconds:number;remember_context:boolean;number_purpose:string;owner_name:string}>(
        `SELECT voice_replies,transcribe_voice,reply_mode,away_after_seconds,remember_context,number_purpose,owner_name FROM security.whatsapp_assistants WHERE channel_id=$1`,
        [result.rows[0]!.channel_id]);
      expect(assistant.rows[0]).toMatchObject({voice_replies:true,transcribe_voice:true,reply_mode:'always',away_after_seconds:120,remember_context:true,number_purpose:'service',owner_name:''});
      await db.query(`UPDATE security.whatsapp_assistants SET number_purpose='personal',owner_name='Bello'
        WHERE channel_id=$1`,[result.rows[0]!.channel_id]);
      const stored=await db.query<{number_purpose:string}>(`SELECT number_purpose FROM security.whatsapp_assistants WHERE channel_id=$1`,[result.rows[0]!.channel_id]);
      expect(stored.rows[0]?.number_purpose).toBe('personal');
      const health=await readWhatsAppOperationalHealth(db as never,'tenant_1',result.rows[0]!.channel_id,{});
      expect(health).toMatchObject({state:'pending',numberPurpose:'personal',claimedJobs:0,staleClaims:0,recentVoiceFallbacks:0});
      expect(await readWhatsAppOperationalHealth(db as never,'other_tenant',result.rows[0]!.channel_id,{})).toBeNull();
      const thread=await db.query<{thread_id:string}>(`INSERT INTO security.whatsapp_threads(tenant_id,channel_id,customer_wa_id) VALUES('tenant_1',$1,'2348012345678@s.whatsapp.net') RETURNING thread_id`,[result.rows[0]!.channel_id]);
      const consent='7c7eb432-2250-4d76-8ae4-17a41bbc92ca';
      await db.query(`INSERT INTO security.whatsapp_digest_subscriptions(tenant_id,channel_id,thread_id,kind,scope,enabled,consent_message_id,consent_at,next_due_at)
        VALUES('tenant_1',$1,$2,'news','kano',true,$3,clock_timestamp(),clock_timestamp()+interval '1 day')`,[result.rows[0]!.channel_id,thread.rows[0]!.thread_id,consent]);
      await expect(db.query(`INSERT INTO security.whatsapp_digest_subscriptions(tenant_id,channel_id,thread_id,kind,scope,enabled,consent_message_id,consent_at,next_due_at)
        VALUES('tenant_1',$1,$2,'news','lagos',true,$3,clock_timestamp(),clock_timestamp()+interval '1 day')`,[result.rows[0]!.channel_id,thread.rows[0]!.thread_id,consent])).rejects.toThrow();
      await db.query(`UPDATE security.whatsapp_digest_subscriptions SET enabled=false WHERE tenant_id='tenant_1' AND thread_id=$1`,[thread.rows[0]!.thread_id]);
      expect((await db.query(`SELECT 1 FROM security.whatsapp_digest_subscriptions WHERE enabled`)).rows).toHaveLength(0);
      await db.query(`INSERT INTO security.whatsapp_auth_keys(tenant_id,channel_id,key_type,key_id,ciphertext)
        VALUES('tenant_1',$1,'creds','main',$2)`,[result.rows[0]!.channel_id,Buffer.from('encrypted-signal-credential')]);
      await db.query(`INSERT INTO security.whatsapp_audit(tenant_id,actor_id,action)
        VALUES('tenant_1','user_1','linked_device.created')`);
      await expect(db.exec(`DELETE FROM security.whatsapp_audit`)).rejects.toThrow(/whatsapp_audit_immutable/);
    }finally{await db.close();}
  },30000);
});
