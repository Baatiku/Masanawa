import test from 'node:test';
import assert from 'node:assert/strict';
import {qualifyBillCatalogue} from './qualify-ngn-bills-core.mjs';
const now=Date.parse('2026-11-28T00:00:00Z');
const approved={kind:'airtime',billerCode:'BILLER',itemCode:'ITEM',minKobo:100,maxKobo:100000,expiresAt:'2026-12-01T00:00:00Z'};
const item={billerCode:'BILLER',itemCode:'ITEM',currency:'NGN',amount:'0.00'};
test('matches variable and fixed prices, fetches each biller once, and never attempts a payment',async()=>{
 let reads=0;
 const result=await qualifyBillCatalogue({now,approved:[approved,{...approved,kind:'utility',itemCode:'FIXED'}],
  provider:{listItems:async()=>{reads++;return [item,{...item,itemCode:'FIXED',amount:'500.00'}];},createPayment(){throw Error('must not pay');}}});
 assert.equal(reads,1);assert.equal(result.catalogueQualified,true);assert.equal(result.matched,2);
 assert.equal(result.results[1].fixedKobo,50000);assert.equal(result.paymentSettlement,'not_exercised');
});
test('rejects expired, missing, duplicated, wrong currency and mismatched price products',async()=>{
 for(const [approval,items,reason] of [
  [{...approved,expiresAt:'2026-01-01'},[item],'approval_expired'],
  [approved,[],'item_missing_or_ambiguous'],[approved,[item,item],'item_missing_or_ambiguous'],
  [approved,[{...item,currency:'USD'}],'currency_mismatch'],
  [approved,[{...item,amount:'1e3'}],'invalid_provider_amount'],
  [approved,[{...item,amount:'2000.00'}],'price_outside_approval']]){
  const r=await qualifyBillCatalogue({now,approved:[approval],provider:{listItems:async()=>items}});
  assert.equal(r.catalogueQualified,false);assert.equal(r.results[0].result,reason);
 }
});
test('provider failure is redacted and unqualified; no partial result can pass',async()=>{
 const r=await qualifyBillCatalogue({now,approved:[approved,{...approved,billerCode:'OUTAGE'}],
  provider:{listItems:async(code)=>{if(code==='OUTAGE')throw Error('secret fixture');return [item];}}});
 assert.equal(r.catalogueQualified,false);assert.equal(r.matched,1);assert.equal(r.unmatched,1);
 assert.equal(r.results[1].result,'provider_unavailable');assert(!JSON.stringify(r).includes('secret fixture'));
});
