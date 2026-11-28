import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import type {FlutterwaveBillItem,FlutterwaveCustomerValidation,FlutterwaveBillReceipt} from '@masanawa/providers';
import {normalizeNigerianMobile} from '../ngn_data/data_catalogue.js';
export type Actor={tenantId:string;userId:string};
export type BillKind='airtime'|'utility';
export type ApprovedBill={kind:BillKind;billerCode:string;itemCode:string;label:string;minKobo:number;maxKobo:number;requiresToken:boolean;expiresAt:string};
export type BillOrder={operationId:string;kind:BillKind;billerCode:string;itemCode:string;customerId:string;amountKobo:number;requiresToken:boolean;state:'pending'|'delivered'|'failed'|'refunded';providerRef:string|null;rechargeToken:string|null};
type Review={actor:Actor;operationId:string;item:ApprovedBill;customerId:string;customerName:string|null;amountKobo:number;expiresAt:number};
type Outcome={state:'pending'}|{state:'delivered'|'failed';providerRef:string;rechargeToken:string|null};
export interface BillPorts{
 approved:readonly ApprovedBill[];
 secret:string;
 items:(biller:string)=>Promise<readonly FlutterwaveBillItem[]>;
 validate:(item:string,customer:string)=>Promise<FlutterwaveCustomerValidation>;
 pay:(v:{billerCode:string;itemCode:string;customerId:string;amount:string;reference:string})=>Promise<FlutterwaveBillReceipt>;
 status:(id:string)=>Promise<FlutterwaveBillReceipt|null>;
 read:(a:Actor,id:string)=>Promise<BillOrder|null>;
 recent:(a:Actor)=>Promise<readonly BillOrder[]>;
 admit:(a:Actor,o:BillOrder,hash:string)=>Promise<boolean>;
 cancelUnadmitted:(a:Actor,id:string)=>Promise<boolean>;
 settle:(a:Actor,o:BillOrder,outcome:Exclude<Outcome,{state:'pending'}>)=>Promise<void>;
 refundEnabled?:boolean;
 refund?:(a:Actor,o:BillOrder,providerRef:string)=>Promise<void>;
 now?:()=>number;
}
const code=/^[A-Za-z0-9_-]{1,128}$/;
const op=/^ngnbill_[a-f0-9]{48}$/;
const clean=(v:unknown,max=160):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const amount=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>0&&Number(n)<=2_000_000;
const kobo=(s:string|null):number|null=>{if(!s||!/^(0|[1-9]\d{0,7})(?:\.\d{1,2}0*)?$/.test(s))return null;const [whole,fraction='']=s.split('.');const n=Number(whole)*100+Number((fraction+'00').slice(0,2));return Number.isSafeInteger(n)?n:null;};
const naira=(n:number)=>(n/100).toFixed(2);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const assertActor=(a:Actor)=>{if(!clean(a?.tenantId)||!clean(a?.userId))throw Error('unauthorized');};
export function parseApprovedBills(raw:string):ApprovedBill[]{
 const parsed:unknown=JSON.parse(raw);if(!Array.isArray(parsed)||parsed.length<1||parsed.length>100)throw Error('invalid_bill_approvals');
 const seen=new Set<string>();
 return parsed.map((v:unknown)=>{
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid_bill_approvals');
  const x=v as ApprovedBill;
  if(!['airtime','utility'].includes(x.kind)||typeof x.billerCode!=='string'||!code.test(x.billerCode)||typeof x.itemCode!=='string'||!code.test(x.itemCode)||!clean(x.label)||!amount(x.minKobo)||!amount(x.maxKobo)||x.minKobo>x.maxKobo||typeof x.requiresToken!=='boolean'||(x.kind==='airtime'&&x.requiresToken)||typeof x.expiresAt!=='string'||!Number.isFinite(Date.parse(x.expiresAt)))throw Error('invalid_bill_approvals');
  const key=x.billerCode+':'+x.itemCode;if(seen.has(key))throw Error('invalid_bill_approvals');seen.add(key);
  return {kind:x.kind,billerCode:x.billerCode,itemCode:x.itemCode,label:x.label,minKobo:x.minKobo,maxKobo:x.maxKobo,requiresToken:x.requiresToken,expiresAt:x.expiresAt};
 });
}
export function verifiedBillOutcome(o:BillOrder,r:FlutterwaveBillReceipt|null):Outcome{
 if(!r||r.reference!==o.operationId||!clean(r.providerReference,200)||r.currency!=='NGN'||kobo(r.amount)!==o.amountKobo||r.itemCode!==o.itemCode)return {state:'pending'};
 let customer=r.customerId;
 if(o.kind==='airtime'){try{customer=normalizeNigerianMobile(customer??'');}catch{return {state:'pending'};}}
 if(customer!==o.customerId)return {state:'pending'};
 if(r.status==='failed'||r.status==='reversed')return {state:'failed',providerRef:r.providerReference,rechargeToken:null};
 if(r.status!=='successful'||o.requiresToken&&!clean(r.rechargeToken,1000))return {state:'pending'};
 return {state:'delivered',providerRef:r.providerReference,rechargeToken:o.requiresToken?r.rechargeToken!:null};
}
export function createNgnBillService(p:BillPorts){
 if(Buffer.byteLength(p.secret)<32)throw Error('bill_review_secret_invalid');
 const now=p.now??Date.now,mac=(v:string)=>createHmac('sha256',p.secret).update('citizenvoice:ngn-bill:v1\0').update(v).digest('base64url');
 const live=(item:ApprovedBill)=>Date.parse(item.expiresAt)>now();
 const find=(biller:string,item:string)=>p.approved.find(x=>x.billerCode===biller&&x.itemCode===item&&live(x));
 const checked=async(item:ApprovedBill,customer:string,n:number)=>{
  if(!amount(n)||n<item.minKobo||n>item.maxKobo)throw Error('invalid_bill_amount');
  const target=item.kind==='airtime'?normalizeNigerianMobile(customer):customer.trim();
  if(item.kind==='utility'&&!/^[0-9]{5,30}$/.test(target))throw Error('invalid_bill_customer');
  const matches=(await p.items(item.billerCode)).filter(x=>x.billerCode===item.billerCode&&x.itemCode===item.itemCode&&x.currency==='NGN');
  if(matches.length!==1)throw Error('bill_item_unavailable');
  const fixed=kobo(matches[0]!.amount);
  if(fixed===null||(fixed>0&&fixed!==n))throw Error('bill_price_changed');
  const v=await p.validate(item.itemCode,target);
  let validated=v.customer;
  if(item.kind==='airtime')validated=normalizeNigerianMobile(validated);
  if(!v.valid||v.billerCode!==item.billerCode||v.productCode!==item.itemCode||validated!==target)throw Error('bill_customer_unverified');
  if(item.kind==='utility'&&!clean(v.name,300))throw Error('bill_customer_unverified');
  const min=v.minimum===null?null:kobo(v.minimum),max=v.maximum===null?null:kobo(v.maximum);
  if((v.minimum!==null&&(min===null||n<min))||(v.maximum!==null&&(max===null||n>max)))throw Error('invalid_bill_amount');
  return {customerId:target,customerName:v.name};
 };
 const project=(o:BillOrder)=>({operationId:o.operationId,kind:o.kind,amountKobo:o.amountKobo,state:o.state,customerLast4:o.customerId.slice(-4),rechargeToken:o.rechargeToken});
 const reconcile=async(a:Actor,id:string)=>{
  assertActor(a);if(!op.test(id))throw Error('invalid_bill_operation');
  const old=await p.read(a,id);if(!old)throw Error('bill_not_found');
  if(old.state==='delivered'&&p.refundEnabled&&p.refund){
   let receipt:FlutterwaveBillReceipt|null;try{receipt=await p.status(id);}catch{return project(old);}
   const evidence=verifiedBillOutcome(old,receipt);
   if(receipt?.status==='reversed'&&evidence.state==='failed'&&evidence.providerRef===old.providerRef){
    await p.refund(a,old,evidence.providerRef);
    const updated=await p.read(a,id);if(!updated||updated.state!=='refunded')throw Error('bill_refund_unconfirmed');
    return project(updated);
   }
   return project(old);
  }
  if(old.state!=='pending')return project(old);
  let receipt:FlutterwaveBillReceipt|null;
  try{receipt=await p.status(id);}catch{return project(old);}
  const result=verifiedBillOutcome(old,receipt);if(result.state==='pending')return project(old);
  await p.settle(a,old,result);
  const settled=await p.read(a,id);if(!settled||settled.state!==result.state)throw Error('bill_settlement_unconfirmed');
  return project(settled);
 };
 return {
  catalogue:()=>p.approved.filter(live).map(x=>({kind:x.kind,billerCode:x.billerCode,itemCode:x.itemCode,label:x.label,minKobo:x.minKobo,maxKobo:x.maxKobo,requiresToken:x.requiresToken})),
  recent:async(a:Actor)=>{assertActor(a);return (await p.recent(a)).map(project);},
  reconcile,
  async cancelUnadmitted(a:Actor,id:string){
   assertActor(a);if(!op.test(id))throw Error('invalid_bill_operation');
   if(!await p.cancelUnadmitted(a,id))throw Error('bill_original_admitted');
   return {operationId:id,state:'cancelled' as const};
  },
  async quote(a:Actor,input:{billerCode:string;itemCode:string;customerId:string;amountKobo:number}){
   assertActor(a);const item=find(input.billerCode,input.itemCode);if(!item)throw Error('bill_item_unavailable');
   if(!clean(input.customerId,80))throw Error('invalid_bill_customer');
   const customer=await checked(item,input.customerId,input.amountKobo);
   const r:Review={actor:a,operationId:'ngnbill_'+randomBytes(24).toString('hex'),item,...customer,amountKobo:input.amountKobo,expiresAt:now()+300000};
   const payload=Buffer.from(JSON.stringify(r)).toString('base64url');
   return {operationId:r.operationId,label:item.label,kind:item.kind,customerId:r.customerId,customerName:r.customerName,amountKobo:r.amountKobo,expiresAt:new Date(r.expiresAt).toISOString(),reviewToken:payload+'.'+mac(payload)};
  },
  async confirm(a:Actor,token:string){
   assertActor(a);if(typeof token!=='string'||token.length>4096)throw Error('invalid_bill_review');
   const parts=token.split('.');if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(parts[0]??'')||!/^[A-Za-z0-9_-]{43}$/.test(parts[1]??''))throw Error('invalid_bill_review');
   if(!timingSafeEqual(Buffer.from(parts[1]!),Buffer.from(mac(parts[0]!))))throw Error('invalid_bill_review');
   const r=JSON.parse(Buffer.from(parts[0]!,'base64url').toString('utf8')) as Review;
   if(r.actor?.tenantId!==a.tenantId||r.actor.userId!==a.userId||!op.test(r.operationId)||!amount(r.amountKobo))throw Error('invalid_bill_review');
   const old=await p.read(a,r.operationId);if(old)return reconcile(a,r.operationId);
   if(r.expiresAt<=now())throw Error('bill_review_expired');
   const item=find(r.item.billerCode,r.item.itemCode);if(!item||hash(item)!==hash(r.item))throw Error('bill_price_changed');
   const c=await checked(item,r.customerId,r.amountKobo);
   if(c.customerName!==r.customerName||c.customerId!==r.customerId)throw Error('bill_customer_changed');
   const o:BillOrder={operationId:r.operationId,kind:item.kind,billerCode:item.billerCode,itemCode:item.itemCode,customerId:c.customerId,amountKobo:r.amountKobo,requiresToken:item.requiresToken,state:'pending',providerRef:null,rechargeToken:null};
   const admitted=await p.admit(a,o,hash(r));
   if(admitted){try{await p.pay({billerCode:o.billerCode,itemCode:o.itemCode,customerId:o.customerId,amount:naira(o.amountKobo),reference:o.operationId});}catch{return project(o);}}
   return reconcile(a,r.operationId);
  }
 };
}
