import {isCitizenvoicePilot} from './citizenvoice_whatsapp.js';
type Context=Parameters<typeof isCitizenvoicePilot>[0];
type Env=Parameters<typeof isCitizenvoicePilot>[1];
export type WalletAction='send'|'request'|'activity';
export function walletAction(text:string):WalletAction|null{
 const s=text.trim().toLowerCase();
 if(/\b(?:request|ask for)\s+(?:money|funds|payment)\b|\b(?:request money|money request)\b/.test(s))return 'request';
 if(/^(?:wallet activity|wallet history|transaction history|check my transfer|transfer status)[.!?]*$/.test(s))return 'activity';
 if(/\b(?:send|transfer)\s+(?:(?:me|him|her|them)\s+)?(?:money\b|funds\b|cash\b|₦|NGN\b|(?:[0-9][0-9,.]*\s*)(?:naira\b|to\b|NGN\b))/i.test(s)||
 /\b(?:send|transfer)\b[^.!?\n]{0,50}(?:₦\s*[0-9]|[0-9][0-9,.]*\s*(?:naira|NGN)\b)/i.test(s)||/\b(?:aika|tura)\b[^.!?\n]{0,35}\bku[ɗd]i\b/i.test(s))return 'send';
 return null;
}
export function canHandoffWallet(ctx:Context,env:Env):boolean{
 return isCitizenvoicePilot(ctx,env)&&ctx.roleLevel>=4&&ctx.permissions.includes('advanced_actions')&&
  (env.MASANAWA_CITIZENVOICE_WHATSAPP_WALLET_CHANNELS??'').split(',').map(x=>x.trim()).includes(ctx.channelId);
}
export function walletHandoff(origin:string,action:WalletAction,ha:boolean):string{
 const url=new URL('/',origin);if(url.protocol!=='https:'||url.username||url.password)throw Error('invalid_wallet_origin');
 url.searchParams.set('tab','wallet');url.searchParams.set('walletAction',action);
 const lead=action==='send'?(ha?'Za ka iya aika kuɗi zuwa wani asusun Citizenvoice.':'You can send money to another Citizenvoice user.'):
 action==='request'?(ha?'Za ka iya neman kuɗi daga wani mai amfani da Citizenvoice.':'You can request money from another Citizenvoice user.'):
 (ha?'Za ka iya duba tarihin mu’amalar kuɗinka.':'You can check your wallet activity and original transaction receipts.');
 return lead+' '+(ha?'Shiga asusunka a nan: ':'Open your signed-in wallet here: ')+url.href+
 (ha?'\nKa duba bayanan ciniki kafin ka tabbatar. Ban aika ko cire kuɗi ba. Kada ka tura PIN ko OTP a WhatsApp.':'\nReview the exact transaction in the app before confirming. No money has been sent or debited by this message. Never share your PIN or OTP in WhatsApp.');
}
