import {createHash} from 'node:crypto';
import type {Pool} from '@masanawa/postgres';
import {createNgnSpending,withTransaction} from '@masanawa/postgres';
import type {BillOrder,BillPorts} from './service.js';
const columns='operation_id,kind,biller_code,item_code,customer_id,amount_kobo,requires_token,state,provider_ref,recharge_token';
function project(r:Record<string,unknown>):BillOrder{
 return {operationId:String(r.operation_id),kind:r.kind as BillOrder['kind'],billerCode:String(r.biller_code),itemCode:String(r.item_code),
  customerId:String(r.customer_id),amountKobo:Number(r.amount_kobo),requiresToken:r.requires_token===true,state:r.state as BillOrder['state'],
  providerRef:typeof r.provider_ref==='string'?r.provider_ref:null,rechargeToken:typeof r.recharge_token==='string'?r.recharge_token:null};
}
export function createBillJournal(pool:Pool):Pick<BillPorts,'read'|'recent'|'admit'|'settle'|'cancelUnadmitted'>&Required<Pick<BillPorts,'refund'>>{
 return {
  async read(a,id){
   const q=await pool.query('SELECT '+columns+' FROM gb_wallet.ngn_bill_orders WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3',[a.tenantId,a.userId,id]);return q.rows[0]?project(q.rows[0]):null;
  },
  async recent(a){
   const q=await pool.query('SELECT '+columns+' FROM gb_wallet.ngn_bill_orders WHERE tenant_id=$1 AND user_id=$2 ORDER BY (state=\'pending\') DESC,created_at DESC LIMIT 30',[a.tenantId,a.userId]);return q.rows.map(project);
  },
  async cancelUnadmitted(a,id){
   return withTransaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ngn-bill:'+JSON.stringify([a.tenantId,a.userId])]);
    const known=await c.query('SELECT 1 FROM gb_wallet.ngn_bill_orders WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3',[a.tenantId,a.userId,id]);
    if(known.rows.length)return false;
    const spend=await c.query('SELECT 1 FROM gb_wallet.ngn_spends WHERE tenant_id=$1 AND operation_id=$2',[a.tenantId,id]);
    if(spend.rows.length)return false;
    await c.query('INSERT INTO gb_wallet.ngn_bill_cancelled_intents(tenant_id,user_id,operation_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[a.tenantId,a.userId,id]);
    return true;
   });
  },
  async admit(a,o,hash){
   return withTransaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ngn-bill:'+JSON.stringify([a.tenantId,a.userId])]);
    const old=await c.query('SELECT request_sha256 FROM gb_wallet.ngn_bill_orders WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3',[a.tenantId,a.userId,o.operationId]);
    if(old.rows.length){if(old.rows[0]?.request_sha256!==hash)throw Error('bill_conflicting_request');return false;}
    const cancelled=await c.query('SELECT 1 FROM gb_wallet.ngn_bill_cancelled_intents WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3',[a.tenantId,a.userId,o.operationId]);
    if(cancelled.rows.length)throw Error('bill_intent_cancelled');
    const pending=await c.query("SELECT 1 FROM gb_wallet.ngn_bill_orders WHERE tenant_id=$1 AND user_id=$2 AND state='pending' LIMIT 1",[a.tenantId,a.userId]);
    if(pending.rows.length)throw Error('bill_original_pending');
    await createNgnSpending(pool,c).reserve({...a,operationId:o.operationId,idempotencyKey:o.operationId,purpose:o.kind,amountKobo:o.amountKobo});
    await c.query('INSERT INTO gb_wallet.ngn_bill_orders(tenant_id,user_id,operation_id,request_sha256,kind,biller_code,item_code,customer_id,amount_kobo,requires_token) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [a.tenantId,a.userId,o.operationId,hash,o.kind,o.billerCode,o.itemCode,o.customerId,o.amountKobo,o.requiresToken]);
    return true;
   });
  },
  async refund(a,o,providerRef){
   await withTransaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ngn-bill:'+JSON.stringify([a.tenantId,a.userId])]);
    const q=await c.query('SELECT '+columns+' FROM gb_wallet.ngn_bill_orders WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3 FOR UPDATE',[a.tenantId,a.userId,o.operationId]);
    if(!q.rows[0])throw Error('bill_not_found');
    const current=project(q.rows[0]);
    if(current.providerRef!==providerRef||current.amountKobo!==o.amountKobo||current.itemCode!==o.itemCode||current.customerId!==o.customerId)throw Error('bill_refund_conflict');
    if(current.state==='refunded')return;
    if(current.state!=='delivered')throw Error('bill_refund_conflict');
    const original=await c.query("SELECT s.amount_kobo,s.captured_kobo,s.state,s.purpose,e.delta_kobo FROM gb_wallet.ngn_spends s JOIN gb_wallet.ngn_spend_entries e ON e.tenant_id=s.tenant_id AND e.operation_id=s.operation_id AND e.account_id=s.user_id WHERE s.tenant_id=$1 AND s.operation_id=$2 AND s.user_id=$3 FOR UPDATE OF s",[a.tenantId,o.operationId,a.userId]);
    const row=original.rows[0];
    if(!row||row.state!=='completed'||row.purpose!==current.kind||Number(row.amount_kobo)!==current.amountKobo||Number(row.captured_kobo)!==current.amountKobo||Number(row.delta_kobo)!==-current.amountKobo)throw Error('bill_refund_original_unverified');
    const refundId='ngnbillrefund_'+o.operationId.slice('ngnbill_'.length);
    const fingerprint=createHash('sha256').update(JSON.stringify([a.tenantId,a.userId,o.operationId,providerRef,current.amountKobo])).digest('hex');
    const account=await c.query('SELECT account_id FROM gb_wallet.ngn_accounts WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE',[a.tenantId,a.userId]);
    if(account.rows.length!==1)throw Error('bill_refund_account_unavailable');
    await c.query("INSERT INTO gb_wallet.ngn_spends(tenant_id,operation_id,user_id,idempotency_key,request_sha256,purpose,amount_kobo,captured_kobo,state,resolved_at) VALUES($1,$2,$3,$2,$4,'bill_refund',$5,$5,'completed',clock_timestamp())",[a.tenantId,refundId,a.userId,fingerprint,current.amountKobo]);
    await c.query("INSERT INTO gb_wallet.ngn_spend_entries(tenant_id,operation_id,account_id,delta_kobo,purpose) VALUES($1,$2,$3,$4,'bill_refund')",[a.tenantId,refundId,a.userId,current.amountKobo]);
    await c.query("UPDATE gb_wallet.ngn_accounts SET balance_kobo=balance_kobo+GREATEST($3::bigint-debt_kobo,0),debt_kobo=GREATEST(debt_kobo-$3::bigint,0),version=version+1 WHERE tenant_id=$1 AND account_id=$2",[a.tenantId,a.userId,current.amountKobo]);
    await c.query('INSERT INTO gb_wallet.ngn_bill_refunds(tenant_id,operation_id,refund_operation_id,user_id,provider_ref,amount_kobo) VALUES($1,$2,$3,$4,$5,$6)',[a.tenantId,o.operationId,refundId,a.userId,providerRef,current.amountKobo]);
    await c.query("UPDATE gb_wallet.ngn_bill_orders SET state='refunded',recharge_token=NULL WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3",[a.tenantId,a.userId,o.operationId]);
   });
  },
  async settle(a,o,outcome){
   await withTransaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ngn-bill:'+JSON.stringify([a.tenantId,a.userId])]);
    const q=await c.query('SELECT '+columns+' FROM gb_wallet.ngn_bill_orders WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3 FOR UPDATE',[a.tenantId,a.userId,o.operationId]);
    if(!q.rows[0])throw Error('bill_not_found');
    const current=project(q.rows[0]);
    if(current.kind!==o.kind||current.amountKobo!==o.amountKobo||current.customerId!==o.customerId||current.billerCode!==o.billerCode||current.itemCode!==o.itemCode||current.requiresToken!==o.requiresToken)throw Error('bill_conflicting_request');
    if(current.state!=='pending'){if(current.state!==outcome.state)throw Error('bill_settlement_conflict');return;}
    const wallet=createNgnSpending(pool,c),actor={...a,operationId:o.operationId};
    if(outcome.state==='delivered')await wallet.capture(actor,o.amountKobo);else await wallet.release(actor);
    await c.query('UPDATE gb_wallet.ngn_bill_orders SET state=$4,provider_ref=$5,recharge_token=$6,resolved_at=clock_timestamp() WHERE tenant_id=$1 AND user_id=$2 AND operation_id=$3',
     [a.tenantId,a.userId,o.operationId,outcome.state,outcome.providerRef,outcome.rechargeToken]);
   });
  }
 };
}
