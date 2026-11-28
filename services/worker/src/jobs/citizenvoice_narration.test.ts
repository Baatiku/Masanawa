import {describe,expect,it} from 'vitest';
import {matchesPublicNarration,publicNarrationScript} from './citizenvoice_narration.js';
const channelId='12345678-1234-1234-1234-123456789abc',ctx={channelId,numberPurpose:'service',roleLevel:1,permissions:['faq']};
const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_NARRATION_CHANNELS:channelId};
describe('Optional source-preserving public narration',()=>{
 it('requires explicit qualification and removes only links from spoken copy',()=>{
  const original='Citizenvoice News · Nigeria\n\nVerified headline\nPublisher · 2026-11-28\nhttps://example.com/news';
  const speech=publicNarrationScript(ctx,env,original,true);
  expect(speech).toContain('Verified headline');expect(speech).not.toContain('https://');expect(speech).toContain('rubutun asali');
  expect(publicNarrationScript({...ctx,numberPurpose:'personal'},env,original,false)).toBeNull();
  expect(publicNarrationScript(ctx,{},original,false)).toBeNull();
  expect(publicNarrationScript(ctx,env,'Your wallet balance is ₦1000',false)).toBeNull();
  expect(publicNarrationScript(ctx,env,'Citizenvoice News · Nigeria\n\nOTP 123456',false)).toBeNull();
 });
 it('rejects omitted, changed and additional spoken words or numbers',()=>{
  expect(matchesPublicNarration('Source text. 100 naira.','source text.   100 naira.')).toBe(true);
  expect(matchesPublicNarration('Source text. 100 naira.','Source text. 1000 naira.')).toBe(false);
  expect(matchesPublicNarration('Source text.','Source text. Additional advice.')).toBe(false);
 });
});
