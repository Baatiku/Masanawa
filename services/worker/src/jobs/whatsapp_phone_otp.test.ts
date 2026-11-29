import {createHmac} from 'node:crypto';
import {expect,it,vi} from 'vitest';
import {encryptLinkedSecret} from './whatsapp_linked.js';
import {createWhatsAppPhoneOtpWorker} from './whatsapp_phone_otp.js';
const sessionKey=Buffer.alloc(32,23).toString('base64');
const key=createHmac('sha256',Buffer.from(sessionKey,'base64')).update('citizenvoice-phone-otp/v1').digest('base64');
function fixture(tampered=false,sendFails=false){
 const payload={id:'challenge',tenantId:'tenant',userId:'user',phone:'+2348031234567',channelId:'channel',code:'003492'};
 const cipher=encryptLinkedSecret(JSON.stringify(payload),key);
 if(tampered)cipher[18]=(cipher[18]??0)^1;
 const writes:string[]=[];let claimed=false;
 const query=vi.fn(async(sql:string,args?:unknown[])=>{
  if(sql.includes('WITH next AS MATERIALIZED')){if(claimed)return {rows:[]};claimed=true;return {rows:[{challenge_id:payload.id,tenant_id:payload.tenantId,user_id:payload.userId,phone:payload.phone,channel_id:payload.channelId,ciphertext:cipher}]};}
  if(sql.includes('SELECT 1 FROM security.citizenvoice_phone_challenges'))return {rows:[{present:1}]};
  if(sql.includes('SET state=$2'))writes.push(String(args?.[1]));
  return {rows:[]};
 });
 const send=vi.fn(async(_channel:string,_jid:string,_body:string)=>{if(sendFails)throw Error('provider response uncertain');return 'message-receipt';});
 return {worker:createWhatsAppPhoneOtpWorker({pool:{query} as never,sessionKey,channels:()=>['channel'],send}),send,writes,query};
}
it('dispatches a six-digit OTP through the existing linked service socket, only once',async()=>{
 const f=fixture();await f.worker.runOnce();await f.worker.runOnce();
 expect(f.send).toHaveBeenCalledTimes(1);const [channel,jid,body]=f.send.mock.calls[0]!;
 expect(channel).toBe('channel');expect(jid).toBe('2348031234567@s.whatsapp.net');expect(body).toContain('Citizenvoice verification code: 003492');
 expect(body).toContain('Enter this code in the Citizenvoice app');expect(f.writes).toEqual(['sent']);
});
it('does not send tampered encrypted jobs or retry a possibly delivered OTP',async()=>{
 const tampered=fixture(true);await tampered.worker.runOnce();expect(tampered.send).not.toHaveBeenCalled();expect(tampered.writes).toEqual(['uncertain']);
 const uncertain=fixture(false,true);await uncertain.worker.runOnce();await uncertain.worker.runOnce();expect(uncertain.send).toHaveBeenCalledTimes(1);expect(uncertain.writes).toEqual(['uncertain']);
});
