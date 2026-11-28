import {describe,expect,it,vi} from 'vitest';
import {createNgnBillService,parseApprovedBills,verifiedBillOutcome,type Actor,type ApprovedBill,type BillOrder,type BillPorts} from './service.js';
import type {FlutterwaveBillReceipt} from '@masanawa/providers';
const a={tenantId:'tenant_1',userId:'alice'};
const item:ApprovedBill={kind:'utility',billerCode:'BILLER',itemCode:'PREPAID',label:'Test electricity',minKobo:100,maxKobo:2000000,requiresToken:true,expiresAt:'2030-01-01T00:00:00Z'};
const now=Date.parse('2026-11-28T12:00:00Z');
const input={billerCode:'BILLER',itemCode:'PREPAID',customerId:'1234567890',amountKobo:100000};
function setup(refundEnabled=false){
 let current=now,order:BillOrder|null=null;const cancelled=new Set<string>();
 const validation={valid:true,responseCode:'00',responseMessage:'Verified',customer:input.customerId,name:'Test customer',billerCode:item.billerCode,productCode:item.itemCode,minimum:'1',maximum:'20000'};
 const validate=vi.fn(async()=>validation);
 const items=vi.fn(async()=>[{billerCode:item.billerCode,itemCode:item.itemCode,name:item.label,amount:'0',currency:'NGN' as const,labelName:null}]);
 const pay=vi.fn(async(v:Parameters<BillPorts['pay']>[0]):Promise<FlutterwaveBillReceipt>=>({reference:v.reference,providerReference:'PROVIDER',status:'pending',amount:v.amount,currency:'NGN',customerId:v.customerId,product:'electricity',itemCode:v.itemCode,productName:item.label,extra:null}));
 const status=vi.fn(async(id:string):Promise<FlutterwaveBillReceipt|null>=>order?{reference:id,providerReference:'PROVIDER',status:'successful',amount:'1000.00',currency:'NGN',customerId:input.customerId,product:'electricity',itemCode:item.itemCode,productName:item.label,rechargeToken:'12345678901234567890',extra:null}:null);
 const read=vi.fn(async(actor:Actor,id:string)=>actor.tenantId===a.tenantId&&actor.userId===a.userId&&order?.operationId===id?order:null);
 const admit=vi.fn(async(_a:Actor,o:BillOrder)=>{if(cancelled.has(o.operationId))throw Error('bill_intent_cancelled');if(order)return false;order={...o};return true;});
 const settle=vi.fn(async(_a:Actor,_o:BillOrder,result:Parameters<BillPorts['settle']>[2])=>{if(order)order={...order,...result};});
 const refund=vi.fn(async(_a:Actor,_o:BillOrder,_ref:string)=>{if(order)order={...order,state:'refunded',rechargeToken:null};});
 const p:BillPorts={refundEnabled,refund,approved:[item],secret:'server-secret-for-testing-only-01234567890',items,validate,pay,status,read,recent:async()=>order?[order]:[],admit,settle,cancelUnadmitted:async(_actor,id)=>{if(order?.operationId===id)return false;cancelled.add(id);return true;},now:()=>current};
 return {service:createNgnBillService(p),pay,admit,settle,status,validate,items,refund,advance:()=>{current+=301000;}};
}
describe('Canonical NGN bill signed review',()=>{
 it('allows only qualified unique exact items and amount bounds',()=>{
  expect(parseApprovedBills(JSON.stringify([item]))).toEqual([item]);
  expect(()=>parseApprovedBills(JSON.stringify([item,item]))).toThrow('invalid_bill_approvals');
  expect(()=>parseApprovedBills(JSON.stringify([{...item,minKobo:0}]))).toThrow('invalid_bill_approvals');
  expect(()=>parseApprovedBills(JSON.stringify([{...item,kind:'airtime'}]))).toThrow('invalid_bill_approvals');
 });
 it('quotes without reserve or dispatch, rejects cross-account and tampered review',async()=>{
  const s=setup(),q=await s.service.quote(a,input);
  expect(q.customerName).toBe('Test customer');expect(q.amountKobo).toBe(100000);
  expect(s.admit).not.toHaveBeenCalled();expect(s.pay).not.toHaveBeenCalled();
  await expect(s.service.confirm({...a,userId:'bob'},q.reviewToken)).rejects.toThrow('invalid_bill_review');
  await expect(s.service.confirm(a,q.reviewToken+'x')).rejects.toThrow('invalid_bill_review');
  s.advance();await expect(s.service.confirm(a,q.reviewToken)).rejects.toThrow('bill_review_expired');
  expect(s.pay).not.toHaveBeenCalled();
 });
 it('revalidates account and amount before admitting, settles exact proof and never dispatches twice',async()=>{
  const s=setup(),q=await s.service.quote(a,input);
  const result=await s.service.confirm(a,q.reviewToken);
  expect(result).toMatchObject({operationId:q.operationId,state:'delivered',amountKobo:100000,rechargeToken:'12345678901234567890'});
  expect(s.validate).toHaveBeenCalledTimes(2);
  expect(s.pay).toHaveBeenCalledWith({billerCode:item.billerCode,itemCode:item.itemCode,customerId:input.customerId,amount:'1000.00',reference:q.operationId});
  s.advance();expect(await s.service.confirm(a,q.reviewToken)).toEqual(result);
  expect(s.admit).toHaveBeenCalledTimes(1);expect(s.pay).toHaveBeenCalledTimes(1);expect(s.settle).toHaveBeenCalledTimes(1);
 });
 it('does not resend an ambiguous provider dispatch and holds until matching proof',async()=>{
  const s=setup(),q=await s.service.quote(a,input);s.pay.mockRejectedValueOnce(Error('transport timeout'));
  expect((await s.service.confirm(a,q.reviewToken)).state).toBe('pending');
  expect(s.settle).not.toHaveBeenCalled();
  s.status.mockResolvedValueOnce(null);
  expect((await s.service.confirm(a,q.reviewToken)).state).toBe('pending');
  expect(s.pay).toHaveBeenCalledTimes(1);expect(s.settle).not.toHaveBeenCalled();
  expect((await s.service.reconcile(a,q.operationId)).state).toBe('delivered');
  expect(s.pay).toHaveBeenCalledTimes(1);
 });
 it('rejects stale product, changed validated name and out-of-range quote without charging',async()=>{
  const s=setup();
  await expect(s.service.quote(a,{...input,amountKobo:99})).rejects.toThrow('invalid_bill_amount');
  const q=await s.service.quote(a,input);
  s.validate.mockResolvedValueOnce({valid:true,responseCode:'00',responseMessage:'Verified',customer:input.customerId,name:'Changed customer',billerCode:item.billerCode,productCode:item.itemCode,minimum:'1',maximum:'20000'});
  await expect(s.service.confirm(a,q.reviewToken)).rejects.toThrow('bill_customer_changed');
  expect(s.admit).not.toHaveBeenCalled();expect(s.pay).not.toHaveBeenCalled();
 });
 it('closes never-admitted originals permanently, but refuses to cancel an admitted payment',async()=>{
  const s=setup(),q=await s.service.quote(a,input);
  expect(await s.service.cancelUnadmitted(a,q.operationId)).toEqual({operationId:q.operationId,state:'cancelled'});
  await expect(s.service.confirm(a,q.reviewToken)).rejects.toThrow('bill_intent_cancelled');
  expect(s.pay).not.toHaveBeenCalled();
  const next=await s.service.quote(a,input);s.pay.mockRejectedValueOnce(Error('timeout'));
  expect((await s.service.confirm(a,next.reviewToken)).state).toBe('pending');
  await expect(s.service.cancelUnadmitted(a,next.operationId)).rejects.toThrow('bill_original_admitted');
  expect(s.pay).toHaveBeenCalledTimes(1);
 });
 it('credits only an explicitly enabled, exact post-delivery provider reversal',async()=>{
  const s=setup(true),q=await s.service.quote(a,input);await s.service.confirm(a,q.reviewToken);
  const reversal:FlutterwaveBillReceipt={reference:q.operationId,providerReference:'PROVIDER',status:'reversed',amount:'1000.00',currency:'NGN',customerId:input.customerId,product:'electricity',itemCode:item.itemCode,productName:item.label,extra:null};
  s.status.mockResolvedValueOnce({...reversal,providerReference:'OTHER'});
  expect((await s.service.reconcile(a,q.operationId)).state).toBe('delivered');
  expect(s.refund).not.toHaveBeenCalled();
  s.status.mockResolvedValueOnce(reversal);
  expect((await s.service.reconcile(a,q.operationId)).state).toBe('refunded');
  expect((await s.service.reconcile(a,q.operationId)).state).toBe('refunded');
  expect(s.refund).toHaveBeenCalledTimes(1);
 });
 it('requires exact evidence for settlement, including prepaid token and customer',()=>{
  const o:BillOrder={operationId:'ngnbill_'+'a'.repeat(48),kind:'utility',billerCode:item.billerCode,itemCode:item.itemCode,customerId:input.customerId,amountKobo:100000,requiresToken:true,state:'pending',providerRef:null,rechargeToken:null};
  const r:FlutterwaveBillReceipt={reference:o.operationId,providerReference:'PROVIDER',status:'successful',amount:'1000.00',currency:'NGN',customerId:o.customerId,product:'electricity',itemCode:o.itemCode,productName:item.label,rechargeToken:'token',extra:null};
  expect(verifiedBillOutcome(o,r).state).toBe('delivered');
  for(const bad of [{...r,reference:'wrong'},{...r,itemCode:'wrong'},{...r,amount:'1001.00'},{...r,customerId:'wrong'},{...r,rechargeToken:null},{...r,currency:null},{...r,providerReference:null}])expect(verifiedBillOutcome(o,bad).state).toBe('pending');
  expect(verifiedBillOutcome(o,{...r,status:'failed',rechargeToken:null})).toEqual({state:'failed',providerRef:'PROVIDER',rechargeToken:null});
 });
});
