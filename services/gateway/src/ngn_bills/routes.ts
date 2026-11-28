import type {FastifyInstance} from 'fastify';
import Type from 'typebox';
import {createNgnBillService,type Actor,type BillPorts} from './service.js';
export type NgnBillRoutes={authorize:(header:string|undefined)=>Promise<Actor>;beforeWrite:(header:string|undefined)=>Promise<unknown>;service:BillPorts};
export function registerNgnBillRoutes(app:FastifyInstance,p:NgnBillRoutes){
 const service=createNgnBillService(p.service);
 const actor=async(header:string|undefined,write=false)=>{const a=await p.authorize(header);if(!a?.userId||!a.tenantId)throw Error('unauthorized');if(write)await p.beforeWrite(header);return a;};
 const error=(e:unknown,r:{code:(n:number)=>unknown})=>{
  const m=e instanceof Error?e.message:'';
  const status=(e as {statusCode?:unknown})?.statusCode;
  if(status===401||status===403||m==='unauthorized'){r.code(status===403?403:401);return {error:'unauthorized'};}
  if(m==='bill_not_found'){r.code(404);return {error:m};}
  if(['bill_original_pending','bill_price_changed','bill_customer_changed','bill_review_expired','bill_conflicting_request','bill_intent_cancelled','bill_original_admitted','ngn.insufficient_balance','ngn.account_frozen'].includes(m)){r.code(409);return {error:m};}
  if(['invalid_bill_amount','invalid_bill_customer','invalid_bill_review','invalid_bill_operation','bill_customer_unverified','bill_item_unavailable'].includes(m)){r.code(422);return {error:m};}
  r.code(503);return {error:'bill_service_unavailable'};
 };
 app.get('/v1/ngn/bills/catalogue',async(q,r)=>{r.header('cache-control','private, no-store');try{await actor(q.headers.authorization);return {items:service.catalogue()};}catch(e){return error(e,r);}});
 app.get('/v1/ngn/bills/recent',async(q,r)=>{r.header('cache-control','private, no-store');try{return {orders:await service.recent(await actor(q.headers.authorization))};}catch(e){return error(e,r);}});
 app.post('/v1/ngn/bills/quote',{schema:{body:Type.Object({billerCode:Type.String({minLength:1,maxLength:128}),itemCode:Type.String({minLength:1,maxLength:128}),customerId:Type.String({minLength:5,maxLength:80}),amountKobo:Type.Integer({minimum:1,maximum:2000000})},{additionalProperties:false})}},async(q,r)=>{
  r.header('cache-control','private, no-store');try{return await service.quote(await actor(q.headers.authorization),q.body as {billerCode:string;itemCode:string;customerId:string;amountKobo:number});}catch(e){return error(e,r);}
 });
 app.post('/v1/ngn/bills/confirm',{schema:{body:Type.Object({reviewToken:Type.String({minLength:40,maxLength:4096}),confirmed:Type.Literal(true)},{additionalProperties:false})}},async(q,r)=>{
  r.header('cache-control','private, no-store');try{return await service.confirm(await actor(q.headers.authorization,true),(q.body as {reviewToken:string}).reviewToken);}catch(e){return error(e,r);}
 });
 app.post('/v1/ngn/bills/cancel-unadmitted',{schema:{body:Type.Object({operationId:Type.String({pattern:'^ngnbill_[a-f0-9]{48}$'}),confirmed:Type.Literal(true)},{additionalProperties:false})}},async(q,r)=>{
  r.header('cache-control','private, no-store');try{return await service.cancelUnadmitted(await actor(q.headers.authorization,true),(q.body as {operationId:string}).operationId);}catch(e){return error(e,r);}
 });
 app.post('/v1/ngn/bills/reconcile',{schema:{body:Type.Object({operationId:Type.String({pattern:'^ngnbill_[a-f0-9]{48}$'})},{additionalProperties:false})}},async(q,r)=>{
  r.header('cache-control','private, no-store');try{return await service.reconcile(await actor(q.headers.authorization,true),(q.body as {operationId:string}).operationId);}catch(e){return error(e,r);}
 });
}
