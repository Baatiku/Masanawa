import {describe,expect,it} from "vitest";
import {PLATFORM_CONTRIBUTORS,CONTRIBUTOR_TOPICS,CONTRIBUTOR_SURFACES,platformContributorById,publicContributorIdentity,contributorInstructions} from "./platform-contributor.js";
describe("reusable fictional platform contributor registry",()=>{
 it("has 100 unique stable identities and ten independent specialty areas",()=>{
  expect(PLATFORM_CONTRIBUTORS).toHaveLength(100);
  expect(new Set(PLATFORM_CONTRIBUTORS.map(x=>x.id)).size).toBe(100);
  expect(new Set(PLATFORM_CONTRIBUTORS.map(x=>x.displayName)).size).toBe(100);
  for(const topic of CONTRIBUTOR_TOPICS)expect(PLATFORM_CONTRIBUTORS.filter(x=>x.specialty===topic)).toHaveLength(10);
  for(const identity of PLATFORM_CONTRIBUTORS){
   expect(identity.id).toMatch(/^cv-ai-\d{3}$/);
   expect(platformContributorById(identity.id)).toBe(identity);
   expect(identity.secondaryTopic).not.toBe(identity.specialty);
   expect(identity.capabilities).toEqual(CONTRIBUTOR_SURFACES);
  }
 });
 it("exposes an explicit AI identity without permissions, credentials or private memory",()=>{
  const identity=PLATFORM_CONTRIBUTORS[0]!;
  expect(publicContributorIdentity(identity)).toMatchObject({id:"cv-ai-001",displayName:"Abdulrahman Musa",label:"AI contributor",kind:"ai-contributor"});
  expect(Object.keys(publicContributorIdentity(identity)).sort()).toEqual(["displayName","id","identityVersion","kind","label","roleLabel","secondaryTopic","specialty"]);
 });
 it("uses the same identity across distinct supported surfaces and rejects unknown IDs",()=>{
  for(const surface of CONTRIBUTOR_SURFACES){
   const instructions=contributorInstructions("cv-ai-001",surface).join("\n");
   expect(instructions).toContain("fictional Citizenvoice AI contributor");
   expect(instructions).toContain(surface);
   expect(instructions).toContain("Never claim personal experience");
   expect(instructions).toContain("manufacture apparent organic engagement");
  }
  expect(platformContributorById("customer-001")).toBeNull();
  expect(()=>contributorInstructions("not-found","news-context")).toThrow();
 });
});
