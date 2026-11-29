import {createDecipheriv,createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {afterAll,beforeAll,expect,it} from 'vitest';
import Fastify from 'fastify';
import {createWhatsAppPhoneVerification,normalizeCitizenvoicePhone,registerWhatsAppPhoneVerification} from './whatsapp_phone_verification.js';
const db=new PGlite();
const query=(sql:string,args?:unknown[])=>sql.startsWith('SELECT pg_advisory_xact_lock')?Promise.resolve({rows:[]}):db.query(sql,args);
const pool={query,connect:async()=>({query,release(){}})} as never;
const channel='f4b03f5c-58a0-4aa5-9911-3114ad22b321';
const actor={tenantId:'tenant',userId:'customer'},other={tenantId:'tenant',userId:'other'};
const sessionKey=Buffer.alloc(32,19).toString('base64'),pepper='test-only-otp-pepper'.repeat(3);
const ports={pool,sessionKey,pepper,authorize:async(h:string|undefined)=>{if(h!=='Bearer signed-in')throw Object.assign(Error('unauthorized'),{statusCode:401});return actor;},beforeWrite:async()=>{}};
const service=createWhatsAppPhoneVerification(ports);
beforeAll(async()=>{
 await db.exec(`CREATE SCHEMA identity;CREATE SCHEMA security;
 CREATE TABLE identity.users(tenant_id text,user_id text,state text,PRIMARY KEY(tenant_id,user_id));
 CREATE TABLE security.platform_user_profiles(tenant_id text,user_id text,contact_phone text,phone text);
 CREATE TABLE security.whatsapp_channels(tenant_id text,channel_id uuid,state text,enabled boolean,call_target_channel_id uuid,lease_expires_at timestamptz,PRIMARY KEY(tenant_id,channel_id));
 CREATE TABLE security.whatsapp_assistants(tenant_id text,channel_id uuid,number_purpose text,PRIMARY KEY(tenant_id,channel_id));
 CREATE TABLE security.whatsapp_threads(thread_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id text NOT NULL,channel_id uuid NOT NULL,customer_wa_id text NOT NULL,account_match text DEFAULT 'unknown',account_match_checked_at timestamptz,UNIQUE(tenant_id,channel_id,customer_wa_id),UNIQUE(tenant_id,thread_id));
 CREATE TABLE security.whatsapp_account_links(tenant_id text,thread_id uuid,user_id text,revoked_at timestamptz,PRIMARY KEY(tenant_id,thread_id));
 CREATE TABLE security.whatsapp_access_grants(tenant_id text,thread_id uuid,user_id text,scope text);
 CREATE TABLE security.whatsapp_audit(event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,tenant_id text,channel_id uuid,actor_id text,action text,metadata jsonb);
 INSERT INTO identity.users VALUES('tenant','customer','active'),('tenant','other','active'),('tenant','linker','active');
 INSERT INTO security.platform_user_profiles VALUES('tenant','customer','08031234567',NULL);
 `);
 await db.exec(await readFile(new URL('../../../packages/security/migrations/0200_citizenvoice_verified_phone.sql',import.meta.url),'utf8'));
 await db.query("INSERT INTO security.whatsapp_channels VALUES('tenant',$1,'connected',true,NULL,clock_timestamp()+interval '1 hour')",[channel]);
 await db.query("INSERT INTO security.whatsapp_assistants VALUES('tenant',$1,'service')",[channel]);
},30000);
afterAll(()=>db.close());
async function issuedCode(id:string){
 const row=(await db.query<{ciphertext:Uint8Array;code_hash:string}>('SELECT ciphertext,code_hash FROM security.citizenvoice_phone_challenges WHERE challenge_id=$1',[id])).rows[0]!;
 const ciphertext=Buffer.from(row.ciphertext),key=createHmac('sha256',Buffer.from(sessionKey,'base64')).update('citizenvoice-phone-otp/v1').digest();
 const decipher=createDecipheriv('aes-256-gcm',key,ciphertext.subarray(0,12));decipher.setAuthTag(ciphertext.subarray(-16));
 const data=JSON.parse(Buffer.concat([decipher.update(ciphertext.subarray(12,-16)),decipher.final()]).toString('utf8')) as {id:string;tenantId:string;userId:string;phone:string;channelId:string;code:string};
 expect(data.id).toBe(id);expect(data.channelId).toBe(channel);expect(data.code).toMatch(/^\d{6}$/);
 expect(row.code_hash).toMatch(/^[a-f0-9]{64}$/);
 return data.code;
}
it('normalizes the four supported Nigerian aliases',()=>{
 for(const phone of ['08031234567','8031234567','+2348031234567','002348031234567'])expect(normalizeCitizenvoicePhone(phone)).toBe('+2348031234567');
 expect(normalizeCitizenvoicePhone('0803')).toBeNull();expect(normalizeCitizenvoicePhone('+447911123456')).toBeNull();
});
it('fails closed without an authenticated user or eligible connected service line',async()=>{
 const app=Fastify();registerWhatsAppPhoneVerification(app,ports);
 try{
  expect((await app.inject({url:'/v1/auth/security/phone'})).statusCode).toBe(401);
  await db.query("UPDATE security.whatsapp_assistants SET number_purpose='personal'");
  expect((await service.start(actor,'08031234567')).status).toBe(503);
  await db.query("UPDATE security.whatsapp_assistants SET number_purpose='service'");
  expect((await createWhatsAppPhoneVerification({...ports,sessionKey:''}).start(actor,'08031234567')).status).toBe(503);
 }finally{await app.close();}
});
it('queues encrypted WhatsApp proof, resumes it and activates a unique alias only after a correct code',async()=>{
 expect(await service.read(actor)).toEqual({verified:false,contactPhone:'08031234567'});
 const started=await service.start(actor,'08031234567');
 expect(started.status).toBe(202);expect(started.body).toMatchObject({delivery:'whatsapp',status:'queued'});
 expect(started.body).not.toHaveProperty('code');
 const id=(started.body as {challengeId:string}).challengeId,code=await issuedCode(id);
 expect(await service.read(actor)).toMatchObject({verified:false,pending:{challengeId:id,status:'queued'}});
 expect((await service.confirm(actor,id,code)).status).toBe(409);
 expect((await service.start(actor,'08031234567')).status).toBe(429);
 expect((await service.start(other,'08031234567')).status).toBe(429);
 await db.query("UPDATE security.citizenvoice_phone_challenges SET state='sent',ciphertext=NULL WHERE challenge_id=$1",[id]);
 expect((await service.confirm(other,id,code)).status).toBe(422);
 const wrong=code==='000000'?'111111':'000000';
 expect((await service.confirm(actor,id,wrong)).status).toBe(422);
 expect(await service.confirm(actor,id,code)).toEqual({status:200,body:{verified:true,phone:'+2348031234567',transferId:'8031234567'}});
 expect(await service.read(actor)).toEqual({verified:true,phone:'+2348031234567',transferId:'8031234567'});
 expect((await service.confirm(actor,id,wrong)).status).toBe(409);
 expect((await service.start(other,'08031234567')).status).toBe(409);
 expect((await service.start(actor,'08031234568')).status).toBe(409);
});
it('rejects expired challenges and locks a delivered code after five incorrect attempts',async()=>{
 await db.query("UPDATE security.citizenvoice_phone_challenges SET created_at=clock_timestamp()-interval '2 hours'");
 const started=await service.start(other,'08031234568');expect(started.status).toBe(202);
 const id=(started.body as {challengeId:string}).challengeId,code=await issuedCode(id),wrong=code==='000000'?'111111':'000000';
 await db.query("UPDATE security.citizenvoice_phone_challenges SET state='sent',ciphertext=NULL WHERE challenge_id=$1",[id]);
 for(let i=0;i<4;i++)expect((await service.confirm(other,id,wrong)).status).toBe(422);
 expect((await service.confirm(other,id,wrong)).status).toBe(429);
 expect((await service.confirm(other,id,code)).status).toBe(409);
 await db.query("UPDATE security.citizenvoice_phone_challenges SET state='sent',attempts=0,expires_at=clock_timestamp()-interval '1 second' WHERE challenge_id=$1",[id]);
 expect((await service.confirm(other,id,code)).status).toBe(409);
 expect((await service.read(other)).verified).toBe(false);
});

it('links the exact OTP service thread only with fresh explicit consent, without a financial or read grant',async()=>{
 const linker={tenantId:'tenant',userId:'linker'};
 const started=await service.start(linker,'08031234569');expect(started.status).toBe(202);
 const id=(started.body as {challengeId:string}).challengeId,code=await issuedCode(id);
 await db.query("UPDATE security.citizenvoice_phone_challenges SET state='sent',ciphertext=NULL WHERE challenge_id=$1",[id]);
 expect(await service.confirm(linker,id,code,true)).toEqual({status:200,body:{verified:true,phone:'+2348031234569',transferId:'8031234569',whatsappLinked:true}});
 const rows=await db.query<{user_id:string;customer_wa_id:string;channel_id:string}>(`SELECT l.user_id,t.customer_wa_id,t.channel_id FROM security.whatsapp_account_links l JOIN security.whatsapp_threads t USING(tenant_id,thread_id)`);
 expect(rows.rows).toEqual([{user_id:'linker',customer_wa_id:'2348031234569@s.whatsapp.net',channel_id:channel}]);
 expect((await db.query('SELECT * FROM security.whatsapp_access_grants')).rows).toHaveLength(0);
 expect((await db.query("SELECT * FROM security.whatsapp_audit WHERE action='customer.linked'")).rows).toHaveLength(1);
 expect((await service.confirm(linker,id,code,true)).body).toMatchObject({whatsappLinked:true});
 await db.query("UPDATE security.whatsapp_account_links SET revoked_at=clock_timestamp() WHERE user_id='linker'");
 expect((await service.confirm(linker,id,code,true)).body).toMatchObject({whatsappLinked:false});
 expect((await db.query("SELECT * FROM security.whatsapp_account_links WHERE revoked_at IS NULL")).rows).toHaveLength(0);
 expect((await db.query("SELECT * FROM security.whatsapp_audit WHERE action='customer.linked'")).rows).toHaveLength(1);
});
