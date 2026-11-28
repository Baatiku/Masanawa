import {isCitizenvoicePilot} from './citizenvoice_whatsapp.js';
type Context=Parameters<typeof isCitizenvoicePilot>[0];
type Env=Parameters<typeof isCitizenvoicePilot>[1];
export function publicNarrationScript(ctx:Context,env:Env,text:string,ha:boolean):string|null{
 if(!isCitizenvoicePilot(ctx,env)||ctx.roleLevel<1||!ctx.permissions.includes('faq')||
  !(env.MASANAWA_CITIZENVOICE_WHATSAPP_NARRATION_CHANNELS??'').split(',').map(x=>x.trim()).includes(ctx.channelId))return null;
 // Never send credentials, receipts, balances, account links or financial
 // instructions through generative voice. Retain all source URLs in text.
 if(!/^(?:Citizenvoice News · (?:Nigeria|[A-Z-]+)|Citizenvoice Forum · (?:Service rooms|[A-Z]+)|Citizenvoice civic guidance)\n\n/.test(text))return null;
 if(/\b(?:PIN|OTP|password|recharge token|one-time code)\b/i.test(text))return null;
 const spoken=text.split('\n').filter(line=>!/^https?:\/\//i.test(line.trim())).join('\n').replace(/https?:\/\/\S+/gi,'').trim();
 if(!spoken||spoken.length>1500)return null;
 return (ha?'Ga bayanan da aka samo. An bar rubutun asali kamar yadda yake. Za ka samu hanyoyin zuwa madogaran bayanan a cikin saƙon rubutu. ':'Here is the original-language source information. The source links are in the text message. ')+spoken;
}
export function matchesPublicNarration(expected:string,actual:string):boolean{
 const normalized=(s:string)=>s.normalize('NFC').replace(/\s+/g,' ').trim().toLocaleLowerCase('en-NG');
 return normalized(expected)===normalized(actual);
}
