import {createHmac} from 'node:crypto';
import type {Pool} from '@masanawa/postgres';
import {decryptLinkedSecret} from './whatsapp_linked.js';
type Claim={challenge_id:string;tenant_id:string;user_id:string;phone:string;channel_id:string;ciphertext:Buffer};
export function citizenvoicePhoneOtpMessage(code:string){
 if(!/^\d{6}$/.test(code))throw Error('invalid_otp_payload');
 return 'Citizenvoice verification code: '+code+'\n\nEnter this code in the Citizenvoice app. It expires in 5 minutes. Do not share it, even with our assistant.\n\nShigar da wannan lambar a manhajar Citizenvoice. Kada ka ba kowa lambar, ko da mataimakinmu ne.';
}
export function createWhatsAppPhoneOtpWorker(input:{pool:Pick<Pool,'query'>;sessionKey:string;channels:()=>string[];send:(channelId:string,jid:string,body:string)=>Promise<string>}){
 const key=createHmac('sha256',Buffer.from(input.sessionKey,'base64')).update('citizenvoice-phone-otp/v1').digest('base64');
 let lastPrune=0;
 return {async runOnce(){
  await input.pool.query(`UPDATE security.citizenvoice_phone_challenges SET state='expired',ciphertext=NULL
   WHERE expires_at<=clock_timestamp() AND state IN ('queued','claimed','sent','uncertain')`);
  await input.pool.query(`UPDATE security.citizenvoice_phone_challenges SET state='uncertain',ciphertext=NULL
   WHERE state='claimed' AND claimed_at<clock_timestamp()-interval '1 minute'`);
  if(Date.now()-lastPrune>=60_000){await input.pool.query(`DELETE FROM security.citizenvoice_phone_challenges WHERE created_at<clock_timestamp()-interval '24 hours'`);lastPrune=Date.now();}
  const channels=input.channels();if(!channels.length)return;
  const result=await input.pool.query<Claim>(`WITH next AS MATERIALIZED (
    SELECT v.challenge_id,v.tenant_id,v.user_id,v.phone,v.channel_id,v.ciphertext
    FROM security.citizenvoice_phone_challenges v JOIN security.whatsapp_channels c USING(tenant_id,channel_id)
    JOIN security.whatsapp_assistants a USING(tenant_id,channel_id)
    WHERE v.state='queued' AND v.expires_at>clock_timestamp() AND v.channel_id=ANY($1::uuid[])
    AND c.enabled AND c.state='connected' AND c.call_target_channel_id IS NULL AND c.lease_expires_at>clock_timestamp() AND a.number_purpose='service'
    ORDER BY v.created_at LIMIT 1 FOR UPDATE OF v SKIP LOCKED
   ), claim AS (
    UPDATE security.citizenvoice_phone_challenges v SET state='claimed',claimed_at=clock_timestamp(),ciphertext=NULL
    FROM next WHERE v.challenge_id=next.challenge_id RETURNING v.challenge_id
   ) SELECT next.* FROM next JOIN claim USING(challenge_id)`,[channels]);
  const row=result.rows[0];if(!row)return;
  let state='uncertain';
  try{
   const payload=JSON.parse(decryptLinkedSecret(row.ciphertext,key)) as {id:string;tenantId:string;userId:string;phone:string;channelId:string;code:string};
   if(payload.id!==row.challenge_id||payload.tenantId!==row.tenant_id||payload.userId!==row.user_id||payload.phone!==row.phone||payload.channelId!==row.channel_id||!/^\+234[1-9]\d{9}$/.test(row.phone))throw Error('otp_binding_invalid');
   const current=await input.pool.query(`SELECT 1 FROM security.citizenvoice_phone_challenges v JOIN security.whatsapp_channels c USING(tenant_id,channel_id)
    JOIN security.whatsapp_assistants a USING(tenant_id,channel_id) WHERE v.challenge_id=$1 AND v.state='claimed' AND v.expires_at>clock_timestamp()
    AND c.enabled AND c.state='connected' AND c.call_target_channel_id IS NULL AND a.number_purpose='service'`,[row.challenge_id]);
   if(!current.rows.length)return;
   await input.send(row.channel_id,row.phone.slice(1)+'@s.whatsapp.net',citizenvoicePhoneOtpMessage(payload.code));
   state='sent';
  }catch{/* No OTP, destination or provider message body in logs. Do not retry an uncertain send. */}
  await input.pool.query(`UPDATE security.citizenvoice_phone_challenges SET state=$2 WHERE challenge_id=$1 AND state='claimed'`,[row.challenge_id,state]);
 }};
}
