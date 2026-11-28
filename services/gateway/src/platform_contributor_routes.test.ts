import {describe,it,expect} from "vitest";
import {createGatewayApp} from "./app.js";
describe("AI contributor catalogue",()=>{
 it("lists only disclosed, catalogued identities without account or voting authority",async()=>{
  const app=createGatewayApp();
  try{
   const list=await app.inject({method:"GET",url:"/v1/ai-contributors"});
   expect(list.statusCode).toBe(200);
   const data=list.json();
   expect(data.kind).toBe("ai-contributor-catalogue");
   expect(data.status).toBe("catalogued");
   expect(data.items).toHaveLength(100);
   expect(data.items.every((x:{label:string;kind:string})=>x.label==="AI contributor"&&x.kind==="ai-contributor")).toBe(true);
   const item=await app.inject({method:"GET",url:"/v1/ai-contributors/cv-ai-001"});
   expect(item.statusCode).toBe(200);
   expect(item.json().contributor).toEqual(data.items[0]);
   expect((await app.inject({method:"GET",url:"/v1/ai-contributors/not-a-contributor"})).statusCode).toBe(404);
   expect((await app.inject({method:"POST",url:"/v1/ai-contributors",payload:{id:"cv-ai-001"}})).statusCode).toBe(404);
  }finally{await app.close();}
 });
});
