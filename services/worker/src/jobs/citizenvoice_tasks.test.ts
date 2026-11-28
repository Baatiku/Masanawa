import {describe,expect,it} from 'vitest';
import {recentServiceTasks,serviceTaskCommand} from './citizenvoice_tasks.js';
describe('Read-only service task resumption',()=>{
 it('recognizes explicit task commands without intercepting purchases or ordinary questions',()=>{
  expect(serviceTaskCommand('Resume news')).toBe('news');
  expect(serviceTaskCommand('Ci gaba da labarai')).toBe('news');
  expect(serviceTaskCommand('Continue guide')).toBe('civic');
  expect(serviceTaskCommand('My tasks')).toBe('list');
  expect(serviceTaskCommand('Continue my data purchase')).toBeNull();
 });
 it('restores the most recent selector of each permitted service independently',()=>{
  const rows=[{body:'Citizenvoice civic guidance\n\nTenancy information',source_body:'Tenant rights in Kano'},
   {body:'Unrelated chat',source_body:'Hello'},
   {body:'Citizenvoice News · KATSINA\n\nRecent headline',source_body:'Katsina fa?'},
   {body:'Citizenvoice News · Nigeria\n\nOlder headline',source_body:'News'}];
  expect(recentServiceTasks(rows,{news:true,civic:true})).toEqual([{kind:'civic',selector:{article:'tenancy',state:'kano'}},{kind:'news',state:'katsina'}]);
  expect(recentServiceTasks(rows,{news:false,civic:true})).toHaveLength(1);
  expect(recentServiceTasks(rows,{news:false,civic:false})).toEqual([]);
 });
 it('ignores unavailable or unknown results and unrecognized civic selectors',()=>{
  expect(recentServiceTasks([{body:'Citizenvoice News · UNKNOWN\n\nHeadline',source_body:'News'},
    {body:'Citizenvoice civic guidance\n\nAnything',source_body:'guide private-token-123'},
    {body:'The news feed is temporarily unavailable.',source_body:'News'}],{news:true,civic:true})).toEqual([]);
 });
});
