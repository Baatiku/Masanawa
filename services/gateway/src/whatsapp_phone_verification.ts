import {createCipheriv,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {createOtpCode} from '@masanawa/security';
import {withTransaction,type Pool} from '@masanawa/postgres';
import type {FastifyInstance} from 'fastify';
import Type from 'typebox';
import {parsePhoneNumberFromString} from 'libphonenumber-js/max';

type Actor={tenantId:string;userId:string};
export type WhatsAppPhoneVerificationPorts={
 pool:Pool;pepper:string;sessionKey:string;channelId?:string;
 authorize:(header:string|undefined)=>Promise<Actor>;
 beforeWrite:(header:string|undefined)=>Promise<void>;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function normalizeCitizenvoicePhone(raw:string):string|null{
 if(!/^[+\d\s()-]+$/.test(raw))return null;
 const digits=raw.replace(/[\s()-]/g,'');
 const candidate=/^[1-9]\d{9}$/.test(digits)?'0'+digits:digits.startsWith('00')?'+'+digits.slice(2):digits;
 const phone=parsePhoneNumberFromString(candidate,'NG');
 return phone?.isValid()&&phone.country==='NG'&&/^\+234[1-9]\d{9}$/.test(phone.number)?phone.number:null;
}
function proof(pepper:string,a:Actor,id:string,phone:string,code:string){
 return createHmac('sha256',pepper).update(JSON.stringify(['citizenvoice-phone-otp/v1',a.tenantId,a.userId,id,phone,code])).digest('hex');
}
function encrypt(sessionKey:string,payload:object){
 const material=Buffer.from(sessionKey,'base64');
 if(material.length!==32)throw Error('phone_verification_transport_unavailable');
 const key=createHmac('sha256',material).update('citizenvoice-phone-otp/v1').digest();
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 return Buffer.concat([iv,cipher.update(JSON.stringify(payload),'utf8'),cipher.final(),cipher.getAuthTag()]);
}
const verified=(phone:string)=>({verified:true as const,phone,transferId:phone.slice(4)});
const problem=(status:number,error:string)=>({status,body:{error}});
export function createWhatsAppPhoneVerification(ports:WhatsAppPhoneVerificationPorts){
 const {pool}=ports;
 return {
  async read(a:Actor){
   const found=await pool.query<{phone:string}>(`SELECT phone FROM security.citizenvoice_verified_phones WHERE tenant_id=$1 AND user_id=$2`,[a.tenantId,a.userId]);
   if(found.rows[0])return verified(found.rows[0].phone);
   const profile=await pool.query<{contact_phone:string|null;phone:string|null}>(`SELECT contact_phone,phone FROM security.platform_user_profiles WHERE tenant_id=$1 AND user_id=$2`,[a.tenantId,a.userId]);
   const pending=await pool.query<{challenge_id:string;phone:string;state:string;expires_seconds:number;resend_seconds:number}>(`SELECT challenge_id,phone,state,
     greatest(0,ceil(extract(epoch FROM expires_at-clock_timestamp())))::int AS expires_seconds,
     greatest(0,ceil(extract(epoch FROM created_at+interval '60 seconds'-clock_timestamp())))::int AS resend_seconds
     FROM security.citizenvoice_phone_challenges WHERE tenant_id=$1 AND user_id=$2
     AND expires_at>clock_timestamp() AND state IN ('queued','claimed','sent','uncertain','locked')
     ORDER BY created_at DESC LIMIT 1`,[a.tenantId,a.userId]);
   const current=pending.rows[0];
   return {verified:false,contactPhone:profile.rows[0]?.contact_phone??profile.rows[0]?.phone??null,
    ...(current?{pending:{challengeId:current.challenge_id,phone:current.phone,status:current.state,expiresInSeconds:current.expires_seconds,resendInSeconds:current.resend_seconds}}:{})};
  },
  async start(a:Actor,raw:string){
   const phone=normalizeCitizenvoicePhone(raw);
   if(!phone)return problem(422,'invalid_nigerian_phone');
   if(ports.pepper.length<32||Buffer.from(ports.sessionKey,'base64').length!==32)return problem(503,'whatsapp_verification_unavailable');
   return withTransaction(pool,async c=>{
    // Independent account and destination throttles cannot be bypassed simply
    // by alternating phone numbers or authenticated accounts.
    for(const lock of ['cv-phone-account:'+a.tenantId+':'+a.userId,'cv-phone-number:'+a.tenantId+':'+phone].sort())
     await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[lock]);
    const active=await c.query("SELECT 1 FROM identity.users WHERE tenant_id=$1 AND user_id=$2 AND state='active' FOR UPDATE",[a.tenantId,a.userId]);
    if(!active.rows.length)return problem(403,'login_required');
    const current=await c.query<{phone:string;user_id:string}>(`SELECT phone,user_id FROM security.citizenvoice_verified_phones WHERE tenant_id=$1 AND (user_id=$2 OR phone=$3)`,[a.tenantId,a.userId,phone]);
    const own=current.rows.find(row=>row.user_id===a.userId);
    if(own)return own.phone===phone?{status:200,body:verified(phone)}:problem(409,'verified_phone_change_requires_recovery');
    if(current.rows.length)return problem(409,'phone_unavailable');
    const limits=await c.query<{recent:boolean;count:string}>(`SELECT coalesce(bool_or(created_at>clock_timestamp()-interval '60 seconds'),false) AS recent,count(*)::text AS count
     FROM security.citizenvoice_phone_challenges WHERE tenant_id=$1 AND (user_id=$2 OR phone=$3) AND created_at>clock_timestamp()-interval '1 hour'`,[a.tenantId,a.userId,phone]);
    if(limits.rows[0]?.recent||Number(limits.rows[0]?.count??0)>=5)return problem(429,'phone_verification_rate_limited');
    // Use an explicitly configured service channel, or exactly one eligible
    // dedicated service channel. Never send from a personal or call line.
    if(ports.channelId&&!uuid.test(ports.channelId))return problem(503,'whatsapp_verification_unavailable');
    const channels=await c.query<{channel_id:string}>(`SELECT c.channel_id FROM security.whatsapp_channels c
      JOIN security.whatsapp_assistants a USING(tenant_id,channel_id)
      WHERE c.tenant_id=$1 AND c.state='connected' AND c.enabled AND c.call_target_channel_id IS NULL
      AND c.lease_expires_at>clock_timestamp() AND a.number_purpose='service'
      AND ($2::uuid IS NULL OR c.channel_id=$2::uuid) LIMIT 2`,[a.tenantId,ports.channelId||null]);
    if(channels.rows.length!==1)return problem(503,'whatsapp_verification_unavailable');
    const channelId=channels.rows[0]!.channel_id,id=randomUUID(),code=createOtpCode();
    await c.query(`UPDATE security.citizenvoice_phone_challenges SET state='superseded',ciphertext=NULL
     WHERE tenant_id=$1 AND user_id=$2 AND state IN ('queued','claimed','sent','uncertain')`,[a.tenantId,a.userId]);
    await c.query(`INSERT INTO security.citizenvoice_phone_challenges(challenge_id,tenant_id,user_id,phone,channel_id,code_hash,ciphertext,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '5 minutes')`,
     [id,a.tenantId,a.userId,phone,channelId,proof(ports.pepper,a,id,phone,code),encrypt(ports.sessionKey,{id,tenantId:a.tenantId,userId:a.userId,phone,channelId,code})]);
    return {status:202,body:{challengeId:id,delivery:'whatsapp',status:'queued',resendInSeconds:60,expiresInSeconds:300}};
   });
  },
  async confirm(a:Actor,id:string,code:string,linkAssistant=false){
   if(!uuid.test(id)||!/^\d{6}$/.test(code))return problem(422,'invalid_verification_code');
   if(ports.pepper.length<32)return problem(503,'whatsapp_verification_unavailable');
   return withTransaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['cv-phone-account:'+a.tenantId+':'+a.userId]);
    const active=await c.query("SELECT 1 FROM identity.users WHERE tenant_id=$1 AND user_id=$2 AND state='active' FOR UPDATE",[a.tenantId,a.userId]);
    if(!active.rows.length)return problem(403,'login_required');
    const found=await c.query<{phone:string;channel_id:string;code_hash:string;state:string;attempts:number;expired:boolean}>(`SELECT phone,channel_id,code_hash,state,attempts,expires_at<=clock_timestamp() AS expired
      FROM security.citizenvoice_phone_challenges WHERE tenant_id=$1 AND user_id=$2 AND challenge_id=$3 FOR UPDATE`,[a.tenantId,a.userId,id]);
    const row=found.rows[0];
    if(!row)return problem(422,'invalid_verification_code');
    const actual=proof(ports.pepper,a,id,row.phone,code);
    const matches=timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(row.code_hash,'hex'));
    if(row.state==='verified'){
     const own=await c.query(`SELECT 1 FROM security.citizenvoice_verified_phones WHERE tenant_id=$1 AND user_id=$2 AND phone=$3`,[a.tenantId,a.userId,row.phone]);
     if(!matches||!own.rows.length)return problem(409,'verification_already_used');
     // A replay may report the existing association, but must never recreate a
     // revoked link or acquire new consent after the original proof was used.
     if(linkAssistant){
      const linked=await c.query(`SELECT 1 FROM security.whatsapp_account_links l JOIN security.whatsapp_threads t USING(tenant_id,thread_id)
       WHERE l.tenant_id=$1 AND l.user_id=$2 AND l.revoked_at IS NULL AND t.channel_id=$3 AND t.customer_wa_id=$4`,
       [a.tenantId,a.userId,row.channel_id,row.phone.slice(1)+'@s.whatsapp.net']);
      return {status:200,body:{...verified(row.phone),whatsappLinked:linked.rows.length>0}};
     }
     return {status:200,body:verified(row.phone)};
    }
    if(row.expired||!['claimed','sent','uncertain'].includes(row.state)||row.attempts>=5)
      return problem(409,'verification_expired_or_not_delivered');
    if(!matches){
     await c.query(`UPDATE security.citizenvoice_phone_challenges SET attempts=attempts+1,state=CASE WHEN attempts>=4 THEN 'locked' ELSE state END
       WHERE challenge_id=$1`,[id]);
     return problem(row.attempts>=4?429:422,'invalid_verification_code');
    }
    // Database uniqueness prevents two accounts from claiming a number.
    const bound=await c.query<{phone:string}>(`INSERT INTO security.citizenvoice_verified_phones(tenant_id,user_id,phone)
      VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING phone`,[a.tenantId,a.userId,row.phone]);
    if(!bound.rows.length)return problem(409,'phone_unavailable');
    await c.query(`UPDATE security.citizenvoice_phone_challenges SET state='verified',ciphertext=NULL WHERE challenge_id=$1`,[id]);
    if(linkAssistant){
     // Explicit consent plus fresh WhatsApp ownership proof creates an identity
     // association on the SAME eligible service channel that delivered the OTP.
     // Do not overwrite another owner's link, reactivate a revoked one, or grant
     // any access scope. Those require separate signed-in authorization.
     const linked=await c.query<{linked:boolean}>(`WITH eligible AS MATERIALIZED (
       SELECT c.tenant_id,c.channel_id FROM security.whatsapp_channels c
       JOIN security.whatsapp_assistants s USING(tenant_id,channel_id)
       WHERE c.tenant_id=$1 AND c.channel_id=$3 AND c.enabled AND c.state='connected'
         AND c.call_target_channel_id IS NULL AND c.lease_expires_at>clock_timestamp() AND s.number_purpose='service'
      ), thread AS (
       INSERT INTO security.whatsapp_threads(tenant_id,channel_id,customer_wa_id,account_match,account_match_checked_at)
       SELECT tenant_id,channel_id,$4,'registered',clock_timestamp() FROM eligible
       ON CONFLICT(tenant_id,channel_id,customer_wa_id) DO UPDATE SET account_match='registered',account_match_checked_at=clock_timestamp()
       RETURNING tenant_id,thread_id
      ), created AS (
       INSERT INTO security.whatsapp_account_links(tenant_id,thread_id,user_id)
       SELECT tenant_id,thread_id,$2 FROM thread ON CONFLICT(tenant_id,thread_id) DO NOTHING RETURNING thread_id
      ), audit AS (
       INSERT INTO security.whatsapp_audit(tenant_id,channel_id,actor_id,action,metadata)
       SELECT $1,$3,$2,'customer.linked',jsonb_build_object('threadId',thread_id,'method','verified_phone_otp') FROM created
       RETURNING event_id
      )
      SELECT (EXISTS(SELECT 1 FROM created) OR EXISTS(SELECT 1 FROM security.whatsapp_account_links l
       JOIN thread t USING(tenant_id,thread_id) WHERE l.user_id=$2 AND l.revoked_at IS NULL)) AS linked`,
       [a.tenantId,a.userId,row.channel_id,row.phone.slice(1)+'@s.whatsapp.net']);
     return {status:200,body:{...verified(row.phone),whatsappLinked:linked.rows[0]?.linked===true}};
    }
    return {status:200,body:verified(row.phone)};
   });
  }
 };
}
export function registerWhatsAppPhoneVerification(app:FastifyInstance,ports:WhatsAppPhoneVerificationPorts){
 const service=createWhatsAppPhoneVerification(ports);
 const failure=(error:unknown)=>{const status=(error as {statusCode?:number})?.statusCode;return problem(status===401||status===403?status:503,status===401||status===403?'login_required':'whatsapp_verification_unavailable');};
 app.get('/v1/auth/security/phone',async(q,r)=>{
  r.header('Cache-Control','private, no-store');
  try{return await service.read(await ports.authorize(q.headers.authorization));}
  catch(e){const f=failure(e);return r.code(f.status).send(f.body);}
 });
 app.post('/v1/auth/security/phone/start',{schema:{body:Type.Object({phone:Type.String({minLength:7,maxLength:40})},{additionalProperties:false})}},async(q,r)=>{
  r.header('Cache-Control','private, no-store');
  try{const a=await ports.authorize(q.headers.authorization);await ports.beforeWrite(q.headers.authorization);
   const result=await service.start(a,(q.body as {phone:string}).phone);return r.code(result.status).send(result.body);}
  catch(e){const f=failure(e);return r.code(f.status).send(f.body);}
 });
 app.post('/v1/auth/security/phone/confirm',{schema:{body:Type.Object({challengeId:Type.String({maxLength:36}),code:Type.String({minLength:6,maxLength:6}),linkAssistant:Type.Optional(Type.Boolean())},{additionalProperties:false})}},async(q,r)=>{
  r.header('Cache-Control','private, no-store');
  try{const a=await ports.authorize(q.headers.authorization);await ports.beforeWrite(q.headers.authorization);
   const {challengeId,code,linkAssistant}=q.body as {challengeId:string;code:string;linkAssistant?:boolean};const result=await service.confirm(a,challengeId,code,linkAssistant===true);return r.code(result.status).send(result.body);}
  catch(e){const f=failure(e);return r.code(f.status).send(f.body);}
 });
}
