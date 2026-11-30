import {describe,expect,it} from 'vitest';
import {recentServiceTasks,serviceTaskCommand,serviceTaskKey,selectServiceTask,taskCheckpoint,checkedServiceTask} from './citizenvoice_tasks.js';
describe('Read-only service task resumption',()=>{
 it('recognizes explicit task commands without intercepting purchases or ordinary questions',()=>{
  expect(serviceTaskCommand('Resume news')).toBe('news');
  expect(serviceTaskCommand('Ci gaba da labarai')).toBe('news');
  expect(serviceTaskCommand('Continue guide')).toBe('civic');
  expect(serviceTaskCommand('My tasks')).toBe('list');
  expect(serviceTaskCommand('Resume forum')).toBe('forum');
  expect(serviceTaskCommand('Ci gaba da Forum')).toBe('forum');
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
 it('recovers only approved read-only Forum room selectors, including resumed requests',()=>{
  const rows=[{body:'Citizenvoice Forum · CAC\n\nRecent topics',source_body:'Resume forum'},
    {body:'Citizenvoice Forum · NIMC\n\nOlder topics',source_body:'Forum NIMC'}];
  expect(recentServiceTasks(rows,{news:false,civic:false,forum:true})).toEqual([{kind:'forum',selector:{kind:'topics',room:'cac'}}]);
  expect(recentServiceTasks(rows,{news:false,civic:false,forum:false})).toEqual([]);
  expect(recentServiceTasks([{body:'Citizenvoice Forum · NATIONAL\n\nOther',source_body:'Forum national'}],{news:false,civic:false,forum:true})).toEqual([]);
 });
 it('ignores unavailable or unknown results and unrecognized civic selectors',()=>{
  expect(recentServiceTasks([{body:'Citizenvoice News · UNKNOWN\n\nHeadline',source_body:'News'},
    {body:'Citizenvoice civic guidance\n\nAnything',source_body:'guide private-token-123'},
    {body:'The news feed is temporarily unavailable.',source_body:'News'}],{news:true,civic:true})).toEqual([]);
 });
});

it('persists only bounded selectors and never restores financial authority',()=>{
 const scopes={news:true,civic:true,forum:true,wallet:true,bills:false,data:true};
 const rows=[{service_task:{kind:'wallet',action:'utility'}},{service_task:{kind:'wallet',action:'send'}},{service_task:{kind:'data'}},
  {service_task:{kind:'civic',selector:{article:'tenancy',state:'kano'}}}];
 expect(recentServiceTasks(rows,scopes)).toEqual([{kind:'wallet',action:'send'},{kind:'data'},{kind:'civic',selector:{article:'tenancy',state:'kano'}}]);
 expect(checkedServiceTask({kind:'wallet',action:'send',amountKobo:100000})).toBeNull();
 expect(checkedServiceTask({kind:'wallet',action:['send']})).toBeNull();
 expect(checkedServiceTask({kind:'forum',selector:{kind:'rooms',privateText:'secret'}})).toBeNull();
 expect(checkedServiceTask({kind:'civic',selector:{article:'tenancy',room:'cac'}})).toBeNull();
 expect(checkedServiceTask({kind:'civic',selector:{article:'tenancy',recipient:'secret'}})).toBeNull();
 expect(checkedServiceTask({kind:'civic',selector:{article:'invalid'}})).toBeNull();
 expect(taskCheckpoint({kind:'news',state:'kano'},'Feed unavailable')).toBeNull();
 expect(taskCheckpoint({kind:'news',state:'kano'},'Citizenvoice News · KANO\n\nHeadline')).toEqual({kind:'news',state:'kano'});
});

it('retains distinct permitted wallet navigation checkpoints without duplicating or restoring amounts',()=>{
 const rows=[{service_task:{kind:'wallet',action:'utility'}},{service_task:{kind:'wallet',action:'send'}},
  {service_task:{kind:'wallet',action:'send'}},{service_task:{kind:'wallet',action:'airtime'}},
  {service_task:{kind:'wallet',action:'request'}},{service_task:{kind:'data'}}];
 expect(recentServiceTasks(rows,{news:false,civic:false,wallet:true,bills:true,data:true})).toEqual([
  {kind:'wallet',action:'utility'},{kind:'wallet',action:'send'},{kind:'wallet',action:'airtime'},
  {kind:'wallet',action:'request'},{kind:'data'}]);
 expect(recentServiceTasks(rows,{news:false,civic:false,wallet:true,bills:false,data:false})).toEqual([
  {kind:'wallet',action:'send'},{kind:'wallet',action:'request'}]);
});

it('keeps multiple distinct typed information tasks rather than overwriting a different state, guide or room',()=>{
 const rows=[{service_task:{kind:'news',state:'kano'}},{service_task:{kind:'news',state:'lagos'}},{service_task:{kind:'news',state:'kano'}},
  {service_task:{kind:'civic',selector:{article:'tenancy',state:'kano'}}},{service_task:{kind:'civic',selector:{article:'arrest'}}},
  {service_task:{kind:'forum',selector:{kind:'topics',room:'cac'}}},{service_task:{kind:'forum',selector:{kind:'topics',room:'nimc'}}}];
 expect(recentServiceTasks(rows,{news:true,civic:true,forum:true})).toHaveLength(6);
 expect(recentServiceTasks(rows,{news:false,civic:true,forum:false})).toHaveLength(2);
});

it('selects a stable exact task across intervening requests, never infers a replacement or a private target',()=>{
 const tasks=recentServiceTasks([{service_task:{kind:'news',state:'kano'}},{service_task:{kind:'news',state:'lagos'}},
  {service_task:{kind:'civic',selector:{article:'tenancy',state:'kano'}}},{service_task:{kind:'data'}}],{news:true,civic:true,data:true});
 expect(tasks.map(serviceTaskKey)).toEqual(['news:kano','news:lagos','civic:article:tenancy:kano','data']);
 expect(selectServiceTask(tasks,serviceTaskCommand('Resume task news:lagos')!)).toEqual({kind:'news',state:'lagos'});
 expect(selectServiceTask(tasks,serviceTaskCommand('Ci gaba da aiki civic:article:tenancy:kano')!)).toEqual({kind:'civic',selector:{article:'tenancy',state:'kano'}});
 expect(selectServiceTask(tasks,serviceTaskCommand('Resume task wallet:send')!)).toBeUndefined();
 expect(selectServiceTask(tasks,serviceTaskCommand('Resume task news:plateau')!)).toBeUndefined();
 expect(serviceTaskCommand('Resume task wallet:send 5000')).toBeNull();
});
