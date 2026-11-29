import type {Pool,PoolClient} from 'pg';
import {withTransaction} from '../transaction.js';
import {createNgnSpending} from './ngn_spending.js';
export type NgnBankActor={tenantId:string;userId:string};
export type NgnBankIntent={operationId:string;bankCode:string;bankName:string;accountNumber:string;accountName:string;amountKobo:number;maxFeeKobo:number};
export type NgnBankReceipt=NgnBankIntent&{state:'pending'|'completed'|'failed';actualFeeKobo:number|null;providerId:string|null;createdAt:string;resolvedAt:string|null};
export type NgnBankProof={reference:string;bankCode:string;accountNumber:string;amountKobo:number;providerId:string;feeKobo:number|null;state:'pending'|'successful'|'failed'|'unknown'};
type Row={operation_id:string;request_sha256:string;bank_code:string;bank_name:string;account_number:string;account_name:string;amount_kobo:string;max_fee_kobo:string;state:NgnBankReceipt['state'];actual_fee_kobo:string|null;provider_id:string|null;created_at:Date|string;resolved_at:Date|string|null};
const project=(r:Row):NgnBankReceipt=>({operationId:r.operation_id,bankCode:r.bank_code,bankName:r.bank_name,accountNumber:r.account_number,accountName:r.account_name,amountKobo:Number(r.amount_kobo),maxFeeKobo:Number(r.max_fee_kobo),state:r.state,actualFeeKobo:r.actual_fee_kobo===null?null:Number(r.actual_fee_kobo),providerId:r.provider_id,createdAt:new Date(r.created_at).toISOString(),resolvedAt:r.resolved_at?new Date(r.resolved_at).toISOString():null});
const ref=(x:string)=>/^cvbank_[a-f0-9]{48}$/.test(x);
export function createNgnBankTransferJournal(pool:Pool){
 const readRow=async(db:Pick<Pool,'query'>|Pick<PoolClient,'query'>,a:NgnBankActor,id:string,lock=false)=>{
  const result=await db.query<Row>('SELECT * FROM gb_wallet.ngn_bank_transfers WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3'+(lock?' FOR UPDATE':''),[a.tenantId,a.userId,id]);return result.rows[0]??null;
 };
 const read=async(a:NgnBankActor,id:string)=>{if(!ref(id))return null;const row=await readRow(pool,a,id);return row?project(row):null;};
 const pending=async(a:NgnBankActor)=>{const r=await pool.query<Row>("SELECT * FROM gb_wallet.ngn_bank_transfers WHERE tenant_id=$1 AND user_id=$2 AND state='pending' ORDER BY created_at LIMIT 1",[a.tenantId,a.userId]);return r.rows[0]?project(r.rows[0]):null;};
 return {read,pending,
  async claim(a:NgnBankActor,intent:NgnBankIntent,hash:string){
   if(!ref(intent.operationId)||!/^[a-f0-9]{64}$/.test(hash))throw Error('ngn.bank.invalid_claim');
   return withTransaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ngn-bank-owner:'+a.tenantId+':'+a.userId]);
    const old=await readRow(c,a,intent.operationId,true);
    if(old){if(old.request_sha256!==hash)throw Error('ngn.bank.idempotency_conflict');return {claimed:false,receipt:project(old)};}
    const cancelled=await c.query("SELECT 1 FROM gb_wallet.ngn_bank_cancelled_intents WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3",[a.tenantId,a.userId,intent.operationId]);
    if(cancelled.rows.length)throw Error('ngn.bank.intent_cancelled');
    const prior=await c.query("SELECT 1 FROM gb_wallet.ngn_bank_transfers WHERE tenant_id=$1 AND user_id=$2 AND state='pending'",[a.tenantId,a.userId]);
    if(prior.rows.length)throw Error('ngn.bank.pending_exists');
    await createNgnSpending(pool,c).reserve({...a,operationId:intent.operationId,idempotencyKey:intent.operationId,purpose:'bank_transfer',amountKobo:intent.amountKobo+intent.maxFeeKobo});
    const inserted=await c.query<Row>(`INSERT INTO gb_wallet.ngn_bank_transfers(tenant_id,user_id,operation_id,request_sha256,bank_code,bank_name,account_number,account_name,amount_kobo,max_fee_kobo)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[a.tenantId,a.userId,intent.operationId,hash,intent.bankCode,intent.bankName,intent.accountNumber,intent.accountName,intent.amountKobo,intent.maxFeeKobo]);
    return {claimed:true,receipt:project(inserted.rows[0]!)};
   });
  },
  async cancelUnadmitted(a:NgnBankActor,id:string){
   if(!ref(id))throw Error('ngn.bank.invalid_claim');
   return withTransaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ngn-bank-owner:'+a.tenantId+':'+a.userId]);
    if(await readRow(c,a,id,true))return false;
    await c.query('INSERT INTO gb_wallet.ngn_bank_cancelled_intents(tenant_id,user_id,operation_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[a.tenantId,a.userId,id]);return true;
   });
  },
  async checked(a:NgnBankActor,id:string){
   await pool.query("UPDATE gb_wallet.ngn_bank_transfers SET last_checked_at=clock_timestamp() WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3 AND state='pending'",[a.tenantId,a.userId,id]);
  },
  async acknowledge(a:NgnBankActor,id:string,providerId:string){
   if(!ref(id)||!/^\d{1,24}$/.test(providerId))throw Error('ngn.bank.invalid_ack');
   const r=await pool.query("UPDATE gb_wallet.ngn_bank_transfers SET provider_id=$4 WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3 AND state='pending' AND (provider_id IS NULL OR provider_id=$4) RETURNING operation_id",[a.tenantId,a.userId,id,providerId]);
   if(!r.rows.length){const current=await read(a,id);if(current?.providerId!==providerId)throw Error('ngn.bank.provider_mismatch');}
  },
  async settle(a:NgnBankActor,id:string,proof:NgnBankProof){
   return withTransaction(pool,async c=>{
    const row=await readRow(c,a,id,true);if(!row)throw Error('ngn.bank.not_found');const original=project(row);
    if(proof.reference!==id||proof.bankCode!==original.bankCode||proof.accountNumber!==original.accountNumber||proof.amountKobo!==original.amountKobo||!/^\d{1,24}$/.test(proof.providerId)||(original.providerId!==null&&original.providerId!==proof.providerId))throw Error('ngn.bank.provider_mismatch');
    if(original.state!=='pending')return original;
    if(proof.state!=='successful'&&proof.state!=='failed')return original;
    if(proof.state==='successful'&&(proof.feeKobo===null||!Number.isSafeInteger(proof.feeKobo)||proof.feeKobo<0||proof.feeKobo>original.maxFeeKobo))throw Error('ngn.bank.fee_review_required');
    const actor={...a,operationId:id},spending=createNgnSpending(pool,c);
    const success=proof.state==='successful';
    if(success)await spending.capture(actor,original.amountKobo+proof.feeKobo!);else await spending.release(actor);
    const updated=await c.query<Row>(`UPDATE gb_wallet.ngn_bank_transfers SET state=$4,actual_fee_kobo=$5,provider_id=$6,resolved_at=clock_timestamp()
      WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3 AND state='pending' RETURNING *`,[a.tenantId,a.userId,id,success?'completed':'failed',success?proof.feeKobo:null,proof.providerId]);
    if(!updated.rows.length)throw Error('ngn.bank.reconciliation_conflict');return project(updated.rows[0]!);
   });
  },
  async recoveryBatch(limit=20){
   const rows=await pool.query<{tenant_id:string;user_id:string;operation_id:string}>(`SELECT tenant_id,user_id,operation_id FROM gb_wallet.ngn_bank_transfers WHERE state='pending' ORDER BY last_checked_at NULLS FIRST,created_at LIMIT $1`,[Math.max(1,Math.min(50,limit))]);
   return rows.rows.map(r=>({tenantId:r.tenant_id,userId:r.user_id,operationId:r.operation_id}));
  }
 };
}
