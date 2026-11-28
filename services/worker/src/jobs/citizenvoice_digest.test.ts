import {describe,expect,it,vi} from 'vitest';
import {digestCommand,digestAllowed,changeDigest,verifyDigest,queueDailyDigests} from './citizenvoice_digest.js';
const channelId='12345678-1234-1234-1234-123456789abc',ctx={channelId,numberPurpose:'service',roleLevel:1,permissions:['faq']};
const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_DIGEST_CHANNELS:channelId};
const subject={tenantId:'tenant_1',channelId,threadId:'6c7eb432-2250-4d76-8ae4-17a41bbc92ca',messageId:'7c7eb432-2250-4d76-8ae4-17a41bbc92ca',createdAt:'2026-11-28T12:00:00Z'};
describe('Explicit daily information consent',()=>{
 it('accepts exact public selectors only',()=>{
  expect(digestCommand('Subscribe news Kano')).toEqual({action:'subscribe',kind:'news',scope:'kano'});
  expect(digestCommand('Subscribe forum CAC')).toEqual({action:'subscribe',kind:'forum',scope:'cac'});
  expect(digestCommand('unsubscribe')).toEqual({action:'unsubscribe',kind:'all'});
  expect(digestCommand('Karɓi labaran Kano kullum')).toEqual({action:'subscribe',kind:'news',scope:'kano'});
  expect(digestCommand('Dakatar da labarai')).toEqual({action:'unsubscribe',kind:'news'});
  expect(digestCommand('Dakatar da dukkan bayanai')).toEqual({action:'unsubscribe',kind:'all'});
  expect(digestCommand('subscribe forum national')).toBeNull();
  expect(digestCommand('subscribe news Kano private address')).toBeNull();
  expect(digestAllowed(ctx,env,'news')).toBe(true);
  expect(digestAllowed(ctx,env,'forum')).toBe(false);
  expect(digestAllowed({...ctx,numberPurpose:'personal'},env,'news')).toBe(false);
 });
 it('persists explicit opt-out tombstones and fences old commands',async()=>{
  const query=vi.fn(async(_sql:string,_params?:unknown[])=>({rows:[]}));
  await changeDigest({query} as never,subject,{action:'unsubscribe',kind:'all'});
  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls.every(([sql,params])=>sql.includes('consent_at<EXCLUDED.consent_at')&&params?.[5]===false)).toBe(true);
 });
 it('does not schedule or dispatch when qualification is absent or consent was revoked',async()=>{
  const query=vi.fn(async(_sql:string,_params?:unknown[])=>({rows:[]}));
  const fetcher=vi.fn() as unknown as typeof fetch;
  await queueDailyDigests({query} as never,{},'https://example.com',fetcher);
  expect(query).not.toHaveBeenCalled();
  const key='wa_digest_news_'+subject.messageId+'_2026-11-28';
  expect(await verifyDigest({query} as never,env,ctx,{tenantId:subject.tenantId,threadId:subject.threadId,key})).toBe(false);
  expect(query.mock.calls[0]?.[0]).toContain('s.enabled');
  expect(query.mock.calls[0]?.[0]).toContain('s.consent_message_id=$5');
  expect(fetcher).not.toHaveBeenCalled();
 });
});
