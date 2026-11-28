import {describe,expect,it,vi} from 'vitest';
import {forumReplyCommand,canSubmitForumReply,submitForumReply} from './citizenvoice_forum_reply.js';
const channelId='12345678-1234-1234-1234-123456789abc',ctx={channelId,numberPurpose:'service',roleLevel:5,permissions:['faq','advanced_actions']};
const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_FORUM_CHANNELS:channelId,
 MASANAWA_CITIZENVOICE_WHATSAPP_PARTICIPATION_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_FORUM_REPLY_CHANNELS:channelId};
describe('Explicit single-use civic reply',()=>{
 it('accepts literal user text only in bounded civic rooms',()=>{
  expect(forumReplyCommand('Reply in CAC: How do I register my business?')).toEqual({room:'cac',body:'How do I register my business?'});
  expect(forumReplyCommand('Rubuta saƙo a tenants: Ina neman bayani.')).toEqual({room:'tenants',body:'Ina neman bayani.'});
  expect(forumReplyCommand('Reply in national: hello')).toBeNull();
  expect(forumReplyCommand('Reply in CAC: '+ 'x'.repeat(2001))).toBeNull();
  expect(canSubmitForumReply(ctx,env)).toBe(true);
  expect(canSubmitForumReply({...ctx,roleLevel:4},env)).toBe(false);
  expect(canSubmitForumReply(ctx,{...env,MASANAWA_CITIZENVOICE_WHATSAPP_FORUM_REPLY_CHANNELS:''})).toBe(false);
 });
 it('binds the original incoming message, user grant, canonical budget and moderation queue',async()=>{
  const query=vi.fn(async(_sql:string,_args:unknown[])=>({rows:[{state:'pending'}]}));
  const subject={tenantId:'tenant_1',channelId,threadId:'12345678-1234-1234-1234-123456789abd',messageId:'12345678-1234-1234-1234-123456789abe',createdAt:'2026-11-28T12:00:00Z'};
  expect(await submitForumReply({query} as never,subject,{room:'cac',body:'My exact words'})).toBe('pending');
  const [sql,args]=query.mock.calls[0]!;
  expect(args.slice(0,4)).toEqual([subject.tenantId,channelId,subject.threadId,subject.messageId]);
  expect(args[5]).toBe('My exact words');expect(sql).toContain("g.scope='forum.reply'");expect(sql).toContain('g.granted_at<=src.created_at');expect(sql).toContain('FOR UPDATE OF l');expect(sql).toContain('agents.forum_write_budget');expect(sql).toContain('DELETE FROM security.whatsapp_access_grants');
 });
});
