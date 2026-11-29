import {withTransaction,type Pool} from '@masanawa/postgres';
import {parsePhoneNumberFromString} from 'libphonenumber-js/max';
import type {GbSendActor,GbSendRecipient} from './send_review.js';
const access=`p.tenant_id=$1 AND p.user_id<>$2 AND u.state='active'
 AND NOT EXISTS(SELECT 1 FROM talks.safety_preferences b WHERE b.tenant_id=p.tenant_id AND b.blocked
  AND ((b.viewer_user_id=$2 AND b.subject_user_id=p.user_id) OR (b.subject_user_id=$2 AND b.viewer_user_id=p.user_id)))
 AND NOT EXISTS(SELECT 1 FROM talks.safety_enforcement e WHERE e.tenant_id=p.tenant_id
  AND e.target_kind='profile' AND e.target_id=p.handle AND e.visibility IN ('restricted','blocked'))
 AND NOT EXISTS(SELECT 1 FROM security.platform_account_controls c WHERE c.tenant_id=p.tenant_id AND c.user_id=p.user_id
  AND c.state IN ('restricted','suspended','recovery') AND (c.until_at IS NULL OR c.until_at>clock_timestamp()))`;
type Row={user_id:string;handle:string;display_name:string;avatar_url:string|null};
const identity=(row:Row):GbSendRecipient=>({userId:row.user_id,username:row.handle,
 displayName:row.display_name,avatarUrl:row.avatar_url,active:true});
const selection=`SELECT p.user_id,p.handle,p.display_name,p.avatar_url FROM talks.public_profiles p
 JOIN identity.users u ON u.tenant_id=p.tenant_id AND u.user_id=p.user_id`;
export function recipientSearchTerm(raw:string):{kind:'name'|'username'|'email'|'phone';value:string;localPhone?:string}|null{
 const value=raw.trim();if(value.length<2||value.length>320)return null;
 if(value.includes('@')&&!value.startsWith('@'))return /^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/u.test(value)
  ?{kind:'email',value:value.toLowerCase()}:null;
 if(/^[+\d\s()-]+$/u.test(value)){
  const compact=value.replace(/[\s()-]/gu,'');
  // A Nigerian wallet alias is the ten national digits, without the trunk zero.
  const candidate=/^[1-9]\d{9}$/u.test(compact)?'0'+compact:compact;
  const phone=parsePhoneNumberFromString(candidate.startsWith('00')?'+'+candidate.slice(2):candidate,'NG');
  if(!phone?.isValid())return null;
  return {kind:'phone',value:phone.number,...(phone.country==='NG'?{localPhone:'0'+phone.nationalNumber}:{})};
 }
 const term=value.replace(/^@/u,'').toLowerCase().replace(/\s+/gu,' ');
 if(term.length<2||term.length>80||!/[\p{L}\p{N}]/u.test(term))return null;
 if(value.startsWith('@')&&!/^[a-z0-9_][a-z0-9_.-]{1,39}$/u.test(term))return null;
 return {kind:value.startsWith('@')?'username':'name',value:term};
}
export function createGbRecipientDirectory(pool:Pick<Pool,'query'>){
 return {
  async resolve(actor:GbSendActor,username:string){
   const result=await pool.query<Row>(`${selection} WHERE ${access} AND p.handle=$3 LIMIT 1`,
    [actor.tenantId,actor.userId,username]);
   return result.rows[0]?identity(result.rows[0]):null;
  },
  async recent(actor:GbSendActor){
   // Completed outgoing NGN transfers are the only source of beneficiary history.
   // Re-apply the live recipient access predicate; never return blocked/deleted users.
   const result=await pool.query<Row>(`${selection}
    JOIN (SELECT recipient_id,max(resolved_at) AS last_sent
      FROM gb_wallet.ngn_spends WHERE tenant_id=$1 AND user_id=$2
      AND purpose='send' AND state='completed' AND recipient_id IS NOT NULL
      GROUP BY recipient_id) history ON history.recipient_id=p.user_id
    WHERE ${access}
    ORDER BY history.last_sent DESC NULLS LAST,p.user_id LIMIT 8`,[actor.tenantId,actor.userId]);
   return result.rows.map(identity);
  },
  async search(actor:GbSendActor,query:string){
   const term=recipientSearchTerm(query);if(!term)return [];
   let predicate:string;const values:unknown[]=[actor.tenantId,actor.userId,term.value];
   if(term.kind==='email')predicate=`EXISTS(SELECT 1 FROM security.platform_user_profiles s
    WHERE s.tenant_id=p.tenant_id AND s.user_id=p.user_id AND lower(s.email)=$3)`;
   else if(term.kind==='phone'){
    predicate=`EXISTS(SELECT 1 FROM security.citizenvoice_verified_phones s WHERE s.tenant_id=p.tenant_id
     AND s.user_id=p.user_id AND s.phone=$3)`;
   }else{
    values[2]=term.value.replace(/[\\%_]/gu,'\\$&')+'%';
    if(term.kind==='username')predicate=`lower(p.handle) LIKE $3 ESCAPE '\\'`;
    else {const words=term.value.split(' ');if(words.length>8)return [];values.push(words.map(w=>w.replace(/[\\%_]/gu,'\\$&')));
      predicate=`(lower(p.handle) LIKE $3 ESCAPE '\\' OR NOT EXISTS(SELECT 1 FROM unnest($4::text[]) word WHERE lower(p.display_name) NOT LIKE word||'%' ESCAPE '\\' AND lower(p.display_name) NOT LIKE '% '||word||'%' ESCAPE '\\'))`;
    }
   }
   const result=await pool.query<Row>(`${selection} WHERE ${access} AND (${predicate})
    ORDER BY lower(p.handle),p.user_id LIMIT 8`,values);
   return result.rows.map(identity);
  },
 };
}

