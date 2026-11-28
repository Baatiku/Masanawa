import {PLATFORM_CONTRIBUTORS,platformContributorById,publicContributorIdentity,contributorInstructions,type ContributorTopic} from "@masanawa/agents";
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
// Conservative initial scope; uncertain and sensitive source categories do
// not enter the paid generation path. All actual drafts require review.
const draftEligible=`a.category IN ('education','infrastructure','agriculture','environment','public-services')
 AND (a.headline || ' ' || a.summary) !~* '\\m(election|elections|electoral|campaign|candidate|candidates|party|parties|vote|voter|ballot|politician|political|attack|attacks|killed|kidnap|terror|violence|religious|ethnic|zabe|zaben|jamiyyar|kisan|harin)\\M'`;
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
   const r=await client.query(`INSERT INTO feed.ai_editorial_assessments(tenant_id,post_id,content_hash,source_url,state)
    SELECT a.tenant_id,a.post_id,a.content_hash,a.source_url,CASE WHEN ${draftEligible} THEN 'pending' ELSE 'abstained' END FROM feed.news_articles a
    JOIN feed.posts p ON p.tenant_id=a.tenant_id AND p.id=a.post_id
    JOIN feed.news_publishers pub ON pub.tenant_id=a.tenant_id AND pub.publisher_id=a.publisher_id
    WHERE a.tenant_id=$1 AND ${eligible} AND a.content_hash ~ '^[a-f0-9]{64}$'
    AND NOT EXISTS(SELECT 1 FROM feed.ai_editorial_assessments old WHERE old.tenant_id=a.tenant_id AND old.post_id=a.post_id AND old.content_hash=a.content_hash)
    ORDER BY a.imported_at,a.post_id LIMIT 30 ON CONFLICT DO NOTHING`,[tenant]);
   return r.rowCount??0;
  });
 },
 async generateOne(tenant:string,model:string,generate:(input:{system:string;source:string})=>Promise<string|null>){
  // One bounded attempt per source revision, serialized admission per tenant.
  // The provider is never called under a database lock or using customer keys.
  const claim=await withTransaction(pool,async client=>{
   const policy=await client.query("SELECT enabled FROM feed.ai_editorial_policy WHERE tenant_id=$1 AND enabled FOR UPDATE",[tenant]);
   if(!policy.rows.length)return null;
   await client.query(`UPDATE feed.ai_editorial_generation_attempts SET state='failed',finished_at=clock_timestamp()
    WHERE tenant_id=$1 AND state='reserved' AND created_at<statement_timestamp()-interval '5 minutes'`,[tenant]);
   const budget=await client.query("SELECT count(*)::int AS used FROM feed.ai_editorial_generation_attempts WHERE tenant_id=$1 AND created_at>=statement_timestamp()-interval '24 hours'",[tenant]);
   if(Number(budget.rows[0]?.used??20)>=20)return null;
   const r=await client.query(`SELECT e.post_id::text AS "postId",e.content_hash AS "contentHash",e.revision,a.headline,a.summary,a.category,a.source_url AS "sourceUrl"
    FROM feed.ai_editorial_assessments e ${joins}
    WHERE e.tenant_id=$1 AND e.state='pending' AND ${eligible}
    AND ${draftEligible}
    AND NOT EXISTS(SELECT 1 FROM feed.ai_editorial_generation_attempts g WHERE g.tenant_id=e.tenant_id AND g.post_id=e.post_id AND g.content_hash=e.content_hash)
    ORDER BY e.created_at,e.post_id LIMIT 1 FOR UPDATE OF e SKIP LOCKED`,[tenant]);
   const row=r.rows[0];if(!row)return null;
   const topic:ContributorTopic=row.category==="education"?"education":row.category==="infrastructure"?"infrastructure":row.category==="agriculture"?"agriculture":row.category==="environment"?"environment":"public-services";
   const roster=PLATFORM_CONTRIBUTORS.filter(i=>i.specialty===topic);
   const identity=roster[Number.parseInt(String(row.contentHash).slice(0,8),16)%roster.length];
   if(!identity)throw Error("ai_editorial_identity_unavailable");
   const inserted=await client.query(`INSERT INTO feed.ai_editorial_generation_attempts(tenant_id,post_id,content_hash,contributor_id,identity_version,model)
    VALUES($1,$2::uuid,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING post_id`,[tenant,row.postId,row.contentHash,identity.id,identity.identityVersion,model]);
   return inserted.rows.length?{postId:String(row.postId),contentHash:String(row.contentHash),revision:Number(row.revision),
    identity,headline:String(row.headline),summary:String(row.summary),sourceUrl:String(row.sourceUrl)}:null;
  });
  if(!claim)return "idle";
  let body:string|null=null,failed=false;
  try{
   const result=await generate({system:[...contributorInstructions(claim.identity.id,"news-context"),
    "Write a single neutral explanatory context note about the supplied public-service topic, not a citizen comment, sentiment or endorsement. Never address parties, elections, candidates, political advocacy, ethnic/religious disputes, casualties, violence or personal allegations. If the topic is sensitive, or there is insufficient reliable information to add a useful educational explanation, output exactly ABSTAIN. Do not assert that the source proves a fact beyond the supplied excerpt. Use at most 1200 characters. No markup, links or invented references. Output only the note or ABSTAIN."].join("\n"),
    source:JSON.stringify({headline:claim.headline.slice(0,300),summary:claim.summary.slice(0,800),source:claim.sourceUrl})});
   if(result!==null&&result.trim()!=="ABSTAIN"){
    const value=result.trim();
    if(value.length<10||value.length>1200||/[<>]/.test(value)||/https?:\/\//i.test(value))failed=true;
    else body=value;
   }
  }catch{failed=true;}
  // A paused or revised source cannot receive a stale completion. All
  // generated content remains a non-public draft until an authorized review.
  return withTransaction(pool,async client=>{
   const policy=await client.query("SELECT enabled FROM feed.ai_editorial_policy WHERE tenant_id=$1 AND enabled FOR SHARE",[tenant]);
   let state=failed?"failed":body?"drafted":"abstained";
   if(!policy.rows.length)state="discarded";
   if(state==="drafted"||state==="abstained"){
    const r=await client.query(`UPDATE feed.ai_editorial_assessments e SET state=$5,contributor_id=$6,identity_version=$7,body=$8,revision=e.revision+1,updated_at=clock_timestamp()
     FROM feed.news_articles a JOIN feed.posts p ON p.tenant_id=a.tenant_id AND p.id=a.post_id
     JOIN feed.news_publishers pub ON pub.tenant_id=a.tenant_id AND pub.publisher_id=a.publisher_id
     WHERE e.tenant_id=$1 AND e.post_id=$2::uuid AND e.content_hash=$3 AND e.revision=$4 AND e.state='pending'
     AND a.tenant_id=e.tenant_id AND a.post_id=e.post_id AND a.content_hash=e.content_hash AND ${eligible} AND ${draftEligible} RETURNING e.revision`,
     [tenant,claim.postId,claim.contentHash,claim.revision,state==="drafted"?"draft":"abstained",claim.identity.id,claim.identity.identityVersion,body]);
    if(!r.rows.length)state="discarded";
   }
   await client.query(`UPDATE feed.ai_editorial_generation_attempts SET state=$4,finished_at=clock_timestamp()
    WHERE tenant_id=$1 AND post_id=$2::uuid AND content_hash=$3 AND state='reserved'`,[tenant,claim.postId,claim.contentHash,state]);
   return state;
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
 async queue(tenant:string,state:"all"|"pending"|"draft"|"abstained"|"published"|"withdrawn"="all",offset=0){
  if(!["all","pending","draft","abstained","published","withdrawn"].includes(state)||!Number.isSafeInteger(offset)||offset<0||offset>10000)throw new AiEditorialConflict();
  const r=await pool.query(`SELECT e.post_id::text AS "postId",e.content_hash AS "contentHash",e.state,e.revision,e.body,
   e.contributor_id AS "contributorId",e.source_url AS "sourceUrl",a.headline,a.summary,a.category,
   e.updated_at AS "updatedAt",g.state AS "generationState"
   FROM feed.ai_editorial_assessments e ${joins}
   LEFT JOIN feed.ai_editorial_generation_attempts g ON g.tenant_id=e.tenant_id AND g.post_id=e.post_id AND g.content_hash=e.content_hash
   WHERE e.tenant_id=$1 AND ${eligible} AND ($2::text='all' OR e.state=$2)
   ORDER BY CASE e.state WHEN 'draft' THEN 0 WHEN 'published' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,e.updated_at DESC,e.post_id,e.content_hash
   LIMIT 41 OFFSET $3`,[tenant,state,offset]);
  return r.rows;
 },
 async review(tenant:string,actor:string,v:{postId:string;contentHash:string;revision:number;action:"draft"|"abstain"|"publish"|"withdraw";reason:string;contributorId?:string;body?:string}){
  if(!uuid.test(v.postId)||!hash.test(v.contentHash)||!Number.isSafeInteger(v.revision)||v.revision<1||
    !["draft","abstain","publish","withdraw"].includes(v.action)||typeof v.reason!=="string"||v.reason.trim().length<5||v.reason.length>500)throw new AiEditorialConflict();
  const identity=v.action==="draft"&&v.contributorId?platformContributorById(v.contributorId):null;
  if(v.action==="draft"&&(!identity||typeof v.body!=="string"||v.body.trim().length<10||v.body.length>1200||/[<>]/.test(v.body)||/https?:\/\//i.test(v.body)))throw new AiEditorialConflict();
  return withTransaction(pool,async client=>{
   if(v.action!=="withdraw"){
    const p=await client.query("SELECT enabled FROM feed.ai_editorial_policy WHERE tenant_id=$1 AND enabled FOR SHARE",[tenant]);
    if(!p.rows.length)throw new AiEditorialConflict();
   }
   const current=await client.query(`SELECT e.state,e.body,e.contributor_id,(${draftEligible}) AS "draftEligible" FROM feed.ai_editorial_assessments e ${joins}
    WHERE e.tenant_id=$1 AND e.post_id=$2::uuid AND e.content_hash=$3 AND e.revision=$4
    AND ${eligible} FOR UPDATE OF e`,[tenant,v.postId,v.contentHash,v.revision]);
   // Withdrawal is still available even if the source is now suspended or revised.
   const row=v.action==="withdraw"?(await client.query(`SELECT state FROM feed.ai_editorial_assessments
    WHERE tenant_id=$1 AND post_id=$2::uuid AND content_hash=$3 AND revision=$4 FOR UPDATE`,[tenant,v.postId,v.contentHash,v.revision])).rows[0]:current.rows[0];
   if(!row)throw new AiEditorialConflict();
   const allowed=v.action==="draft"?["draft"]:v.action==="abstain"?["pending","draft"]:v.action==="publish"?["draft"]:["published","draft"];
   if(!allowed.includes(row.state)||v.action==="draft"&&row.contributor_id!==identity?.id||(v.action==="draft"||v.action==="publish")&&row.draftEligible!==true)throw new AiEditorialConflict();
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
   WHERE e.tenant_id=$1 AND e.post_id=$2::uuid AND e.state='published' AND ${eligible} AND ${draftEligible} LIMIT 1`,[tenant,postId]);
  const row=r.rows[0];if(!row)return null;
  const i=platformContributorById(String(row.contributorId));
  if(!i||i.identityVersion!==row.identityVersion)return null;
  return {kind:"ai-editorial-context",reviewed:true,contributor:publicContributorIdentity(i),body:String(row.body),sourceUrl:String(row.sourceUrl),publishedAt:row.publishedAt};
 }
 };
}
