import Fastify from 'fastify';
import {createHash} from 'node:crypto';
import {describe,expect,it,vi} from 'vitest';
import {registerWhatsAppDataRoutes} from './whatsapp_data.js';

describe('WhatsApp Buy Data Gateway authority',()=>{
  it('refuses catalogue and wallet debit for an unlinked or unauthorized conversation before touching providers',async()=>{
    const approved=vi.fn(async()=>[]),liveItems=vi.fn(async()=>[]),pay=vi.fn();
    const pool={query:vi.fn(async()=>({rows:[]}))};
    const app=Fastify();
    try{
      registerWhatsAppDataRoutes(app,{pool:pool as never,
        authorize:async()=>({tenantId:'tenant_1',userId:'user_1'}),beforeWrite:async()=>undefined,
        catalogue:{authorize:async()=>({tenantId:'tenant_1',userId:'user_1'}),approved,liveItems},
        purchases:{authorize:async()=>({tenantId:'tenant_1',userId:'user_1'}),service:{pay} as never}});
      const threadId='6c7eb432-2250-4d76-8ae4-17a41bbc92ca';
      const catalog=await app.inject({method:'GET',url:`/v1/whatsapp/link/data/bundles?threadId=${threadId}`});
      expect(catalog.statusCode).toBe(403);
      const recent=await app.inject({method:'GET',url:`/v1/whatsapp/link/data/recent?threadId=${threadId}`});
      expect(recent.statusCode).toBe(403);
      const buy=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/buy',payload:{
        threadId,bundleId:'MTN:DATA',version:'v1',recipientPhone:'08012345678',
        idempotencyKey:'wa_abc123456789012345',reviewedCostKobo:100000}});
      expect(buy.statusCode).toBe(403);
      const resume=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/resume',payload:{threadId,idempotencyKey:'wa_abc123456789012345',reviewedCostKobo:100000,confirmed:true}});
      expect(resume.statusCode).toBe(403);
      expect(pay).not.toHaveBeenCalled();expect(approved).not.toHaveBeenCalled();expect(liveItems).not.toHaveBeenCalled();
    }finally{await app.close();}
  });
  it('recovers only the exact account-scoped canonical intent and never dispatches a replacement payment',async()=>{
    const threadId='6c7eb432-2250-4d76-8ae4-17a41bbc92ca',key='wa_approved_1234567890123456';
    const actor={tenantId:'tenant_1',userId:'user_1'};
    const operationId='ngndata_'+createHash('sha256').update(JSON.stringify([actor.tenantId,actor.userId,key])).digest('hex').slice(0,48);
    const canonical={operationId,userId:actor.userId,bundleId:'MTN:DATA',version:'v1',phone:'+2348012345678',
      amountNgn:'100.00',costKobo:10000,state:'delivered' as const};
    let record={operation_id:null as string|null,reviewed_cost_kobo:10000,bundle_id:'MTN:DATA',version:'v1',recipient_phone:'08012345678'};
    const pay=vi.fn(),read=vi.fn(async()=>canonical);
    const query=vi.fn(async(sql:string)=>{
      if(sql.includes('SELECT t.thread_id FROM security.whatsapp_account_links'))return {rows:[{thread_id:threadId}]};
      if(sql.includes('SELECT operation_id,reviewed_cost_kobo'))return {rows:[record]};
      return {rows:[]};
    });
    const app=Fastify();
    try{
      registerWhatsAppDataRoutes(app,{pool:{query} as never,authorize:async()=>actor,beforeWrite:async()=>undefined,
        catalogue:{authorize:async()=>actor,approved:async()=>[],liveItems:async()=>[]},
        purchases:{authorize:async()=>actor,service:{read,pay} as never}});
      const url='/v1/whatsapp/link/data/status?threadId='+threadId+'&idempotencyKey='+key;
      const recovered=await app.inject({method:'GET',url});
      expect(recovered.statusCode).toBe(200);
      expect(recovered.json()).toMatchObject({operationId,state:'delivered',costKobo:10000});
      expect(read).toHaveBeenCalledWith(actor,operationId);
      const receipts=query.mock.calls.filter(c=>c[0].includes('INSERT INTO security.whatsapp_messages')).length;
      for(const mismatch of [{operation_id:'ngndata_wrong'},{reviewed_cost_kobo:12000},{version:'v2'},{recipient_phone:'08098765432'},{bundle_id:'GLO:DATA'}]){
        record={operation_id:null,reviewed_cost_kobo:10000,bundle_id:'MTN:DATA',version:'v1',recipient_phone:'08012345678',...mismatch};
        const refused=await app.inject({method:'GET',url});
        expect(refused.statusCode).toBe(409);
        expect(refused.json()).toMatchObject({error:'purchase_conflict'});
      }
      expect(query.mock.calls.filter(c=>c[0].includes('INSERT INTO security.whatsapp_messages'))).toHaveLength(receipts);
      expect(pay).not.toHaveBeenCalled();
    }finally{await app.close();}
  });
  it('allows the owner to inspect revoked-conversation originals but fences unadmitted cancellation',async()=>{
    const threadId='6c7eb432-2250-4d76-8ae4-17a41bbc92ca',idempotencyKey='wa_cancelled_1234567890123456',a={tenantId:'tenant_1',userId:'user_1'};
    const operationId='ngndata_'+createHash('sha256').update(JSON.stringify([a.tenantId,a.userId,idempotencyKey])).digest('hex').slice(0,48);
    let state='requested',admitted=false;const pay=vi.fn();
    const query=vi.fn(async(sql:string,params:unknown[]=[])=>{
      if(sql.includes('SELECT t.thread_id FROM security.whatsapp_account_links'))return {rows:[]};
      if(sql.includes('SELECT thread_id AS "threadId"')){expect(params).toEqual([a.tenantId,a.userId]);return {rows:[{threadId,idempotencyKey,state}]};}
      if(sql.includes('SELECT state,operation_id FROM security.whatsapp_purchase_approvals')){expect(params).toEqual([a.tenantId,a.userId,threadId,idempotencyKey]);return {rows:[{state,operation_id:null}]};}
      if(sql.includes('SELECT 1 FROM gb_wallet.ngn_spends')){expect(params).toEqual([a.tenantId,operationId]);return {rows:admitted?[{}]:[]};}
      if(sql.includes("SET state='cancelled'"))state='cancelled';
      if(sql.includes('SELECT operation_id,reviewed_cost_kobo'))return {rows:[{operation_id:null,reviewed_cost_kobo:10000,bundle_id:'MTN:DATA',version:'v1',recipient_phone:'+2348012345678',state}]};
      return {rows:[]};
    });
    const app=Fastify();
    try{
      registerWhatsAppDataRoutes(app,{pool:{query,connect:async()=>({query,release:()=>undefined})} as never,
        authorize:async()=>a,beforeWrite:async()=>undefined,catalogue:{authorize:async()=>a,approved:async()=>[],liveItems:async()=>[]},
        purchases:{authorize:async()=>a,service:{read:async()=>null,pay,admit:async()=>false} as never}});
      const recent=await app.inject({method:'GET',url:'/v1/whatsapp/link/data/account-recent'});
      expect(recent.json()).toEqual({purchases:[{threadId,idempotencyKey,state:'requested'}]});
      const cancel=()=>app.inject({method:'POST',url:'/v1/whatsapp/link/data/cancel-unadmitted',payload:{threadId,idempotencyKey,confirmed:true}});
      admitted=true;expect((await cancel()).statusCode).toBe(409);
      expect(query.mock.calls.some(([sql])=>sql.includes('INSERT INTO gb_wallet.ngn_data_cancelled_intents'))).toBe(false);
      admitted=false;expect((await cancel()).json()).toEqual({state:'cancelled',operationId:null,idempotencyKey});
      expect((await cancel()).json()).toEqual({state:'cancelled',operationId:null,idempotencyKey});
      const status=await app.inject({method:'GET',url:'/v1/whatsapp/link/data/status?threadId='+threadId+'&idempotencyKey='+idempotencyKey});
      expect(status.json()).toMatchObject({state:'cancelled',operationId:null,costKobo:10000});
      expect(query.mock.calls.some(([sql,params])=>sql.includes('pg_advisory_xact_lock')&&params?.[0]==='ngn-spend:'+a.tenantId+':'+operationId)).toBe(true);
      expect(query.mock.calls.filter(([sql])=>sql.includes('INSERT INTO gb_wallet.ngn_data_cancelled_intents'))).toHaveLength(1);
      expect(pay).not.toHaveBeenCalled();
    }finally{await app.close();}
  });
  it('blocks a replacement purchase across linked conversations before touching canonical purchase services',async()=>{
    const threadId='6c7eb432-2250-4d76-8ae4-17a41bbc92ca';
    const actor={tenantId:'tenant_1',userId:'user_1'};
    const pay=vi.fn(),read=vi.fn(),approved=vi.fn();
    const query=vi.fn(async(sql:string,parameters:unknown[]=[])=>{
      if(sql.includes('SELECT t.thread_id FROM security.whatsapp_account_links'))return {rows:[{thread_id:threadId}]};
      if(sql.includes("state IN ('requested','pending') LIMIT 1")){
        expect(parameters).toEqual([actor.tenantId,actor.userId]);return {rows:[{}]};
      }
      return {rows:[]};
    });
    const app=Fastify();
    try{
      registerWhatsAppDataRoutes(app,{pool:{query,connect:async()=>({query,release:()=>undefined})} as never,
        authorize:async()=>actor,beforeWrite:async()=>undefined,
        catalogue:{authorize:async()=>actor,approved,liveItems:async()=>[]},
        purchases:{authorize:async()=>actor,service:{pay,read,approved} as never}});
      const buy=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/buy',payload:{
        threadId,bundleId:'MTN:DATA',version:'v1',recipientPhone:'08012345678',
        idempotencyKey:'wa_replacement_1234567890',reviewedCostKobo:10000}});
      expect(buy.statusCode).toBe(409);
      expect(buy.json()).toEqual({error:'whatsapp_purchase_unresolved'});
      expect(query.mock.calls.some(c=>c[0].includes('INSERT INTO security.whatsapp_purchase_approvals'))).toBe(false);
      expect(query.mock.calls.some(c=>c[0].includes('pg_advisory_xact_lock'))).toBe(true);
      const recent=await app.inject({method:'GET',url:'/v1/whatsapp/link/data/recent?threadId='+threadId});
      expect(recent.json()).toMatchObject({purchases:[],accountHasUnresolved:true});
      expect(pay).not.toHaveBeenCalled();expect(read).not.toHaveBeenCalled();expect(approved).not.toHaveBeenCalled();
    }finally{await app.close();}
  });
  it('debits only after signed-in approval and does not resend the same provider purchase on retry',async()=>{
    const threadId='6c7eb432-2250-4d76-8ae4-17a41bbc92ca',key='wa_approved_1234567890123456';
    const bundle={version:'v1',country:'NG' as const,network:'MTN' as const,billerCode:'MTN',itemCode:'DATA',allowanceGb:1,
      validityDays:30,providerAmount:'100.00',evidenceRef:'operator-approved',reviewedBy:'admin',
      reviewedAt:'2025-01-01T00:00:00Z',expiresAt:'2030-01-01T00:00:00Z',enabled:true};
    const current={billerCode:'MTN',itemCode:'DATA',name:'Data',amount:'100.00',currency:'NGN' as const,labelName:null};
    const rows=new Map<string,Record<string,unknown>>();
    let order:{operationId:string;userId:string;bundleId:string;version:string;phone:string;amountNgn:string;costKobo:number;state:'pending'|'delivered'|'failed'}|null=null;
    const query=vi.fn(async(sql:string,parameters:unknown[]=[])=>{
      if(sql.includes('SELECT t.thread_id FROM security.whatsapp_account_links'))return {rows:[{thread_id:threadId}]};
      if(sql.includes('SELECT bundle_id,version,recipient_phone,reviewed_cost_kobo::int'))return {rows:rows.has(String(parameters[2]))?[rows.get(String(parameters[2]))]:[]};
      if(sql.includes('SELECT bundle_id,version,recipient_phone,reviewed_cost_kobo,state,operation_id'))return {rows:[{bundle_id:'MTN:DATA',version:'v1',recipient_phone:'08012345678',reviewed_cost_kobo:10000,state:'requested',operation_id:null}]};
      if(sql.includes('SELECT coalesce(sum(reviewed_cost_kobo)'))return {rows:[{total:'0'}]};
      if(sql.includes('INSERT INTO security.whatsapp_purchase_approvals')){
        rows.set(String(parameters[3]),{bundle_id:parameters[4],version:parameters[5],recipient_phone:parameters[6],cost:parameters[7],thread_id:parameters[2]});
      }
      return {rows:[]};
    });
    const pool={query,connect:async()=>({query,release:()=>undefined})};
    const pay=vi.fn(async()=>({reference:order?.operationId??'',providerReference:'FW123',status:'successful' as const,
      amount:'100.00',currency:'NGN' as const,customerId:'+2348012345678',product:'data',itemCode:'DATA',productName:'MTN',extra:null}));
    const status=vi.fn(async()=>pay.mock.results[0]?.value??null);
    const app=Fastify();
    try{
      registerWhatsAppDataRoutes(app,{pool:pool as never,
        authorize:async()=>({tenantId:'tenant_1',userId:'user_1'}),beforeWrite:async()=>undefined,
        catalogue:{authorize:async()=>({tenantId:'tenant_1',userId:'user_1'}),approved:async()=>[bundle],liveItems:async()=>[current]},
        purchases:{authorize:async()=>({tenantId:'tenant_1',userId:'user_1'}),service:{
          approved:async()=>[bundle],liveItems:async()=>[current],reserve:async()=>undefined,capture:async()=>undefined,
          release:async()=>undefined,claim:async()=>true,read:async()=>order,
          admit:async(_actor:unknown,entry:typeof order)=>{order=entry;return true;},
          resolve:async(_actor:unknown,_id:string,next:'delivered'|'failed')=>{if(order)order.state=next;},pay,status,
        } as never}});
      const body={threadId,bundleId:'MTN:DATA',version:'v1',recipientPhone:'08012345678',idempotencyKey:key,reviewedCostKobo:10000};
      const first=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/buy',payload:body});
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({state:'delivered',currency:'NGN'});
      const retry=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/buy',payload:body});
      expect(retry.statusCode).toBe(200);
      const resumeBody={threadId,idempotencyKey:key,reviewedCostKobo:10000,confirmed:true};
      const changed=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/resume',payload:{...resumeBody,reviewedCostKobo:12000}});
      expect(changed.statusCode).toBe(409);
      const unconfirmed=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/resume',payload:{...resumeBody,confirmed:false}});
      expect(unconfirmed.statusCode).toBe(400);
      const resumed=await app.inject({method:'POST',url:'/v1/whatsapp/link/data/resume',payload:resumeBody});
      expect(resumed.statusCode).toBe(200);
      expect(resumed.json()).toMatchObject({state:'delivered'});
      expect(pay).toHaveBeenCalledTimes(1);
      expect(query.mock.calls.filter(c=>c[0].includes('INSERT INTO security.whatsapp_purchase_approvals'))).toHaveLength(1);
      expect(query.mock.calls.some(c=>c[0].includes('INSERT INTO security.whatsapp_messages'))).toBe(true);
    }finally{await app.close();}
  });
});
