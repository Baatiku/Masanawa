import {describe,expect,it,vi} from 'vitest';
import {readWhatsAppOperationalHealth} from './whatsapp_health.js';
describe('WhatsApp operational health',()=>{
 it('isolates channel diagnostics and never reports configured scope as live provider acceptance',async()=>{
  const query=vi.fn(async(_sql:string,_params:unknown[])=>({rows:[{state:'connected',enabled:true,number_purpose:'service',reply_mode:'always',lease_live:false,stale_claims:2,uncertain_jobs:1,uncertain_messages:1,requested_purchases:1,recent_voice_fallbacks:3,private:'secret'}]}));
  const result=await readWhatsAppOperationalHealth({query} as never,'tenant-a','channel-a',{MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:'channel-a',MASANAWA_CITIZENVOICE_WHATSAPP_BILLS_CHANNELS:'channel-a'});
  expect(query.mock.calls[0]?.[1]).toEqual(['tenant-a','channel-a']);expect(result?.scopes.BILLS).toBe(true);
  expect(result?.qualification).toBe('configuration_only_not_provider_acceptance');
  expect(result?.warnings).toContain('manual_delivery_reconciliation_required');expect(result?.warnings).toContain('voice_provider_degraded');
  expect(JSON.stringify(result)).not.toContain('secret');
 });
 it('returns no health for a missing channel and does not qualify a personal channel',async()=>{
  const query=vi.fn(async()=>({rows:[] as Record<string,unknown>[]}));
  expect(await readWhatsAppOperationalHealth({query} as never,'tenant','missing',{})).toBeNull();
  query.mockResolvedValueOnce({rows:[{state:'connected',number_purpose:'personal'}]});
  const result=await readWhatsAppOperationalHealth({query} as never,'tenant','channel',{MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:'channel'});
  expect(result?.scopes.PILOT).toBe(false);
 });
});
