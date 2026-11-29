import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {beforeAll,afterAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createNgnSpending,createNgnBankTransferJournal,type Pool,type NgnBankIntent,type NgnBankProof} from '@masanawa/postgres';
import {createNgnBankTransferService} from './bank_transfer.js';
describe('NGN bank transfer original-only settlement',()=>{
 let db:PGlite,pool:Pool,seq=0;
 const a={tenantId:'bank-test',userId:'alice'};
 const destination={bankCode:'044',bankName:'Example Bank',accountNumber:'1234567890',accountName:'Example Customer'};
 const intent=(n:number):NgnBankIntent=>({...destination,operationId:'cvbank_'+n.toString(16).padStart(48,'0'),amountKobo:10000,maxFeeKobo:2500});
 const proof=(o:NgnBankIntent):NgnBankProof=>({reference:o.operationId,bankCode:o.bankCode,accountNumber:o.accountNumber,amountKobo:o.amountKobo,providerId:'123',feeKobo:2000,state:'successful'});
 beforeAll(async()=>{
  db=new PGlite();
  for(const name of ['0200_gb_wallet_foundation.sql','0205_ngn_funding_wallet.sql','0212_direct_ngn_spending.sql','0990_forum_topic_spend.sql','0998_ngn_bill_orders.sql','0999_ngn_bank_transfers.sql'])
   await db.exec(await readFile(new URL('../../../../packages/commerce/migrations/'+name,import.meta.url),'utf8'));
  let tail=Promise.resolve();
  pool={query:(sql:string,params:unknown[]=[])=>db.query(sql,params),connect:async()=>{
   const previous=tail;let release!:()=>void;tail=new Promise<void>(resolve=>{release=resolve;});await previous;
   return {query:(sql:string,params:unknown[]=[])=>db.query(sql,params),release};
  }} as unknown as Pool;
 },30000);
 afterAll(async()=>{await db?.close();});
 beforeEach(async()=>{
  a.tenantId='bank-test-'+(++seq);
  await db.query("INSERT INTO gb_wallet.ngn_accounts(tenant_id,account_id,balance_kobo) VALUES($1,'alice',100000),($1,'bob',100000)",[a.tenantId]);
 });
 it('holds once, isolates owner, and captures exactly the evidenced principal and fee',async()=>{
  const j=createNgnBankTransferJournal(pool),w=createNgnSpending(pool),o=intent(1);
  expect((await j.claim(a,o,'a'.repeat(64))).claimed).toBe(true);
  expect((await j.claim(a,o,'a'.repeat(64))).claimed).toBe(false);
  await expect(j.claim(a,o,'b'.repeat(64))).rejects.toThrow('idempotency_conflict');
  await expect(j.claim(a,intent(2),'a'.repeat(64))).rejects.toThrow('pending_exists');
  expect(await j.read({...a,userId:'bob'},o.operationId)).toBeNull();
  expect(await j.cancelUnadmitted(a,o.operationId)).toBe(false);
  expect(await w.balance(a)).toMatchObject({balanceKobo:100000,heldKobo:12500});
  await expect(j.settle(a,o.operationId,{...proof(o),accountNumber:'0000000000'})).rejects.toThrow('provider_mismatch');
  await expect(j.settle(a,o.operationId,{...proof(o),feeKobo:2501})).rejects.toThrow('fee_review_required');
  expect(await w.balance(a)).toMatchObject({balanceKobo:100000,heldKobo:12500});
  expect((await j.settle(a,o.operationId,proof(o))).state).toBe('completed');
  expect((await j.settle(a,o.operationId,proof(o))).state).toBe('completed');
  expect(await w.balance(a)).toMatchObject({balanceKobo:88000,heldKobo:0});
 });
 it('releases only matched failure and fences cancellation before admission',async()=>{
  const j=createNgnBankTransferJournal(pool),w=createNgnSpending(pool),o=intent(3);
  await j.claim(a,o,'a'.repeat(64));
  await j.settle(a,o.operationId,{...proof(o),state:'unknown'});
  expect(await w.balance(a)).toMatchObject({heldKobo:12500});
  await j.settle(a,o.operationId,{...proof(o),state:'failed'});
  expect(await w.balance(a)).toMatchObject({balanceKobo:100000,heldKobo:0});
  const next=intent(4);expect(await j.cancelUnadmitted(a,next.operationId)).toBe(true);
  await expect(j.claim(a,next,'a'.repeat(64))).rejects.toThrow('intent_cancelled');
 });
 it('never dispatches twice after a timeout and requires exact approval before admission',async()=>{
  const j=createNgnBankTransferJournal(pool),w=createNgnSpending(pool);
  const provider={listBanks:async()=>[{code:'044',name:'Example Bank'}],resolve:async()=>destination,quoteFee:async()=>2500,initiate:vi.fn(async()=>{throw Error('timeout');}),lookup:vi.fn<()=>Promise<NgnBankProof|null>>(async()=>null)};
  const s=createNgnBankTransferService({provider,journal:j,balance:w.balance,reviewSecret:'a'.repeat(64),maxAmountKobo:100000,nonce:()=> 'f'.repeat(48)});
  const q=await s.quote(a,destination,10000);
  expect(()=>s.approval({...a,userId:'bob'},q.reviewToken)).toThrow('bank_review_invalid');
  await expect(s.confirm(a,q.reviewToken,async()=>{throw Error('denied');})).rejects.toThrow('denied');
  expect(provider.initiate).not.toHaveBeenCalled();
  expect(await s.confirm(a,q.reviewToken,async()=>{})).toMatchObject({state:'pending'});
  expect(await s.confirm(a,q.reviewToken,async()=>{throw Error('must not reauthorize');})).toMatchObject({state:'pending'});
  expect(provider.initiate).toHaveBeenCalledTimes(1);
  provider.lookup.mockResolvedValue(proof(q));
  expect(await s.reconcile(a,q.operationId)).toMatchObject({state:'completed'});
  expect(await w.balance(a)).toMatchObject({balanceKobo:88000,heldKobo:0});
 });
});
