import type {Pool} from '@masanawa/postgres';
import {createNgnSpending,withTransaction} from '@masanawa/postgres';
import type {BillOrder,BillPorts} from './service.js';
const columns='operation_id,kind,biller_code,item_code,customer_id,amount_kobo,requires_token,state,provider_ref,recharge_token';
function project(r:Record<string,unknown>):BillOrder{
 return {operationId:String(r.operation_id),kind:r.kind as BillOrder['kind'],billerCode:String(r.biller_code),itemCode:String(r.item_code),
  customerId:String(r.customer_id),amountKobo:Number(r.amount_kobo),requiresToken:r.requires_token===true,state:r.state as BillOrder['state'],
  providerRef:typeof r.provider_ref==='string'?r.provider_ref:null,rechargeToken:typeof r.recharge_token==='string'?r.recharge_token:null};
}
export function createBillJournal(pool:Pool):Pick<BillPorts,'read'|'recent'|'admit'|'settle'|'cancelUnadmitted'>{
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
