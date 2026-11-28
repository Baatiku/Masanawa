import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {beforeAll,afterAll,beforeEach,describe,expect,it} from 'vitest';
import {createNgnSpending,type Pool} from '@masanawa/postgres';
import {createBillJournal} from './journal.js';
import type {BillOrder} from './service.js';
describe('Canonical NGN bill journal PostgreSQL',()=>{
 let db:PGlite,pool:Pool,seq=0;
 const a={tenantId:'bill-test',userId:'alice'};
 const order=(n:number):BillOrder=>({operationId:'ngnbill_'+n.toString(16).padStart(48,'0'),kind:'utility',billerCode:'TEST',itemCode:'TEST',customerId:'1234567890',amountKobo:200,requiresToken:true,state:'pending',providerRef:null,rechargeToken:null});
 const hash='a'.repeat(64);
 beforeAll(async()=>{
  db=new PGlite();
  for(const name of ['0200_gb_wallet_foundation.sql','0205_ngn_funding_wallet.sql','0212_direct_ngn_spending.sql','0990_forum_topic_spend.sql','0998_ngn_bill_orders.sql'])
   await db.exec(await readFile(new URL('../../../../packages/commerce/migrations/'+name,import.meta.url),'utf8'));
  let tail=Promise.resolve();
  pool={query:(sql:string,params:unknown[]=[])=>db.query(sql,params),connect:async()=>{
   const previous=tail;let release!:()=>void;tail=new Promise<void>(resolve=>{release=resolve;});await previous;
   return {query:(sql:string,params:unknown[]=[])=>db.query(sql,params),release};
  }} as unknown as Pool;
 },30000);
 afterAll(async()=>{await db?.close();});
 beforeEach(async()=>{
  a.tenantId='bill-test-'+(++seq);
  await db.query("INSERT INTO gb_wallet.ngn_accounts(tenant_id,account_id,balance_kobo) VALUES($1,'alice',1000),($1,'bob',1000)",[a.tenantId]);
 });
 it('fences cancellation before admission, even on replay, without creating a debit',async()=>{
  const j=createBillJournal(pool),w=createNgnSpending(pool),o=order(1);
  expect(await j.cancelUnadmitted(a,o.operationId)).toBe(true);
  expect(await j.cancelUnadmitted(a,o.operationId)).toBe(true);
  await expect(j.admit(a,o,hash)).rejects.toThrow('bill_intent_cancelled');
  expect(await j.read(a,o.operationId)).toBeNull();
  expect(await w.balance(a)).toMatchObject({balanceKobo:1000,heldKobo:0});
  expect(await j.admit({...a,userId:'bob'},o,hash)).toBe(true);
 });
 it('does not cancel an admitted original and atomically captures one matching settlement',async()=>{
  const j=createBillJournal(pool),w=createNgnSpending(pool),o=order(2);
  expect(await j.admit(a,o,hash)).toBe(true);expect(await j.admit(a,o,hash)).toBe(false);
  expect(await j.cancelUnadmitted(a,o.operationId)).toBe(false);
  expect(await w.balance(a)).toMatchObject({balanceKobo:1000,heldKobo:200});
  await expect(j.admit(a,order(3),hash)).rejects.toThrow('bill_original_pending');
  const proof={state:'delivered' as const,providerRef:'FW-TEST',rechargeToken:'TEST-TOKEN'};
  await j.settle(a,o,proof);await j.settle(a,o,proof);
  expect(await w.balance(a)).toMatchObject({balanceKobo:800,heldKobo:0});
  expect(await j.read(a,o.operationId)).toMatchObject({state:'delivered',rechargeToken:'TEST-TOKEN'});
  expect(await j.read({...a,userId:'bob'},o.operationId)).toBeNull();
  expect((await db.query('SELECT count(*)::int AS n FROM gb_wallet.ngn_spend_entries WHERE tenant_id=$1',[a.tenantId])).rows[0]).toEqual({n:1});
 });
 it('appends one compensating credit after delivery without modifying the debit',async()=>{
  const j=createBillJournal(pool),w=createNgnSpending(pool),o=order(5);
  await j.admit(a,o,hash);await j.settle(a,o,{state:'delivered',providerRef:'FW-TEST',rechargeToken:'TOKEN'});
  await expect(j.refund(a,o,'OTHER')).rejects.toThrow('bill_refund_conflict');
  await j.refund(a,o,'FW-TEST');await j.refund(a,o,'FW-TEST');
  expect(await w.balance(a)).toMatchObject({balanceKobo:1000,heldKobo:0});
  expect(await j.read(a,o.operationId)).toMatchObject({state:'refunded',rechargeToken:null});
  expect((await db.query("SELECT purpose,delta_kobo::text FROM gb_wallet.ngn_spend_entries WHERE tenant_id=$1 ORDER BY delta_kobo",[a.tenantId])).rows).toEqual([{purpose:'utility',delta_kobo:'-200'},{purpose:'bill_refund',delta_kobo:'200'}]);
 });
 it('releases a verified failure without capturing and blocks contradictory settlement',async()=>{
  const j=createBillJournal(pool),w=createNgnSpending(pool),o=order(4);
  await j.admit(a,o,hash);
  await j.settle(a,o,{state:'failed',providerRef:'FW-FAIL',rechargeToken:null});
  expect(await w.balance(a)).toMatchObject({balanceKobo:1000,heldKobo:0});
  await expect(j.settle(a,o,{state:'delivered',providerRef:'FW-OTHER',rechargeToken:'TOKEN'})).rejects.toThrow('bill_settlement_conflict');
 });
});
