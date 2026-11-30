import type {Pool} from '@masanawa/postgres';
type Env=Readonly<Record<string,string|undefined>>;
const scopeNames=['PILOT','CIVIC','FORUM','WALLET','BILLS','DIGEST','PARTICIPATION','FORUM_REPLY','NARRATION'] as const;
const allow=(env:Env,scope:string,channel:string)=>(env['MASANAWA_CITIZENVOICE_WHATSAPP_'+scope+'_CHANNELS']??'').split(',').map(x=>x.trim()).includes(channel);
const count=(v:unknown)=>Number.isSafeInteger(Number(v))?Math.max(0,Number(v)):0;
/** Owner-only operational projection. No message bodies, customer identifiers,
 * credentials, raw provider exceptions or automatic retries are returned. */
export async function readWhatsAppOperationalHealth(pool:Pick<Pool,'query'>,tenant:string,channel:string,env:Env){
 const result=await pool.query(`SELECT c.state,c.enabled,a.number_purpose,a.reply_mode,a.role_level,a.text_replies,a.voice_replies,a.transcribe_voice,a.remember_context,
   c.last_connected_at,c.last_message_at,
   (c.lease_expires_at>clock_timestamp()) AS lease_live,
   (SELECT count(*)::int FROM security.whatsapp_threads t WHERE t.tenant_id=c.tenant_id AND t.channel_id=c.channel_id AND t.mode='human') AS human_threads,
   (SELECT count(*)::int FROM security.whatsapp_jobs j WHERE j.tenant_id=c.tenant_id AND j.channel_id=c.channel_id AND j.state='claimed') AS claimed_jobs,
   (SELECT count(*)::int FROM security.whatsapp_jobs j WHERE j.tenant_id=c.tenant_id AND j.channel_id=c.channel_id AND j.state='claimed' AND j.claimed_at<clock_timestamp()-interval '5 minutes') AS stale_claims,
   (SELECT count(*)::int FROM security.whatsapp_jobs j WHERE j.tenant_id=c.tenant_id AND j.channel_id=c.channel_id AND j.state='completed' AND j.kind='reply' AND j.last_error_code IN ('live_quota','live_auth','live_invalid','live_unavailable') AND j.created_at>=clock_timestamp()-interval '24 hours') AS recent_voice_fallbacks,
   (SELECT count(*)::int FROM security.whatsapp_jobs j WHERE j.tenant_id=c.tenant_id AND j.channel_id=c.channel_id AND j.state='uncertain') AS uncertain_jobs,
   (SELECT count(*)::int FROM security.whatsapp_messages m WHERE m.tenant_id=c.tenant_id AND m.channel_id=c.channel_id AND m.direction='outbound' AND m.delivery_state='uncertain') AS uncertain_messages,
   (SELECT count(*)::int FROM security.whatsapp_purchase_approvals p JOIN security.whatsapp_threads t ON t.tenant_id=p.tenant_id AND t.thread_id=p.thread_id WHERE p.tenant_id=c.tenant_id AND t.channel_id=c.channel_id AND p.state='requested') AS requested_purchases
   FROM security.whatsapp_channels c JOIN security.whatsapp_assistants a USING(tenant_id,channel_id)
   WHERE c.tenant_id=$1 AND c.channel_id=$2`,[tenant,channel]);
 const r=result.rows[0];if(!r)return null;
 const dedicated=r.number_purpose==='service',pilot=dedicated&&allow(env,'PILOT',channel);
 const scopes=Object.fromEntries(scopeNames.map(scope=>[scope,pilot&&allow(env,scope,channel)]));
 const warnings:string[]=[];
 if(r.enabled!==true||r.reply_mode==='manual')warnings.push('assistant_paused');
 if(r.state!=='connected')warnings.push('channel_not_connected');
 if(r.state==='connected'&&r.lease_live!==true)warnings.push('linked_session_lease_not_live');
 if(count(r.stale_claims))warnings.push('stale_job_claims');
 if(count(r.uncertain_jobs)||count(r.uncertain_messages))warnings.push('manual_delivery_reconciliation_required');
 if(count(r.requested_purchases))warnings.push('original_purchase_status_review_required');
 if(count(r.recent_voice_fallbacks))warnings.push('voice_provider_degraded');
 return {state:String(r.state),enabled:r.enabled===true,replyMode:String(r.reply_mode),numberPurpose:String(r.number_purpose),
  roleLevel:count(r.role_level),textReplies:r.text_replies===true,voiceReplies:r.voice_replies===true,transcribeVoice:r.transcribe_voice===true,
  rememberContext:r.remember_context===true,leaseLive:r.lease_live===true,lastConnectedAt:r.last_connected_at??null,lastMessageAt:r.last_message_at??null,
  humanThreads:count(r.human_threads),claimedJobs:count(r.claimed_jobs),staleClaims:count(r.stale_claims),recentVoiceFallbacks:count(r.recent_voice_fallbacks),
  uncertainMessages:count(r.uncertain_messages),requestedPurchases:count(r.requested_purchases),scopes,warnings,
  qualification:'configuration_only_not_provider_acceptance'};
}
