/**
 * Channel-independent OurMandate service catalogue. No wallet write or public
 * posting capability is exposed to the language model. A pilot is deliberately
 * opt-in per dedicated service channel; provider eligibility is an external gate.
 */
type Context={channelId:string;numberPurpose:string;roleLevel:number;permissions:readonly string[]};
type Env=Readonly<Record<string,string|undefined>>;
type Skill={id:string;label:string;level:number;permissions:readonly string[];mode:'chat'|'authenticated_web';scopes?:readonly ('CIVIC'|'FORUM'|'WALLET'|'DIGEST'|'BILLS'|'PARTICIPATION'|'FORUM_REPLY')[]};
export const citizenvoiceSkills:readonly Skill[]=[
 {id:'help',label:'Service directory and guidance',level:1,permissions:['faq'],mode:'chat'},
 {id:'link',label:'Secure account linking',level:3,permissions:['account_link'],mode:'authenticated_web'},
 {id:'balance',label:'Wallet balance after recent authorization',level:3,permissions:['wallet_balance'],mode:'chat'},
 {id:'data',label:'Live data plans, reviewed purchases and receipts',level:4,permissions:['data_catalog','data_purchase'],mode:'authenticated_web'},
 {id:'receipts',label:'Transaction status and receipts',level:4,permissions:['transaction_status','receipts'],mode:'authenticated_web'},
 {id:'support',label:'Customer support',level:2,permissions:['customer_support'],mode:'chat'},
 {id:'news',label:'Recent publisher headlines',level:1,permissions:['faq'],mode:'chat'},
 {id:'civic',label:'Civic rights and agency service guides (guide rights)',level:1,permissions:['faq'],mode:'chat',scopes:['CIVIC']},
 {id:'forum',label:'Read published civic Forum topics (forum rooms)',level:1,permissions:['faq'],mode:'chat',scopes:['FORUM']},
 {id:'forum_compose',label:'Create a civic Forum topic in the signed-in app (create topic in CAC)',level:1,permissions:['faq'],mode:'authenticated_web',scopes:['FORUM','PARTICIPATION']},
 {id:'forum_reply',label:'Submit one user-written civic room reply after signed-in permission (reply in CAC: your message)',level:5,permissions:['faq','advanced_actions'],mode:'chat',scopes:['FORUM','PARTICIPATION','FORUM_REPLY']},
 {id:'bills',label:'Airtime and utility checkout',level:5,permissions:['advanced_actions'],mode:'authenticated_web',scopes:['WALLET','BILLS']},
 {id:'wallet',label:'Send money, request money and wallet activity',level:5,permissions:['advanced_actions'],mode:'authenticated_web',scopes:['WALLET']},
 {id:'news_digest',label:'Daily news opt-in (subscribe news Kano)',level:1,permissions:['faq'],mode:'chat',scopes:['DIGEST']},
 {id:'forum_digest',label:'Daily Forum opt-in (subscribe forum CAC)',level:1,permissions:['faq'],mode:'chat',scopes:['DIGEST','FORUM']},
];
export function isCitizenvoicePilot(ctx:Context,env:Env):boolean{
 return ctx.numberPurpose==='service'&&/^[0-9a-f-]{36}$/i.test(ctx.channelId)&&
  (env.MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS??'').split(',').map(x=>x.trim()).includes(ctx.channelId);
}
export function availableCitizenvoiceSkills(ctx:Context,env:Env){
 return isCitizenvoicePilot(ctx,env)?citizenvoiceSkills.filter(s=>ctx.roleLevel>=s.level&&s.permissions.every(p=>ctx.permissions.includes(p))&&(s.scopes??[]).every(scope=>(env['MASANAWA_CITIZENVOICE_WHATSAPP_'+scope+'_CHANNELS']??'').split(',').map(x=>x.trim()).includes(ctx.channelId))):[];
}
export function citizenvoiceCapabilityInstructions(ctx:Context,env:Env):string{
 const skills=availableCitizenvoiceSkills(ctx,env);
 if(!skills.length)return '';
 return 'OurMandate is a Nigerian citizen-information and digital-services platform. Available capabilities on this number: '+skills.map(s=>s.label+' ('+s.mode+')').join('; ')+'. '+
  'Only claim capabilities listed here. A listed Forum reply capability is only a user-written, explicit text command with a single-use signed-in authorization; it enters moderation, not immediate publication. Never draft or submit on the sender’s behalf without that explicit command. No direct wallet debits, external bank transfers, automatic Forum publication, political assessments or official impersonation are available through this pilot. Airtime and utility checkout, if listed, require the qualified signed-in wallet and explicit review. If wallet navigation is listed, use only the authenticated wallet; never claim a chat message authorized a transfer. If daily opt-in is listed, require the explicit subscribe command; never promise delivery or consent inferred from conversation. '+
  'Explain the difference between chat guidance and a secure signed-in operation. Do not invent source material, current prices, fees, balances or completed actions. '+
  'Follow the current request, use prior context only as context, ask one necessary question at a time, and avoid repetitive greetings or sign-offs. Match the sender’s language; use natural English or standard Hausa and preserve code-switching.';
}
export function wantsData(text:string):boolean{
 const s=text.trim();
 if(/\b(?:personal|private|customer|user|health|medical|research|financial|mobile app|public|sensitive)\s+data\b|\bdata\s+(?:privacy|protection|breach|security|analysis|collection|processing|storage|sharing)\b/i.test(s))return false;
 return /\b(?:buy|purchase|recharge|get|need|want|subscribe|top up)\b[^.!?\n]{0,70}\bdata\b/i.test(s)||
  /\bdata (?:bundles|plans|packages|purchase)\b/i.test(s)||
  /(?:sayen data|siyan data|tsarin data|saya min data|sayi data|saya data)/i.test(s);
}
export function wantsAccountRegistration(text:string):boolean{
 const s=text.trim();
 if(/\b(?:bank|banking|banki|cac|business|company|corporate|school|email|facebook|google|whatsapp|third.party|kasuwanci|kamfani|makaranta)\b/i.test(s)&&!/\b(?:ourmandate|citizenvoice|chatmeup|masanawa)\b/i.test(s))return false;
 return /^(?:register|registration|sign up|create account|rajista|bu[ɗd]e (?:min )?asusu|yi (?:min )?rajista)[.!?]*$/iu.test(s)||
  /(?:bu[ɗd]e|yi|[ƙk]ir[ƙk]iri)\s+(?:min\s+)?(?:sabon\s+)?(?:asusu|rajista)\b[^.!?\n]{0,45}\b(?:ourmandate|citizenvoice)\b/iu.test(s)||
  /\b(?:register|sign up|create (?:an?|my) account)\b[^.!?\n]{0,45}\b(?:ourmandate|citizenvoice|chatmeup|masanawa)\b/i.test(s)||
  /^(?:please\s+)?(?:create|open|register|set up)\s+(?:an? |my |a new )?account[.!?]*$/i.test(s);
}
export function wantsAccountLink(text:string):boolean{
 const s=text.trim();
 if(/\b(?:bank|banking|banki|cac|business|company|corporate|email|facebook|google|kasuwanci|kamfani)\b/i.test(s)&&!/\b(?:ourmandate|citizenvoice|chatmeup|masanawa)\b/i.test(s))return false;
 return /^(?:ha[ɗd]a (?:min )?asusuna|ha[ɗd]a asusun (?:ourmandate|citizenvoice)|ha[ɗd]a (?:min )?asusu|link(?:\s+account)?)[.!?]*$/i.test(s)||
  /\b(?:link|connect)\s+(?:my |this )?(?:ourmandate |citizenvoice |chatmeup |masanawa |whatsapp )?account\b/i.test(s);
}
export function citizenvoiceIntent(text:string):'menu'|'news'|'unsupported'|'none'{
 const s=text.trim();
 if(/\b(?:vote|rating|rate (?:the|my|a) governor|citizenpulse|political campaign|candidate comparison|forum|public official)\b/i.test(s))return 'unsupported';
 if(/^(?:menu|services|help|what can you do|what services (?:do you offer|are available)|me za ka iya yi|me za ki iya yi|ayyuka|taimako)[.!?]*$/i.test(s))return 'menu';
 if(/\b(?:send|transfer)\s+(?:(?:me|him|her|them)\s+)?(?:money\b|funds\b|cash\b|₦|NGN\b|(?:[0-9][0-9,.]*\s*)(?:naira\b|to\b|NGN\b))/i.test(s)||/\b(?:send|transfer)\b[^.!?\n]{0,50}(?:₦\s*[0-9]|[0-9][0-9,.]*\s*(?:naira|NGN)\b)/i.test(s)||/\b(?:buy|purchase|recharge)\b[^.!?]{0,50}\bairtime\b/i.test(s)||/\bpay\b[^.!?]{0,50}\b(?:bill|electricity|utility)\b/i.test(s)||/\b(?:aika|tura)\b[^.!?\n]{0,35}\bku[ɗd]i\b/i.test(s))return 'unsupported';
 if(/\b(?:news|headlines|news briefing|labarai|labaran)\b/i.test(s)&&!/[ \t]*(?:\r|\n)/.test(s))return 'news';
 return 'none';
}
const states=['abia','adamawa','akwa-ibom','anambra','bauchi','bayelsa','benue','borno','cross-river','delta','ebonyi','edo','ekiti','enugu','gombe','imo','jigawa','kaduna','kano','katsina','kebbi','kogi','kwara','lagos','nasarawa','niger','ogun','ondo','osun','oyo','plateau','rivers','sokoto','taraba','yobe','zamfara','fct'];
export function requestedNewsState(text:string):string|undefined{
 const s=text.toLowerCase().replace(/-/g,' ');
 if(/\babuja\b/.test(s))return 'fct';
 return states.find(state=>new RegExp('\\b'+state.replace(/-/g,' ')+'\\b').test(s));
}
/** Only resume a recent, explicitly delivered news turn; no new storage or
 * cross-thread inference. A bare state alone never launches an unrelated task. */
