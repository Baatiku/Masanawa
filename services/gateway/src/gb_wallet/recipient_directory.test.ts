import {describe,it,expect,vi} from 'vitest';
import {createGbRecipientDirectory,recipientSearchTerm} from './recipient_directory.js';
import type {Pool} from '@masanawa/postgres';

describe('verified Nigerian transfer aliases',()=>{
 it('normalizes local, international and trunk-free aliases identically',()=>{
  for(const value of ['8031234567','08031234567','+2348031234567','002348031234567','803 123 4567']){
   expect(recipientSearchTerm(value)).toEqual({kind:'phone',value:'+2348031234567',localPhone:'08031234567'});
  }
 });
 it('does not expose partially entered phone numbers',()=>{
  for(const value of ['803123456','0803','123456','+234803123'])expect(recipientSearchTerm(value)).toBeNull();
 });
 it('never searches unverified contact_phone for payment aliases',async()=>{
  const query=vi.fn(async(_sql:string,_params:unknown[])=>({rows:[]}));
  const directory=createGbRecipientDirectory({query} as unknown as Pick<Pool,'query'>);
  await directory.search({tenantId:'tenant',userId:'sender'},'8031234567');
  expect(query).toHaveBeenCalledTimes(1);
  const [sql,params]=query.mock.calls[0]!;
  expect(sql).toContain('security.citizenvoice_verified_phones');
  expect(sql).toContain('s.phone=$3');
  expect(sql).not.toContain('s.contact_phone');
  expect(params).toEqual(['tenant','sender','+2348031234567']);
 });
});

describe('recent transfer recipients',()=>{
 it('selects only the actor’s completed NGN sends and reapplies recipient safety controls',async()=>{
  const query=vi.fn(async(_sql:string,_params:unknown[])=>({rows:[{user_id:'bob',handle:'bob.user',display_name:'Bob',avatar_url:null}]}));
  const directory=createGbRecipientDirectory({query} as unknown as Pick<Pool,'query'>);
  expect(await directory.recent({tenantId:'tenant',userId:'alice'})).toEqual([{userId:'bob',username:'bob.user',displayName:'Bob',avatarUrl:null,active:true}]);
  const [sql,params]=query.mock.calls[0]!;
  expect(sql).toContain("purpose='send' AND state='completed'");
  expect(sql).toContain('tenant_id=$1 AND user_id=$2');
  expect(sql).toContain('talks.safety_preferences');
  expect(sql).toContain('security.platform_account_controls');
  expect(sql).toContain('LIMIT 8');
  expect(params).toEqual(['tenant','alice']);
 });
});
