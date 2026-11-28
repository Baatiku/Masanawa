import type {FastifyInstance} from "fastify";
import {PLATFORM_CONTRIBUTORS,platformContributorById,publicContributorIdentity} from "@masanawa/agents";

/** This public, read-only catalogue is platform-authored metadata, not proof
 * of live AI availability or a list of registered citizen/customer accounts. */
export function registerPlatformContributorRoutes(app:FastifyInstance):void{
 app.get("/v1/ai-contributors",async(_request,reply)=>{
  reply.header("Cache-Control","public, max-age=300");
  return {kind:"ai-contributor-catalogue",status:"catalogued",items:PLATFORM_CONTRIBUTORS.map(publicContributorIdentity)};
 });
 app.get<{Params:{id:string}}>("/v1/ai-contributors/:id",async(request,reply)=>{
  const contributor=platformContributorById(request.params.id);
  if(!contributor)return reply.code(404).header("Cache-Control","no-store").send({error:"Contributor not found"});
  reply.header("Cache-Control","public, max-age=300");
  return {status:"catalogued",contributor:publicContributorIdentity(contributor)};
 });
}
