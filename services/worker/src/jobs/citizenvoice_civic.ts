import {availableCitizenvoiceSkills,isCitizenvoicePilot,requestedNewsState} from './citizenvoice_whatsapp.js';
type Context=Parameters<typeof isCitizenvoicePilot>[0];
type Env=Parameters<typeof isCitizenvoicePilot>[1];
type Selector={room?:string;article?:string;state?:string};
export function canReadCivicGuidance(ctx:Context,env:Env):boolean{
 return availableCitizenvoiceSkills(ctx,env).some(skill=>skill.id==='civic');
}
/** Only fixed topic selectors leave the worker. Never forward a customer's message or identity. */
export function civicGuidanceSelector(message:string):Selector|null{
 const s=message.trim().toLowerCase();
 const exact=s.match(/^guide ([a-z0-9-]{1,80})[.!?]?$/);
 if(exact){const id=exact[1]!;if(id==='rights')return {room:'rights'};
  return new Set('life dignity liberty hearing privacy belief expression assembly movement equality property enforce arrest police-complaint tenancy employment bank consumer electricity education health telecom data enterprise cac nin products roads nhrc cbn cac-business-registration cac-company-incorporation cac-helpdesk fccpc-complaint-process fccpc-complaint-fee fccpc-remedies cbn-bank-escalation cbn-customer-rights nhrc-submit nerc-escalation ndpc-data-access nimc-enrolment-overview nimc-self-service-modification nafdac-product-complaint nafdac-adverse-reaction frsc-licence-first frsc-licence-renewal frsc-capture-centre'.split(' ')).has(id)?{article:id}:null;}
 const state=requestedNewsState(s),local=state?{state}:{};
 if(/(?:^|\s)(?:ha[ƙk][ƙk]in masu haya|ha[ƙk][ƙk]in mai haya|ha[ƙk][ƙk]o[ƙk]in masu haya)(?:\s|[.!?]|$)/i.test(s))return {article:'tenancy',...local};
 if(/(?:^|\s)(?:ha[ƙk][ƙk]o[ƙk]ina|sanin ha[ƙk][ƙk]o[ƙk]i|ha[ƙk][ƙk]o[ƙk]in [ɗd]an [ƙk]asa)(?:\s|[.!?]|$)/i.test(s))return {room:'rights',...local};
 if(/(?:^|\s)(?:gyara|canza)\s+(?:lambar )?nin\b/i.test(s))return {article:'nimc-self-service-modification',...local};
 if(/(?:^|\s)(?:yin rajistar|yi rajistar|samun)\s+(?:lambar )?nin\b/i.test(s))return {article:'nimc-enrolment-overview',...local};
 if(/(?:^|\s)(?:rajistar kasuwanci|yi rajistar kasuwanci)(?:\s|[.!?]|$)/i.test(s))return {article:'cac-business-registration',...local};
 if(/\b(?:register|registration)\b.*\bbusiness name\b|\bbusiness name\b.*\b(?:register|registration)\b/.test(s))return {article:'cac-business-registration',...local};
 if(/\b(?:incorporate|incorporation)\b.*\bcompany\b|\bregister (?:a |my )?company\b/.test(s))return {article:'cac-company-incorporation',...local};
 if(/\b(?:renew|replace|renewal)\b.*\b(?:driver.?s? licen[cs]e|driving licen[cs]e)\b/.test(s))return {article:'frsc-licence-renewal',...local};
 if(/\b(?:apply|get|first)\b.*\b(?:driver.?s? licen[cs]e|driving licen[cs]e)\b/.test(s))return {article:'frsc-licence-first',...local};
 if(/\b(?:correct|change|modify|update)\b.*\bnin\b/.test(s))return {article:'nimc-self-service-modification',...local};
 if(/\b(?:enrol|enroll|register|obtain|get)\b.*\bnin\b/.test(s))return {article:'nimc-enrolment-overview',...local};
 if(/\b(?:tenant|tenancy|evict|eviction|landlord)\b/.test(s))return {article:'tenancy',...local};
 if(/\b(?:arrested|arrest|detention)\b.*\b(?:rights?|police|lawyer)\b|\b(?:rights?|police)\b.*\b(?:arrested|arrest|detention)\b/.test(s))return {article:'arrest',...local};
 if(/\b(?:personal data|data privacy|data protection)\b.*\b(?:rights?|complaint|access|guidance)\b|\b(?:rights?|complaint|guidance)\b.*\b(?:personal data|data privacy|data protection)\b/.test(s))return {room:'ndpc',...local};
 if(/\b(?:know your rights|my constitutional rights|constitutional rights|human rights guidance)\b/.test(s))return {room:'rights',...local};
 const room=s.match(/^(?:guide|guidance|services|information|help with)\s+(cac|nimc|ndpc|fccpc|cbn|frsc|nafdac|nhrc|electricity|banking|employment|education|health|police|digital|business|tenants|rights)(?:[.!?])?$/);
 if(room)return {room:room[1]!};
 return null;
}
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const line=(v:unknown,max:number)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max):'';
export function renderCivicGuidance(payload:unknown,selector:Selector,ha=false):string|null{
 const d=object(payload);
 if((selector.article&&d.article!==selector.article)||(selector.room&&d.room!==selector.room)||!Array.isArray(d.articles))return null;
 const out:string[]=['Citizenvoice civic guidance'];
 if(selector.article){
  const a=object(d.articles[0]);
  if(d.articles.length!==1||a.id!==selector.article||!Array.isArray(a.steps))return null;
  const title=line(a.title,180),meaning=line(a.meaning,900),reference=line(a.reference,700);
  if(!title||!meaning||!reference)return null;
  const steps=a.steps.slice(0,8).flatMap((s,i)=>{const value=line(s,450);return value?[String(i+1)+'. '+value]:[];});
  out.push(title,meaning,steps.join('\n'),(ha?'Madogara: ':'Reference: ')+reference);
  const limit=line(a.limit,500);if(limit)out.push((ha?'Muhimmin bayani: ':'Important: ')+limit);
 }else{
  const list=d.articles.slice(0,20).flatMap(x=>{const a=object(x),id=line(a.id,80),title=line(a.title,180);return /^[a-z0-9-]{1,80}$/.test(id)&&title?[title+' — guide '+id]:[];});
  if(!list.length)return null;
  out.push(list.join('\n'),ha?'Rubuta lambar jagorar da ke sama domin samun cikakken bayani.':'Reply with a guide code above for the full procedure.');
 }
 if(selector.state){
  const jurisdiction=line(d.jurisdiction,60);
  if(!jurisdiction||jurisdiction.toLowerCase().replace(/ /g,'-')!==selector.state||!Array.isArray(d.local))return null;
  const a=object(d.local[0]),title=line(a.title,180),summary=line(a.summary,600),url=line(a.url,500);
  if(title&&summary&&/^https:\/\/[^\s]+$/.test(url))out.push(jurisdiction+(ha?' — Jagora: ':' guidance: ')+title+'\n'+summary+'\n'+url+(ha?'\nAn duba: ':'\nReviewed: ')+line(a.checkedAt,40));
  else out.push(ha?'Babu cikakken bayani na wannan jiha kan batun. Bayanin ƙasa baki ɗaya ba ya tabbatar da dokar da ta shafi wannan jiha.':'Detailed local guidance is not available for this topic. National guidance does not establish the applicable state law.');
 }
 return out.filter(Boolean).join('\n\n').slice(0,3900);
}
export async function getCivicGuidance(origin:string,selector:Selector,fetcher:typeof fetch,ha=false):Promise<string>{
 const failure=ha?'Ba a samun jagororin Citizenvoice a yanzu. Ban iya tabbatar da matakan da suka dace ba.':'Citizenvoice civic guidance is temporarily unavailable. I cannot verify the relevant procedure right now.';
 try{
  const url=new URL('/api/civic-guidance',origin);
  if(url.protocol!=='https:'||url.username||url.password)return failure;
  for(const [k,v] of Object.entries(selector))if(v)url.searchParams.set(k,v);
  const r=await fetcher(url.href,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(r.status===404)return ha?'Babu wannan jagora a rumbun bayanan Citizenvoice.':'That guide is not available in the Citizenvoice civic library.';
  if(!r.ok||!r.headers.get('content-type')?.includes('application/json')||!r.body)return failure;
  const reader=r.body.getReader(),decoder=new TextDecoder();let bytes=0,raw='';
  try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>64000){await reader.cancel();return failure;}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
  finally{reader.releaseLock();}
  return renderCivicGuidance(JSON.parse(raw),selector,ha)??failure;
 }catch{return failure;}
}
