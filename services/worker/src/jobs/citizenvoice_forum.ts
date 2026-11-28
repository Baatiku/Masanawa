import {availableCitizenvoiceSkills,isCitizenvoicePilot} from './citizenvoice_whatsapp.js';
type Context=Parameters<typeof isCitizenvoicePilot>[0];
type Env=Parameters<typeof isCitizenvoicePilot>[1];
// Initial read-only scope: civic service rooms, not electoral or political rooms.
const rooms=['rights','tenants','police','employment','banking','electricity','education','health','digital','business','cac','nimc','nafdac','frsc','nhrc','fccpc','cbn','ndpc'] as const;
type Room=typeof rooms[number];
type Selector={kind:'rooms'}|{kind:'topics';room:Room};
export function canReadForum(ctx:Context,env:Env):boolean{
 return availableCitizenvoiceSkills(ctx,env).some(skill=>skill.id==='forum');
}
export function forumSelector(message:string):Selector|null{
 const s=message.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
 if(/^(?:forum rooms|list forum rooms|show forum rooms|public forum rooms|dakunan forum)$/.test(s))return {kind:'rooms'};
 const m=s.match(/^(?:forum|forum updates|forum topics|latest forum topics|latest forum updates)\s+(?:in |for )?([a-z]+)$/)??s.match(/^([a-z]+)\s+forum(?: updates| topics)?$/)??s.match(/^bayanan forum ([a-z]+)$/);
 const room=rooms.find(x=>x===m?.[1]);
 return room?{kind:'topics',room}:null;
}
export function forumParticipationSelector(message:string):{room:Room}|null{
 const s=message.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
 const m=s.match(/^(?:create (?:a )?topic|post|start (?:a )?discussion) (?:in|on) (?:the )?([a-z]+)(?: forum)?$/)??s.match(/^rubuta sabon batu a (?:forum )?([a-z]+)$/);
 const room=rooms.find(x=>x===m?.[1]);return room?{room}:null;
}
export function canOpenForumComposer(ctx:Context,env:Env):boolean{
 return availableCitizenvoiceSkills(ctx,env).some(s=>s.id==='forum_compose');
}
export function forumComposerLink(origin:string,selection:{room:Room},ha:boolean){
 const url=new URL('/',origin);if(url.protocol!=='https:'||url.username||url.password)throw Error('invalid_forum_origin');
 url.searchParams.set('tab','forum');url.searchParams.set('forumAction','compose');url.searchParams.set('forumRoom',selection.room);
 return (ha?'Shiga asusunka domin rubuta sabon batu a Forum. Za ka duba saƙonka da duk wani kuɗin da ake buƙata kafin ka aika shi. Ba a wallafa komai daga wannan saƙon ba.':'Open the signed-in Forum composer. Review your own topic and any applicable fee before submitting it for moderation. Nothing has been posted by this message.')+'\n'+url.href;
}
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
// Public headlines can still contain inadvertently published personal details.
// Never copy phone numbers, email addresses, links, or long digit sequences.
const title=(v:unknown)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/https?:\/\/\S+|www\.\S+|[^\s@]+@[^\s@]+\.[^\s@]+/gi,'[redacted]').replace(/(?:\+?\d[\s().-]*){7,}/g,'[redacted]').trim().slice(0,160):'';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function renderForum(payload:unknown,selector:Selector,origin:string,ha=false):string|null{
 const d=object(payload);
 if(selector.kind==='rooms'){
  if(!Array.isArray(d.rooms)||d.moderated!==true)return null;
  const items=d.rooms.slice(0,50).flatMap(x=>{const a=object(x),id=rooms.find(r=>r===a.id),name=title(a.name);return id&&name?[name+' — forum '+id]:[];});
  return items.length?'Citizenvoice Forum · Service rooms\n\n'+items.join('\n')+(ha?'\n\nRubuta umarnin ɗakin da kake so domin ganin batutuwan da aka wallafa.':'\n\nReply with a room command to view published topics.'):null;
 }
 if(!Array.isArray(d.topics))return null;
 const seen=new Set<string>(),items:string[]=[];
 for(const x of d.topics.slice(0,30)){
  const a=object(x),name=title(a.title),id=a.id;
  if(a.room!==selector.room||a.system_channel!==false||typeof id!=='string'||!uuid.test(id)||!name||seen.has(id))continue;
  // The canonical public API returns published topics only. Content is citizen
  // discussion, not verified fact or official institutional communication.
  const url=new URL('/',origin);url.searchParams.set('tab','forum');url.searchParams.set('topic',id);
  seen.add(id);items.push(name+'\n'+url.href);if(items.length===3)break;
 }
 return 'Citizenvoice Forum · '+selector.room.toUpperCase()+'\n\n'+(items.length?items.join('\n\n'):(ha?'Babu batutuwan da aka wallafa a wannan ɗakin.':'No published topics are available in this room.'))+(ha?'\n\nWaɗannan tattaunawar jama’a ne, ba tabbatattun labarai ko sanarwar hukumomi ba.':'\n\nThese are citizen discussions, not verified news or official agency statements.');
}
export async function getForum(origin:string,selector:Selector,fetcher:typeof fetch,ha=false):Promise<string>{
 const failure=ha?'Ba a samun Forum na Citizenvoice a yanzu. Ban iya samo tattaunawar da aka wallafa ba.':'Citizenvoice Forum is temporarily unavailable. I cannot retrieve published discussions right now.';
 try{
  const url=new URL(selector.kind==='rooms'?'/api/forum/rooms':'/api/forum/topics',origin);
  if(url.protocol!=='https:'||url.username||url.password)return failure;
  if(selector.kind==='topics'){url.searchParams.set('room',selector.room);url.searchParams.set('sort','recent');}
  const response=await fetcher(url.href,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json')||!response.body)return failure;
  const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,raw='';
  try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>512000){await reader.cancel();return failure;}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
  finally{reader.releaseLock();}
  return renderForum(JSON.parse(raw),selector,origin,ha)??failure;
 }catch{return failure;}
}
