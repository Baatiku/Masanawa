import type {FastifyInstance} from 'fastify';
import Type from 'typebox';
import type {NgnBankActor} from '@masanawa/postgres';
import {createNgnBankTransferService,NgnBankTransferError,type BankTransferServicePorts} from './bank_transfer.js';
type Approval={authorizationHeader:string|undefined;reviewId:string;reviewDigest:string};
export type NgnBankTransferRoutes={authorize:(header:string|undefined)=>Promise<NgnBankActor>;beforeWrite:(header:string|undefined)=>Promise<void>;service:BankTransferServicePorts;
 startApproval:(a:Approval)=>Promise<{delivery:'email';resendInSeconds:number}>;
 confirmApproval:(a:Approval&{code:string})=>Promise<{stepUpToken:string;expiresInSeconds:number}>;
 consumeApproval:(a:Approval&{stepUpToken:string})=>Promise<void>};
export function registerNgnBankTransferRoutes(app:FastifyInstance,p:NgnBankTransferRoutes){
 const service=createNgnBankTransferService(p.service),root='/v1/ngn/wallet/bank-transfers';
 const token=Type.String({minLength:40,maxLength:4096}),id=Type.String({minLength:55,maxLength:55,pattern:'^cvbank_[a-f0-9]{48}$'});
 const destination={bankCode:Type.String({minLength:2,maxLength:12,pattern:'^[A-Za-z0-9]{2,12}$'}),accountNumber:Type.String({minLength:10,maxLength:10,pattern:'^[0-9]{10}$'})};
 const rate=new Map<string,{at:number;count:number}>();
 function limit(a:NgnBankActor,action:string,max:number,windowMs=60_000){
  const key=JSON.stringify([a.tenantId,a.userId,action]),now=Date.now(),old=rate.get(key),current=old&&now-old.at<windowMs?old:{at:now,count:0};
  if(current.count>=max)throw new NgnBankTransferError(429,'bank_transfer_rate_limited');
  if(rate.size>=10000&&!rate.has(key))rate.delete(rate.keys().next().value!);
  current.count++;rate.set(key,current);
 }
 const run=async(q:{headers:{authorization?:string|undefined}},r:{header:(k:string,v:string)=>unknown;code:(n:number)=>unknown},write:boolean,fn:(a:NgnBankActor,h:string|undefined)=>Promise<unknown>)=>{
  r.header('cache-control','private, no-store');
  try{const h=q.headers.authorization,a=await p.authorize(h);if(!a?.tenantId||!a.userId)throw new NgnBankTransferError(401,'unauthorized');if(write)await p.beforeWrite(h);return await fn(a,h);}
  catch(e){
   const status=(e as {statusCode?:number})?.statusCode;
   const code=e instanceof Error?e.message:'';
   const mapped=e instanceof NgnBankTransferError?e.status:status&&[400,401,403,409,422,429].includes(status)?status:code==='ngn.insufficient_balance'||code==='ngn.bank.pending_exists'||code==='ngn.bank.intent_cancelled'?409:503;
   r.code(mapped);
   return {error:{code:e instanceof NgnBankTransferError?e.code:code==='ngn.insufficient_balance'?'insufficient_balance':code==='ngn.bank.pending_exists'?'bank_transfer_pending':code==='ngn.bank.intent_cancelled'?'bank_intent_cancelled':mapped===401?'unauthorized':mapped===403?'authorization_required':mapped===429?'bank_transfer_rate_limited':'bank_transfer_unavailable'}};
  }
 };
 app.get(root+'/banks',(q,r)=>run(q,r,false,async a=>{limit(a,'banks',20);return {banks:await service.banks()};}));
 app.post(root+'/resolve',{schema:{body:Type.Object(destination,{additionalProperties:false})}},(q,r)=>run(q,r,true,async a=>{limit(a,'resolve',12);return {recipient:await service.resolve(q.body as {bankCode:string;accountNumber:string})};}));
 app.post(root+'/quote',{schema:{body:Type.Object({...destination,amountKobo:Type.Integer({minimum:100,maximum:1_000_000_000})},{additionalProperties:false})}},(q,r)=>run(q,r,true,async a=>{limit(a,'quote',12);const d=q.body as {bankCode:string;accountNumber:string;amountKobo:number};return service.quote(a,d,d.amountKobo);}));
 app.post(root+'/approval/start',{schema:{body:Type.Object({reviewToken:token},{additionalProperties:false})}},(q,r)=>run(q,r,true,async(a,h)=>{
  limit(a,'approval',5,60*60_000);return p.startApproval({authorizationHeader:h,...service.approval(a,(q.body as {reviewToken:string}).reviewToken)});
 }));
 app.post(root+'/approval/confirm',{schema:{body:Type.Object({reviewToken:token,code:Type.String({minLength:6,maxLength:6,pattern:'^[0-9]{6}$'})},{additionalProperties:false})}},(q,r)=>run(q,r,true,async(a,h)=>{
  limit(a,'code',10);const d=q.body as {reviewToken:string;code:string};return p.confirmApproval({authorizationHeader:h,...service.approval(a,d.reviewToken),code:d.code});
 }));
 app.post(root+'/confirm',{schema:{body:Type.Object({reviewToken:token,stepUpToken:Type.String({minLength:47,maxLength:47,pattern:'^stp_[A-Za-z0-9_-]{43}$'}),reviewAccepted:Type.Literal(true)},{additionalProperties:false})}},(q,r)=>run(q,r,true,async(a,h)=>{
  limit(a,'confirm',10);const d=q.body as {reviewToken:string;stepUpToken:string};
  return {receipt:await service.confirm(a,d.reviewToken,()=>p.consumeApproval({authorizationHeader:h,...service.approval(a,d.reviewToken),stepUpToken:d.stepUpToken}))};
 }));
 app.get(root+'/pending',(q,r)=>run(q,r,false,async a=>({receipt:await service.pending(a)})));
 app.get(root+'/receipt/:operationId',{schema:{params:Type.Object({operationId:id})}},(q,r)=>run(q,r,false,async a=>{
  const receipt=await service.read(a,(q.params as {operationId:string}).operationId);if(!receipt)throw new NgnBankTransferError(404,'bank_transfer_not_found');return {receipt};
 }));
 app.post(root+'/cancel-unadmitted',{schema:{body:Type.Object({operationId:id,confirmed:Type.Literal(true)},{additionalProperties:false})}},(q,r)=>run(q,r,false,async a=>{
  limit(a,'cancel',12);const d=q.body as {operationId:string};if(!await service.cancelUnadmitted(a,d.operationId))throw new NgnBankTransferError(409,'bank_transfer_already_admitted');return {operationId:d.operationId,state:'cancelled'};
 }));
 app.post(root+'/reconcile',{schema:{body:Type.Object({operationId:id},{additionalProperties:false})}},(q,r)=>run(q,r,false,async a=>{limit(a,'reconcile',12);return {receipt:await service.reconcile(a,(q.body as {operationId:string}).operationId)};}));
}
