import {PLATFORM_CONTRIBUTORS,platformContributorById,publicContributorIdentity} from "@masanawa/agents";
import type {Pool} from "../pool.js";
import {withTransaction} from "../transaction.js";

export class AiEditorialConflict extends Error {
 constructor(){super("ai_editorial_revision_or_source_changed");}
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash=/^[a-f0-9]{64}$/;
const eligible=`p.state='published' AND p.author_type='publisher' AND pub.state='approved'
 AND pub.rights_until>statement_timestamp()
 AND a.original_published_at BETWEEN statement_timestamp()-interval '7 days' AND statement_timestamp()+interval '5 minutes'
 AND (cardinality(a.states)>0 OR a.nationwide)`;
const joins=`JOIN feed.news_articles a ON a.tenant_id=e.tenant_id AND a.post_id=e.post_id AND a.content_hash=e.content_hash
 JOIN feed.posts p ON p.tenant_id=a.tenant_id AND p.id=a.post_id
 JOIN feed.news_publishers pub ON pub.tenant_id=a.tenant_id AND pub.publisher_id=a.publisher_id`;
export function createAiEditorialRepository(pool:Pool){
 return {
 async assess(tenant:string){
  // Durable dedupe by canonical source revision. No model call or human metrics.
  return withTransaction(pool,async client=>{
   const policy=await client.query("SELECT enabled FROM feed.ai_editorial_policy WHERE tenant_id=$1 AND enabled FOR SHARE",[tenant]);
   if(!policy.rows.length)return 0;
   await client.query(`INSERT INTO feed.ai_contributor_versions(tenant_id,contributor_id,identity_version,definition)
    SELECT $1,r.id,r.version,r.definition FROM jsonb_to_recordset($2::jsonb) AS r(id text,version integer,definition jsonb)
    ON CONFLICT DO NOTHING`,[tenant,JSON.stringify(PLATFORM_CONTRIBUTORS.map(i=>({id:i.id,version:i.identityVersion,definition:i})))]);
   const r=await client.query(`INSERT INTO feed.ai_editorial_assessments(tenant_id,post_id,content_hash,source_url)
    SELECT a.tenant_id,a.post_id,a.content_hash,a.source_url FROM feed.news_articles a
    JOIN feed.posts p ON p.tenant_id=a.tenant_id AND p.id=a.post_id
    JOIN feed.news_publishers pub ON pub.tenant_id=a.tenant_id AND pub.publisher_id=a.publisher_id
    WHERE a.tenant_id=$1 AND ${eligible} AND a.content_hash ~ '^[a-f0-9]{64}$'
    AND NOT EXISTS(SELECT 1 FROM feed.ai_editorial_assessments old WHERE old.tenant_id=a.tenant_id AND old.post_id=a.post_id AND old.content_hash=a.content_hash)
    ORDER BY a.imported_at,a.post_id LIMIT 30 ON CONFLICT DO NOTHING`,[tenant]);
   return r.rowCount??0;
  });
 },
 async policy(tenant:string){
  return (await pool.query("SELECT enabled,revision FROM feed.ai_editorial_policy WHERE tenant_id=$1",[tenant])).rows[0]??{enabled:false,revision:0};
 },
 async setPolicy(tenant:string,actor:string,enabled:boolean,revision:number){
  const r=revision===0?await pool.query(`INSERT INTO feed.ai_editorial_policy(tenant_id,enabled,updated_by)
   VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING enabled,revision`,[tenant,enabled,actor]):
   await pool.query(`UPDATE feed.ai_editorial_policy SET enabled=$2,updated_by=$3,updated_at=clock_timestamp(),revision=revision+1
   WHERE tenant_id=$1 AND revision=$4 RETURNING enabled,revision`,[tenant,enabled,actor,revision]);
  if(!r.rows[0])throw new AiEditorialConflict();return r.rows[0];
 },
 async queue(tenant:string){
  const r=await pool.query(`SELECT e.post_id::text AS "postId",e.content_hash AS "contentHash",e.state,e.revision,e.body,
   e.contributor_id AS "contributorId",e.source_url AS "sourceUrl",a.headline,a.summary,a.category,
   e.updated_at AS "updatedAt" FROM feed.ai_editorial_assessments e ${joins}
   WHERE e.tenant_id=$1 AND ${eligible} ORDER BY CASE e.state WHEN 'pending' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,e.created_at DESC LIMIT 80`,[tenant]);
  return r.rows;
 },
 async review(tenant:string,actor:string,v:{postId:string;contentHash:string;revision:number;action:"draft"|"abstain"|"publish"|"withdraw";reason:string;contributorId?:string;body?:string}){
  if(!uuid.test(v.postId)||!hash.test(v.contentHash)||!Number.isSafeInteger(v.revision)||v.revision<1||
    !["draft","abstain","publish","withdraw"].includes(v.action)||typeof v.reason!=="string"||v.reason.trim().length<5||v.reason.length>500)throw new AiEditorialConflict();
  const identity=v.action==="draft"&&v.contributorId?platformContributorById(v.contributorId):null;
  if(v.action==="draft"&&(!identity||typeof v.body!=="string"||v.body.trim().length<10||v.body.length>1200))throw new AiEditorialConflict();
  return withTransaction(pool,async client=>{
   const current=await client.query(`SELECT e.state,e.body,e.contributor_id FROM feed.ai_editorial_assessments e ${joins}
    WHERE e.tenant_id=$1 AND e.post_id=$2::uuid AND e.content_hash=$3 AND e.revision=$4
    AND ${eligible} FOR UPDATE OF e`,[tenant,v.postId,v.contentHash,v.revision]);
   // Withdrawal is still available even if the source is now suspended or revised.
   const row=v.action==="withdraw"?(await client.query(`SELECT state FROM feed.ai_editorial_assessments
    WHERE tenant_id=$1 AND post_id=$2::uuid AND content_hash=$3 AND revision=$4 FOR UPDATE`,[tenant,v.postId,v.contentHash,v.revision])).rows[0]:current.rows[0];
   if(!row)throw new AiEditorialConflict();
   if(v.action!=="withdraw"){
    const p=await client.query("SELECT enabled FROM feed.ai_editorial_policy WHERE tenant_id=$1 AND enabled FOR SHARE",[tenant]);
    if(!p.rows.length)throw new AiEditorialConflict();
   }
   const allowed=v.action==="draft"?["pending","draft"]:v.action==="abstain"?["pending","draft"]:v.action==="publish"?["draft"]:["published","draft"];
   if(!allowed.includes(row.state))throw new AiEditorialConflict();
   const next={draft:"draft",abstain:"abstained",publish:"published",withdraw:"withdrawn"}[v.action];
   const r=await client.query(`UPDATE feed.ai_editorial_assessments SET state=$5,revision=revision+1,updated_at=clock_timestamp(),
    contributor_id=CASE WHEN $5='draft' THEN $6 ELSE contributor_id END,
    identity_version=CASE WHEN $5='draft' THEN $7 ELSE identity_version END,
    body=CASE WHEN $5='draft' THEN $8 ELSE body END,
    published_at=CASE WHEN $5='published' THEN clock_timestamp() ELSE published_at END
    WHERE tenant_id=$1 AND post_id=$2::uuid AND content_hash=$3 AND revision=$4 RETURNING state,revision`,
    [tenant,v.postId,v.contentHash,v.revision,next,identity?.id??null,identity?.identityVersion??null,v.body?.trim()??null]);
   const result=r.rows[0];if(!result)throw new AiEditorialConflict();
   await client.query(`INSERT INTO feed.ai_editorial_review_events(tenant_id,post_id,content_hash,revision,actor_id,action,reason)
    VALUES($1,$2::uuid,$3,$4,$5,$6,$7)`,[tenant,v.postId,v.contentHash,result.revision,actor,v.action,v.reason.trim()]);
   return result;
  });
 },
 async read(tenant:string,postId:string){
  if(!uuid.test(postId))return null;
  const r=await pool.query(`SELECT e.body,e.source_url AS "sourceUrl",e.contributor_id AS "contributorId",e.identity_version AS "identityVersion",e.published_at AS "publishedAt"
   FROM feed.ai_editorial_assessments e ${joins} JOIN feed.ai_editorial_policy policy ON policy.tenant_id=e.tenant_id AND policy.enabled
   WHERE e.tenant_id=$1 AND e.post_id=$2::uuid AND e.state='published' AND ${eligible} LIMIT 1`,[tenant,postId]);
  const row=r.rows[0];if(!row)return null;
  const i=platformContributorById(String(row.contributorId));
  if(!i||i.identityVersion!==row.identityVersion)return null;
  return {kind:"ai-editorial-context",contributor:publicContributorIdentity(i),body:String(row.body),sourceUrl:String(row.sourceUrl),publishedAt:row.publishedAt};
 }
 };
}
