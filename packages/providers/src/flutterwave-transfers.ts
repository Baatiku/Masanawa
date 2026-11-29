import type {FlutterwaveBillsTransport} from './flutterwave-bills/client.js';
type Json=Record<string,unknown>;
export type FlutterwaveNigerianBank={code:string;name:string};
export type FlutterwaveBankDestination={bankCode:string;accountNumber:string};
export type FlutterwaveTransferIntent=FlutterwaveBankDestination&{reference:string;amountKobo:number};
export type FlutterwaveTransferEvidence=FlutterwaveTransferIntent&{providerId:string;feeKobo:number|null;state:'pending'|'successful'|'failed'|'unknown'};
const unavailable=()=>Error('flutterwave.transfer_unavailable');
const record=(v:unknown):Json=>{if(!v||typeof v!=='object'||Array.isArray(v))throw unavailable();return v as Json;};
const name=(v:unknown)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>200||/[\u0000-\u001f\u007f]/.test(v))throw unavailable();return v.trim();};
const bankCode=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9]{2,12}$/.test(v);
const accountNumber=(v:unknown):v is string=>typeof v==='string'&&/^\d{10}$/.test(v);
const reference=(v:unknown):v is string=>typeof v==='string'&&/^cvbank_[a-f0-9]{48}$/.test(v);
const providerId=(v:unknown)=>{const s=typeof v==='number'&&Number.isSafeInteger(v)?String(v):v;if(typeof s!=='string'||!/^\d{1,24}$/.test(s))throw unavailable();return s;};
function destination(v:FlutterwaveBankDestination){if(!bankCode(v.bankCode)||!accountNumber(v.accountNumber))throw Error('flutterwave.invalid_destination');}
function amount(v:number){if(!Number.isSafeInteger(v)||v<100||v>1_000_000_000||v%100!==0)throw Error('flutterwave.invalid_transfer_amount');return v/100;}
/** Convert a provider Naira amount into integer kobo without float rounding.
 * Fees may contain sub-kobo precision; round up conservatively, never down. */
function kobo(v:unknown,fee=false){
 const s=typeof v==='number'&&Number.isFinite(v)?String(v):v;
 if(typeof s!=='string'||!/^\d{1,10}(?:\.\d{1,6})?$/.test(s))throw unavailable();
 const [whole,part='']=s.split('.');const fraction=(part+'00').slice(0,2);
 const remainder=part.slice(2);if(!fee&&/[1-9]/.test(remainder))throw unavailable();
 const result=BigInt(whole!)*100n+BigInt(fraction)+(/[1-9]/.test(remainder)?1n:0n);
 if(result>BigInt(Number.MAX_SAFE_INTEGER))throw unavailable();return Number(result);
}
export class FlutterwaveNigerianTransfers{
 readonly #headers:Readonly<Record<string,string>>;
 readonly #transport:FlutterwaveBillsTransport;
 #banks:{expires:number;rows:readonly FlutterwaveNigerianBank[]}|null=null;
 constructor(input:{secretKey:string;transport:FlutterwaveBillsTransport}){
  if(!input.secretKey.trim())throw Error('flutterwave.transfer_credentials_required');
  this.#headers=Object.freeze({authorization:'Bearer '+input.secretKey.trim(),accept:'application/json','content-type':'application/json'});
  this.#transport=input.transport;
 }
 async #request(input:Omit<Parameters<FlutterwaveBillsTransport['request']>[0],'headers'>){
  const response=await this.#transport.request({...input,headers:this.#headers});
  if(response.status!==200)throw unavailable();
  const data=record(response.body);if(data.status!=='success')throw unavailable();return data.data;
 }
 async listBanks():Promise<readonly FlutterwaveNigerianBank[]>{
  if(this.#banks&&Date.now()<this.#banks.expires)return this.#banks.rows;
  const raw=await this.#request({method:'GET',path:'/v3/banks/NG'});
  if(!Array.isArray(raw)||!raw.length||raw.length>5000)throw unavailable();
  const rows=new Map<string,FlutterwaveNigerianBank>();
  for(const item of raw){const b=record(item);if(!bankCode(b.code))continue;const entry={code:b.code,name:name(b.name)};
   const old=rows.get(entry.code);if(old&&old.name!==entry.name)throw unavailable();rows.set(entry.code,Object.freeze(entry));}
  if(!rows.size)throw unavailable();
  const result=Object.freeze([...rows.values()].sort((a,b)=>a.name.localeCompare(b.name,'en-NG')||a.code.localeCompare(b.code)));
  this.#banks={expires:Date.now()+300_000,rows:result};return result;
 }
 async resolve(input:FlutterwaveBankDestination){
  destination(input);
  const bank=(await this.listBanks()).find(b=>b.code===input.bankCode);if(!bank)throw Error('flutterwave.bank_unavailable');
  const data=record(await this.#request({method:'POST',path:'/v3/accounts/resolve',body:{account_bank:bank.code,account_number:input.accountNumber}}));
  if(data.account_number!==input.accountNumber)throw unavailable();
  return {bankCode:bank.code,bankName:bank.name,accountNumber:input.accountNumber,accountName:name(data.account_name)};
 }
 async quoteFee(amountKobo:number){
  const whole=amount(amountKobo);
  const raw=await this.#request({method:'GET',path:'/v3/transfers/fee',query:{amount:String(whole),currency:'NGN',type:'account'}});
  if(!Array.isArray(raw))throw unavailable();
  const matches=raw.map(record).filter(v=>v.currency==='NGN');if(matches.length!==1)throw unavailable();
  return kobo(matches[0]!.fee,true);
 }
 /** Caller MUST durably reserve funds and claim this reference before calling.
  * This method is never retried automatically, including on timeout/HTTP error. */
 async initiate(input:FlutterwaveTransferIntent){
  destination(input);if(!reference(input.reference))throw Error('flutterwave.invalid_transfer_reference');
  const data=record(await this.#request({method:'POST',path:'/v3/transfers',body:{
   account_bank:input.bankCode,account_number:input.accountNumber,amount:amount(input.amountKobo),
   currency:'NGN',debit_currency:'NGN',reference:input.reference,narration:'Citizenvoice transfer'
  }}));
  if(data.reference!==input.reference)throw unavailable();
  return {reference:input.reference,providerId:providerId(data.id)};
 }
 /** Independent original-reference lookup. Absence is NOT failure proof. */
 async lookup(input:FlutterwaveTransferIntent):Promise<FlutterwaveTransferEvidence|null>{
  destination(input);amount(input.amountKobo);if(!reference(input.reference))throw Error('flutterwave.invalid_transfer_reference');
  const raw=await this.#request({method:'GET',path:'/v3/transfers',query:{reference:input.reference,page:'1',page_size:'10'}});
  if(!Array.isArray(raw)||raw.length>10)throw unavailable();
  const matching=raw.map(record).filter(v=>v.reference===input.reference);
  if(!matching.length)return null;if(matching.length!==1)throw unavailable();
  const v=matching[0]!;
  if(v.account_number!==input.accountNumber||v.bank_code!==input.bankCode||v.currency!=='NGN'||v.debit_currency!=='NGN'||kobo(v.amount)!==input.amountKobo)throw unavailable();
  const status=String(v.status??'').toUpperCase();
  const state=status==='SUCCESSFUL'?'successful':status==='FAILED'?'failed':['NEW','PENDING','PROCESSING'].includes(status)?'pending':'unknown';
  return {...input,providerId:providerId(v.id),feeKobo:v.fee==null?null:kobo(v.fee,true),state};
 }
}