export function isNewsStateFollowup(text:string):boolean{
 const normalized=text.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/-/g,' ').replace(/\s+/g,' ');
 const state=requestedNewsState(normalized);
 if(!state)return false;
 const name=state.replace(/-/g,' ');
 return [name,'what about '+name,'how about '+name,'and '+name,'only '+name,name+' only','fa '+name,name+' fa',...(state==='fct'?['abuja','what about abuja','how about abuja','and abuja','abuja only','only abuja','abuja fa']:[])].includes(normalized);
}
export function hasDeliveredNewsContext(previous:unknown):boolean{
 return typeof previous==='string'&&/^(?:OurMandate|Citizenvoice) News · (?:Nigeria|[A-Z-]+)\n\n/.test(previous);
}
export function citizenvoiceReplyLanguage(configured:string,text:string):'en'|'ha'{
 if(configured==='ha'||configured==='en')return configured;
 return /(?:^|\s)(?:labarai|labaran|taimako|ayyuka|ayyukana|sannu|ku[ɗd]i|ku[ɗd]in|me za|fa|ha[ƙk][ƙk]o[ƙk]i|rajista|bu[ɗd]e|aika|tura|sayi|saya|sayen|siyan|biya|duba|ha[ɗd]a|dakatar|kar[ɓb]a|kar[ɓb]i|ci gaba|rasit|ha[ƙk][ƙk]in|gyara|samun|yin rajistar|bayanan forum|[ɗd]akunan forum)(?:\s|[.!?]|$)/iu.test(text.trim())?'ha':'en';
}
function object(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function line(v:unknown,max:number):string{
 return typeof v==='string'?v.replace(/[\r\n\t\u0000-\u001f]+/g,' ').replace(/https?:\/\/\S+/gi,'').trim().slice(0,max):'';
}
export function renderCitizenvoiceNews(payload:unknown,state:string|undefined,now=Date.now(),ha=false):string|null{
 const data=object(payload);
 if(!Array.isArray(data.items))return null;
 const seen=new Set<string>(),headlines:string[]=[];
 for(const item of data.items.slice(0,50)){
  const r=object(item),title=line(r.title,240),publisher=line(r.publisher,80),date=typeof r.publishedAt==='string'?Date.parse(r.publishedAt):NaN;
  if(r.sourceType==='social'||!title||!publisher||!Number.isFinite(date)||date<now-7*86400000||date>now+300000)continue;
  if(state&&r.nationwide!==true&&(!Array.isArray(r.states)||!r.states.includes(state)))continue;
  if(typeof r.url!=='string'||r.url.length>1500)continue;
  let url:URL;try{url=new URL(r.url);}catch{continue;}
  if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||seen.has(url.href))continue;
  seen.add(url.href);
  headlines.push(title+'\n'+publisher+' · '+new Date(date).toISOString().slice(0,10)+'\n'+url.href);
  if(headlines.length===3)break;
 }
 if(!headlines.length)return data.partial===true?(ha?'Ba a samun wasu madogaran labarai a yanzu. Ban samu sabbin labaran da suka dace ba.':'The news feed is partly unavailable. No recent matching publisher headlines could be verified.'):(ha?'Babu sabbin labaran da suka dace a rumbun labarai na yanzu.':'No recent matching publisher headlines are available in the current feed.');
 return 'OurMandate News'+(state?' · '+state.toUpperCase():' · Nigeria')+'\n\n'+headlines.join('\n\n')+(data.partial===true?(ha?'\n\nBa a samun wasu madogaran labarai a yanzu.':'\n\nSome publishers are temporarily unavailable.'):'');
}
export async function getCitizenvoiceNews(origin:string,state:string|undefined,fetcher:typeof fetch,ha=false):Promise<string>{
 const failure=ha?'Ba a samun labaran OurMandate a yanzu. Ban iya tantance sabbin labarai ba.':'The OurMandate news feed is temporarily unavailable. I cannot verify the latest headlines right now.';
 try{
  const url=new URL('/api/news',origin);
  if(url.protocol!=='https:'||url.username||url.password)return failure;
  if(state&&states.includes(state))url.searchParams.set('state',state);
  const response=await fetcher(url.href,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json')||!response.body)return failure;
  const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,raw='';
  try{for(;;){const result=await reader.read();if(result.done)break;bytes+=result.value.byteLength;if(bytes>512000){await reader.cancel();return failure;}raw+=decoder.decode(result.value,{stream:true});}raw+=decoder.decode();}
  finally{reader.releaseLock();}
  return renderCitizenvoiceNews(JSON.parse(raw),state,Date.now(),ha)??failure;
 }catch{return failure;}
}
