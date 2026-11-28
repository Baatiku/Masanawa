import {describe,expect,it,vi} from 'vitest';
import {canReadForum,forumSelector,getForum,renderForum,forumParticipationSelector,canOpenForumComposer} from './citizenvoice_forum.js';
const channelId='12345678-1234-1234-1234-123456789abc',ctx={channelId,numberPurpose:'service',roleLevel:1,permissions:['faq']};
describe('QR-linked public Forum read scope',()=>{
 it('requires separate explicit channel qualification and refuses political or publication actions',()=>{
  const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_FORUM_CHANNELS:channelId};
  expect(canReadForum(ctx,env)).toBe(true);
  expect(canReadForum({...ctx,numberPurpose:'personal'},env)).toBe(false);
  expect(canReadForum({...ctx,permissions:[]},env)).toBe(false);
  expect(canReadForum(ctx,{MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId})).toBe(false);
  expect(forumSelector('Forum rooms')).toEqual({kind:'rooms'});
  expect(forumSelector('Dakunan Forum')).toEqual({kind:'rooms'});
  expect(forumSelector('Bayanan Forum CAC')).toEqual({kind:'topics',room:'cac'});
  expect(forumSelector('Latest forum updates in CAC')).toEqual({kind:'topics',room:'cac'});
  for(const text of ['post in CAC forum','forum national','forum inec','forum CAC 08012345678','vote in forum'])expect(forumSelector(text)).toBeNull();
 });
 it('allows explicit composer navigation but not arbitrary text or political rooms',()=>{
  const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_FORUM_CHANNELS:channelId};
  expect(forumParticipationSelector('Create a topic in CAC forum')).toEqual({room:'cac'});
  expect(forumParticipationSelector('post in tenants')).toEqual({room:'tenants'});
  expect(forumParticipationSelector('post in national')).toBeNull();
  expect(forumParticipationSelector('post in CAC with my complaint')).toBeNull();
  expect(canOpenForumComposer(ctx,env)).toBe(false);
  expect(canOpenForumComposer(ctx,{...env,MASANAWA_CITIZENVOICE_WHATSAPP_PARTICIPATION_CHANNELS:channelId})).toBe(true);
 });
 it('projects only bounded room-matched public titles and canonical links without bodies or identifiers',async()=>{
  const selector={kind:'topics',room:'cac'} as const;
  const id='6c7eb432-2250-4d76-8ae4-17a41bbc92ca';
  const data={topics:[{id,room:'cac',system_channel:false,title:'Registration help 08012345678',body:'PRIVATE CONTENT',user_id:'PRIVATE ID'},
   {id,room:'cac',system_channel:false,title:'Duplicate'},{id:'a',room:'cac',system_channel:false,title:'Invalid id'},
   {id:'7c7eb432-2250-4d76-8ae4-17a41bbc92ca',room:'national',system_channel:false,title:'Wrong room'}]};
  const result=renderForum(data,selector,'https://example.com');
  expect(result).toContain('Registration help [redacted]');expect(result).toContain('https://example.com/?tab=forum&topic='+id);
  expect(result).toContain('not verified news');
  for(const x of ['08012345678','PRIVATE CONTENT','PRIVATE ID','Duplicate','Invalid id','Wrong room'])expect(result).not.toContain(x);
  const f=vi.fn(async()=>Response.json(data)) as unknown as typeof fetch;
  expect(await getForum('https://example.com',selector,f)).toBe(result);
  expect(f).toHaveBeenCalledWith('https://example.com/api/forum/topics?room=cac&sort=recent',expect.objectContaining({redirect:'error'}));
 });
 it('never lists out-of-scope rooms and requires the moderated public catalogue',()=>{
  expect(renderForum({rooms:[],moderated:false},{kind:'rooms'},'https://example.com')).toBeNull();
  const result=renderForum({moderated:true,rooms:[{id:'cac',name:'CAC'},{id:'inec',name:'INEC'}]},{kind:'rooms'},'https://example.com');
  expect(result).toContain('forum cac');expect(result).not.toContain('INEC');
 });
});

it('localizes empty room and source outage notices without rewriting citizen titles',async()=>{
 expect(renderForum({topics:[]},{kind:'topics',room:'cac'},'https://example.com',true)).toContain('Babu batutuwan');
 expect(renderForum({moderated:true,rooms:[{id:'cac',name:'CAC'}]},{kind:'rooms'},'https://example.com',true)).toContain('Rubuta umarnin');
 const f=vi.fn(async()=>new Response('',{status:503})) as unknown as typeof fetch;
 expect(await getForum('https://example.com',{kind:'topics',room:'cac'},f,true)).toContain('Ban iya samo');
});