/** Preferences are not payment authority. Reapply live eligibility on every read and add. */
export function createCitizenvoiceFavourites(pool:Pool){
 return {
  async list(actor:GbSendActor){
   const result=await pool.query<Row>(`${selection}
    JOIN security.citizenvoice_favourite_recipients f ON f.tenant_id=p.tenant_id AND f.recipient_id=p.user_id AND f.owner_id=$2
    WHERE ${access} ORDER BY f.created_at DESC,p.user_id LIMIT 30`,[actor.tenantId,actor.userId]);
   return result.rows.map(identity);
  },
  async set(actor:GbSendActor,recipientId:string,saved:boolean):Promise<'saved'|'removed'|'unavailable'|'limit'>{
   if(recipientId===actor.userId||!(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/).test(recipientId))return 'unavailable';
   return withTransaction(pool,async c=>{
    const owner=await c.query("SELECT 1 FROM identity.users WHERE tenant_id=$1 AND user_id=$2 AND state='active' FOR UPDATE",[actor.tenantId,actor.userId]);
    if(!owner.rows.length)return 'unavailable';
    if(!saved){
     await c.query('DELETE FROM security.citizenvoice_favourite_recipients WHERE tenant_id=$1 AND owner_id=$2 AND recipient_id=$3',[actor.tenantId,actor.userId,recipientId]);
     return 'removed';
    }
    const allowed=await c.query<Row>(`${selection} WHERE ${access} AND p.user_id=$3 LIMIT 1`,[actor.tenantId,actor.userId,recipientId]);
    if(!allowed.rows.length)return 'unavailable';
    const existing=await c.query('SELECT 1 FROM security.citizenvoice_favourite_recipients WHERE tenant_id=$1 AND owner_id=$2 AND recipient_id=$3',[actor.tenantId,actor.userId,recipientId]);
    if(existing.rows.length)return 'saved';
    const count=await c.query<{total:string}>('SELECT count(*)::text AS total FROM security.citizenvoice_favourite_recipients WHERE tenant_id=$1 AND owner_id=$2',[actor.tenantId,actor.userId]);
    if(Number(count.rows[0]?.total??0)>=30)return 'limit';
    await c.query('INSERT INTO security.citizenvoice_favourite_recipients(tenant_id,owner_id,recipient_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[actor.tenantId,actor.userId,recipientId]);
    return 'saved';
   });
  }
 };
}
