import {describe,expect,it,vi} from 'vitest';
import {canReadCivicGuidance,civicGuidanceSelector,getCivicGuidance,renderCivicGuidance} from './citizenvoice_civic.js';
const channelId='12345678-1234-1234-1234-123456789abc',ctx={channelId,numberPurpose:'service',roleLevel:1,permissions:['faq']};
describe('Canonical civic guidance',()=>{
 it('requires both explicit pilot and civic scopes and never enables personal numbers',()=>{
  const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_CIVIC_CHANNELS:channelId};
  expect(canReadCivicGuidance(ctx,{})).toBe(false);
  expect(canReadCivicGuidance(ctx,{MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId})).toBe(false);
  expect(canReadCivicGuidance(ctx,env)).toBe(true);
  expect(canReadCivicGuidance({...ctx,numberPurpose:'personal'},env)).toBe(false);
  expect(canReadCivicGuidance({...ctx,permissions:[]},env)).toBe(false);
 });
 it('maps natural questions to fixed public identifiers without forwarding private text',()=>{
  expect(civicGuidanceSelector('How do I register a business name with CAC? My phone is 08012345678')).toEqual({article:'cac-business-registration'});
  expect(civicGuidanceSelector('Tenant rights in Kano')).toEqual({article:'tenancy',state:'kano'});
  expect(civicGuidanceSelector('How can I correct my NIN?')).toEqual({article:'nimc-self-service-modification'});
  expect(civicGuidanceSelector('guide cac-business-registration')).toEqual({article:'cac-business-registration'});
  expect(civicGuidanceSelector('Buy me MTN data')).toBeNull();
  expect(civicGuidanceSelector('guide private-token-123')).toBeNull();
  expect(civicGuidanceSelector('guide cac')).toEqual({article:'cac'});
  expect(civicGuidanceSelector('guide rights')).toEqual({room:'rights'});
 });
 it('preserves the canonical steps and legal reference, rejects mismatched articles',async()=>{
  const selected={article:'tenancy',state:'kano'};
  const payload={article:'tenancy',jurisdiction:'Kano',articles:[{id:'tenancy',title:'Tenancy',meaning:'General guidance',steps:['Retain your agreement'],reference:'Reviewed law',limit:'Local law varies'}],local:[]};
  const response=renderCivicGuidance(payload,selected);
  expect(response).toContain('Retain your agreement');expect(response).toContain('Reviewed law');expect(response).toContain('Detailed local guidance is not available');
  expect(renderCivicGuidance({...payload,article:'other'},selected)).toBeNull();
  const f=vi.fn(async()=>Response.json(payload)) as unknown as typeof fetch;
  expect(await getCivicGuidance('https://example.com',selected,f)).toContain('Reviewed law');
  expect(f).toHaveBeenCalledWith('https://example.com/api/civic-guidance?article=tenancy&state=kano',expect.objectContaining({redirect:'error'}));
 });
});

it('routes standard Hausa civic questions to fixed verified guide selectors',()=>{
 expect(civicGuidanceSelector('Haƙƙin masu haya a Kano')).toEqual({article:'tenancy',state:'kano'});
 expect(civicGuidanceSelector('Gyara lambar NIN')).toEqual({article:'nimc-self-service-modification'});
 expect(civicGuidanceSelector('Rajistar kasuwanci')).toEqual({article:'cac-business-registration'});
});

it('localizes civic notices while keeping the exact source reference and original steps',async()=>{
 const payload={article:'tenancy',jurisdiction:'Kano',articles:[{id:'tenancy',title:'Tenancy',meaning:'Original legal guidance',steps:['Retain your agreement'],reference:'Reviewed law'}],local:[]};
 const result=renderCivicGuidance(payload,{article:'tenancy',state:'kano'},true);
 expect(result).toContain('Madogara: Reviewed law');expect(result).toContain('Retain your agreement');expect(result).toContain('Babu cikakken bayani');
 const f=vi.fn(async()=>new Response('',{status:404})) as unknown as typeof fetch;
 expect(await getCivicGuidance('https://example.com',{article:'tenancy'},f,true)).toContain('Babu wannan jagora');
});
