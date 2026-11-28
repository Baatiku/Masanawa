import {availableCitizenvoiceSkills,isCitizenvoicePilot} from './citizenvoice_whatsapp.js';
type Context=Parameters<typeof isCitizenvoicePilot>[0];
type Env=Parameters<typeof isCitizenvoicePilot>[1];
export type WalletAction='send'|'request'|'activity'|'airtime'|'utility';
export function walletAction(text:string):WalletAction|null{
 const s=text.trim().toLowerCase();
 if(/^(?:resume (?:my )?(?:transfer|money transfer)|continue (?:my )?(?:transfer|money transfer)|ci gaba da aika ku[ɗd]i)[.!?]*$/.test(s))return 'send';
 if(/^(?:resume (?:my )?(?:bill|utility payment)|continue (?:my )?bill payment|ci gaba da biyan ku[ɗd]in wuta)[.!?]*$/.test(s))return 'utility';
 if(/^(?:resume (?:my )?airtime purchase|ci gaba da sayen katin waya)[.!?]*$/.test(s))return 'airtime';
 if(/\b(?:buy|purchase|recharge|top up)\b[^.!?\n]{0,50}\bairtime\b|\b(?:sayi|saya)\b[^.!?\n]{0,30}\bkatin waya\b/i.test(s))return 'airtime';
 if(/\bpay\b[^.!?\n]{0,60}\b(?:bill|electricity|utility)\b|\bbiya\b[^.!?\n]{0,35}\b(?:kuɗin|kudin) wuta\b/i.test(s))return 'utility';
 if(/^(?:resume (?:my )?money request|continue (?:my )?money request|ci gaba da neman ku[ɗd]i|nemi ku[ɗd]i|neman ku[ɗd]i)[.!?]*$/.test(s)||/\b(?:request|ask for)\s+(?:money|funds|payment)\b|\b(?:request money|money request)\b/.test(s))return 'request';
 if(/^(?:wallet activity|wallet history|transaction history|resume transaction history|check my transfer|transfer status|duba tarihin ciniki|ci gaba da duba tarihin ciniki|duba rasit)[.!?]*$/.test(s))return 'activity';
 if(/\b(?:send|transfer)\s+(?:(?:me|him|her|them)\s+)?(?:money\b|funds\b|cash\b|₦|NGN\b|(?:[0-9][0-9,.]*\s*)(?:naira\b|to\b|NGN\b))/i.test(s)||
 /\b(?:send|transfer)\b[^.!?\n]{0,50}(?:₦\s*[0-9]|[0-9][0-9,.]*\s*(?:naira|NGN)\b)/i.test(s)||/\b(?:aika|tura)\b[^.!?\n]{0,35}\bku[ɗd]i\b/i.test(s))return 'send';
 return null;
}
export function walletTaskLabel(action:WalletAction,ha:boolean):string{
 const labels:Record<WalletAction,readonly [string,string]>={
  send:['Transfer checkout — resume transfer','Aika kuɗi — ci gaba da aika kuɗi'],
  request:['Money request — resume money request','Neman kuɗi — ci gaba da neman kuɗi'],
  activity:['Transaction history — resume transaction history','Tarihin ciniki — ci gaba da duba tarihin ciniki'],
  airtime:['Airtime checkout — resume airtime purchase','Sayen katin waya — ci gaba da sayen katin waya'],
  utility:['Utility checkout — resume utility payment','Biyan kuɗin wuta — ci gaba da biyan kuɗin wuta'],
 };
 return labels[action][ha?1:0];
}
export function canHandoffWallet(ctx:Context,env:Env,action:WalletAction='send'):boolean{
 return availableCitizenvoiceSkills(ctx,env).some(skill=>skill.id===(action==='airtime'||action==='utility'?'bills':'wallet'));
}
export function walletHandoff(origin:string,action:WalletAction,ha:boolean):string{
 const url=new URL('/',origin);if(url.protocol!=='https:'||url.username||url.password)throw Error('invalid_wallet_origin');
 url.searchParams.set('tab','wallet');url.searchParams.set('walletAction',action);
 const lead=action==='send'?(ha?'Za ka iya aika kuɗi zuwa wani asusun Citizenvoice.':'You can send money to another Citizenvoice user.'):
 action==='request'?(ha?'Za ka iya neman kuɗi daga wani mai amfani da Citizenvoice.':'You can request money from another Citizenvoice user.'):
 action==='airtime'?(ha?'Za ka iya sayen katin waya a asusunka.':'Open the qualified airtime checkout to choose your provider, recipient and amount.'):
 action==='utility'?(ha?'Za ka iya biyan kuɗin wuta a asusunka.':'Open the qualified utility checkout to verify your customer number and amount.'):
 (ha?'Za ka iya duba tarihin mu’amalar kuɗinka.':'You can check your wallet activity and original transaction receipts.');
 return lead+' '+(ha?'Shiga asusunka a nan: ':'Open your signed-in wallet here: ')+url.href+
 (ha?'\nKa duba bayanan ciniki kafin ka tabbatar. Ban aika ko cire kuɗi ba. Kada ka tura PIN ko OTP a WhatsApp.':'\nReview the exact transaction in the app before confirming. No money has been sent or debited by this message. Never share your PIN or OTP in WhatsApp.');
}
