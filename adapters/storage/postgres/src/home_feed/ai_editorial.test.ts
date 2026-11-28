import {PGlite} from "@electric-sql/pglite";
import {readFile} from "node:fs/promises";
import {describe,it,expect,vi} from "vitest";
import type {Pool} from "../pool.js";
import {createAiEditorialRepository} from "./ai_editorial.js";

const id="00000000-0000-4000-8000-000000000001";
const id2="00000000-0000-4000-8000-000000000002";
const hash="a".repeat(64);
describe("AI editorial state and source revision integrity",()=>{
 it("keeps generation and publication tenant-fenced, bounded, separate and withdrawable",async()=>{
  const db=new PGlite();
  try{
   // Only the existing canonical publisher columns are required for this
   // focused embedded PostgreSQL migration/repository test.
   await db.exec(`CREATE SCHEMA identity; CREATE SCHEMA feed;
    CREATE TABLE identity.tenants(tenant_id text PRIMARY KEY);
    CREATE TABLE feed.posts(tenant_id text,id uuid,state text,author_type text,PRIMARY KEY(tenant_id,id));
    CREATE TABLE feed.news_publishers(tenant_id text,publisher_id text,state text,rights_until timestamptz,PRIMARY KEY(tenant_id,publisher_id));
    CREATE TABLE feed.news_articles(tenant_id text,post_id uuid,publisher_id text,content_hash text,source_url text,headline text,summary text,
      original_published_at timestamptz,imported_at timestamptz DEFAULT now(),category text,states text[],nationwide boolean,PRIMARY KEY(tenant_id,post_id));
    INSERT INTO identity.tenants VALUES('tenant_a'),('tenant_b');
    INSERT INTO feed.news_publishers VALUES('tenant_a','source','approved',now()+interval '1 day'),('tenant_b','source','approved',now()+interval '1 day');
    INSERT INTO feed.posts VALUES('tenant_a','${id}','published','publisher'),('tenant_a','${id2}','published','publisher'),('tenant_b','${id}','published','publisher');
    INSERT INTO feed.news_articles(tenant_id,post_id,publisher_id,content_hash,source_url,headline,summary,original_published_at,category,states,nationwide) VALUES
    ('tenant_a','${id}','source','${hash}','https://example.org/a','Education service notice','Schools describe the application requirements.',now(),'education',ARRAY['oyo'],false),
    ('tenant_a','${id2}','source','${hash}','https://example.org/b','Election news','Political reporting.',now(),'elections',ARRAY['oyo'],false),
    ('tenant_b','${id}','source','${hash}','https://example.org/c','Other tenant','Other tenant source.',now(),'education',ARRAY['oyo'],false);`);
   await db.exec(await readFile(new URL("../../../../../packages/feed/migrations/0031_ai_editorial_contributions.sql",import.meta.url),"utf8"));
   const query=async(sql:string,args:unknown[]=[])=>{
    const r=await db.query(sql,args);
    return {rows:r.rows,rowCount:r.affectedRows??r.rows.length};
   };
   const pool={query,connect:async()=>({query,release:()=>{}})} as unknown as Pool;
   const repo=createAiEditorialRepository(pool);
   expect(await repo.assess("tenant_a")).toBe(0);
   expect(await repo.setPolicy("tenant_a","reviewer",true,0)).toMatchObject({enabled:true,revision:1});
   await repo.assess("tenant_a");
   await repo.assess("tenant_a");
   expect(await repo.queue("tenant_a")).toHaveLength(2);
   expect(await repo.queue("tenant_b")).toHaveLength(0);
   const model=vi.fn(async()=> "Check the published application requirements before submitting a form.");
   expect(await repo.generateOne("tenant_a","gemini-test",model)).toBe("drafted");
   expect(await repo.generateOne("tenant_a","gemini-test",model)).toBe("idle");
   expect(model).toHaveBeenCalledOnce();
   expect(await repo.read("tenant_a",id)).toBeNull();
   const row=(await repo.queue("tenant_a")).find(x=>x.postId===id)!;
   expect((await repo.queue("tenant_a","draft")).map(x=>x.postId)).toEqual([id]);
   expect((await repo.queue("tenant_a","abstained")).map(x=>x.postId)).toEqual([id2]);
   expect(await repo.queue("tenant_a","draft",40)).toEqual([]);
   expect(row.state).toBe("draft");
   expect(row.contributorId).toMatch(/^cv-ai-/);
   const decision={postId:id,contentHash:hash,revision:Number(row.revision),action:"publish" as const,reason:"Checked against the publisher source"};
   await expect(repo.review("tenant_b","reviewer",decision)).rejects.toThrow();
   await repo.review("tenant_a","reviewer",decision);
   expect(await repo.read("tenant_a",id)).toMatchObject({kind:"ai-editorial-context",reviewed:true,contributor:{kind:"ai-contributor",label:"AI contributor"}});
   expect(await repo.read("tenant_b",id)).toBeNull();
   await expect(repo.review("tenant_a","reviewer",decision)).rejects.toThrow();
   await repo.setPolicy("tenant_a","reviewer",false,1);
   expect(await repo.read("tenant_a",id)).toBeNull();
   await repo.setPolicy("tenant_a","reviewer",true,2);
   expect(await repo.read("tenant_a",id)).not.toBeNull();
   await db.query("UPDATE feed.news_articles SET content_hash=$1 WHERE tenant_id='tenant_a' AND post_id=$2::uuid",["b".repeat(64),id]);
   expect(await repo.read("tenant_a",id)).toBeNull();
   await repo.review("tenant_a","reviewer",{...decision,revision:decision.revision+1,action:"withdraw",reason:"Publisher revised the original source"});
   const audit=await db.query("SELECT action FROM feed.ai_editorial_review_events ORDER BY revision");
   expect(audit.rows).toEqual([{action:"publish"},{action:"withdraw"}]);
  }finally{await db.close();}
 },30000);
});
