import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import type {createNgnBankTransferJournal,NgnBankActor,NgnBankIntent,NgnBankReceipt,NgnSpendBalance} from '@masanawa/postgres';
import type {FlutterwaveNigerianTransfers,FlutterwaveBankDestination} from '@masanawa/providers';
type Provider=Pick<FlutterwaveNigerianTransfers,'listBanks'|'resolve'|'quoteFee'|'initiate'|'lookup'>;
type Journal=ReturnType<typeof createNgnBankTransferJournal>;
export type BankTransferServicePorts={provider:Provider;journal:Journal;balance:(a:NgnBankActor)=>Promise<NgnSpendBalance>;reviewSecret:string;maxAmountKobo:number;admissionEnabled?:boolean;now?:()=>number;nonce?:()=>string};
export class NgnBankTransferError extends Error{constructor(readonly status:number,readonly code:string){super(code);}}
const invalid=()=>new NgnBankTransferError(422,'invalid_bank_transfer');
const unavailable=()=>new NgnBankTransferError(503,'bank_transfer_unavailable');
const operationId=(v:unknown):v is string=>typeof v==='string'&&/^cvbank_[a-f0-9]{48}$/.test(v);
const bankCode=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9]{2,12}$/.test(v);
const accountNumber=(v:unknown):v is string=>typeof v==='string'&&/^\d{10}$/.test(v);
const label=(v:unknown):v is string=>typeof v==='string'&&v.length>=1&&v.length<=200;
const amount=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=100&&v<=1_000_000_000&&v%100===0;
const fee=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=1_000_000_000;
type Review=NgnBankIntent&NgnBankActor&{expiresAt:number};
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
const asIntent=(r:Review):NgnBankIntent=>({operationId:r.operationId,bankCode:r.bankCode,bankName:r.bankName,accountNumber:r.accountNumber,accountName:r.accountName,amountKobo:r.amountKobo,maxFeeKobo:r.maxFeeKobo});
const providerIntent=(r:NgnBankIntent)=>({reference:r.operationId,bankCode:r.bankCode,accountNumber:r.accountNumber,amountKobo:r.amountKobo});
export function createNgnBankTransferService(p:BankTransferServicePorts){
 if(Buffer.byteLength(p.reviewSecret)<32||!amount(p.maxAmountKobo))throw Error('ngn.bank.configuration_invalid');
 const admit=()=>{if(p.admissionEnabled===false)throw unavailable();};
 const now=p.now??Date.now,nonce=p.nonce??(()=>randomBytes(24).toString('hex'));
 const mac=(payload:string)=>createHmac('sha256',p.reviewSecret).update('citizenvoice:bank-transfer:v1\0').update(payload).digest('base64url');
 function issue(r:Review){const payload=Buffer.from(JSON.stringify(r)).toString('base64url');return payload+'.'+mac(payload);}
 function verify(a:NgnBankActor,token:string):Review{
  if(typeof token!=='string'||token.length>4096)throw invalid();const parts=token.split('.');
  if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(parts[0]??'')||!/^[A-Za-z0-9_-]{43}$/.test(parts[1]??''))throw invalid();
  const expected=Buffer.from(mac(parts[0]!)),actual=Buffer.from(parts[1]!);
  if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new NgnBankTransferError(403,'bank_review_invalid');
  let value:unknown;try{value=JSON.parse(Buffer.from(parts[0]!,'base64url').toString('utf8'));}catch{throw invalid();}
  if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();const r=value as Partial<Review>;
  if(r.tenantId!==a.tenantId||r.userId!==a.userId||!operationId(r.operationId)||!bankCode(r.bankCode)||!accountNumber(r.accountNumber)||!label(r.bankName)||!label(r.accountName)||!amount(r.amountKobo)||!fee(r.maxFeeKobo)||!Number.isSafeInteger(r.expiresAt))throw new NgnBankTransferError(403,'bank_review_invalid');
  return r as Review;
 }
 const fresh=(r:Review)=>{if(r.expiresAt<=now())throw new NgnBankTransferError(410,'bank_review_expired');};
 async function reconcile(a:NgnBankActor,id:string):Promise<NgnBankReceipt>{
  const row=await p.journal.read(a,id);if(!row)throw new NgnBankTransferError(404,'bank_transfer_not_found');
  if(row.state!=='pending')return row;
  // Neither an HTTP failure nor a missing reference proves that the payout failed.
  try{const proof=await p.provider.lookup(providerIntent(row));if(!proof)return row;return await p.journal.settle(a,id,proof);}catch{return (await p.journal.read(a,id))??row;}
 }
 async function resolve(d:FlutterwaveBankDestination){
  if(!bankCode(d.bankCode)||!accountNumber(d.accountNumber))throw invalid();
  const r=await p.provider.resolve(d);
  if(r.bankCode!==d.bankCode||r.accountNumber!==d.accountNumber||!label(r.accountName)||!label(r.bankName))throw unavailable();
  return r;
 }
 return {
  banks:()=>{admit();return p.provider.listBanks();},resolve:(d:FlutterwaveBankDestination)=>{admit();return resolve(d);},pending:p.journal.pending,read:p.journal.read,reconcile,cancelUnadmitted:p.journal.cancelUnadmitted,
  async quote(a:NgnBankActor,d:FlutterwaveBankDestination,amountKobo:number){
   admit();if(!amount(amountKobo)||amountKobo>p.maxAmountKobo)throw invalid();
   if(await p.journal.pending(a))throw new NgnBankTransferError(409,'bank_transfer_pending');
   const [recipient,maxFeeKobo,balance]=await Promise.all([resolve(d),p.provider.quoteFee(amountKobo),p.balance(a)]);
   if(!fee(maxFeeKobo)||balance.frozen)throw unavailable();
   if(balance.availableKobo<amountKobo+maxFeeKobo)throw new NgnBankTransferError(409,'insufficient_balance');
   const id='cvbank_'+nonce();if(!operationId(id))throw unavailable();
   const expiresAt=now()+10*60_000,r:Review={...recipient,...a,operationId:id,amountKobo,maxFeeKobo,expiresAt};
   return {...asIntent(r),currency:'NGN' as const,unit:'kobo' as const,expiresAt:new Date(expiresAt).toISOString(),reviewToken:issue(r),requiresConfirmation:true as const};
  },
  approval(a:NgnBankActor,token:string){admit();const r=verify(a,token);fresh(r);return {reviewId:r.operationId,reviewDigest:digest(token)};},
  async confirm(a:NgnBankActor,token:string,authorize:()=>Promise<void>){
   const r=verify(a,token),id=r.operationId;
   const existing=await p.journal.read(a,id);if(existing)return reconcile(a,id);
   admit();fresh(r);if(r.amountKobo>p.maxAmountKobo)throw invalid();
   if(await p.journal.pending(a))throw new NgnBankTransferError(409,'bank_transfer_pending');
   const [recipient,latestFee]=await Promise.all([resolve(r),p.provider.quoteFee(r.amountKobo)]);
   if(recipient.accountName!==r.accountName||recipient.bankName!==r.bankName||!fee(latestFee)||latestFee>r.maxFeeKobo)throw new NgnBankTransferError(409,'bank_review_changed');
   await authorize();
   const claim=await p.journal.claim(a,asIntent(r),digest(token));
   if(claim.claimed){
    try{const ack=await p.provider.initiate(providerIntent(r));if(ack.reference===id)await p.journal.acknowledge(a,id,ack.providerId);}catch{/* Unknown dispatch outcome. Never repeat the provider POST. */}
   }
   return reconcile(a,id);
  }
 };
}
