import {describe,it,expect,vi} from "vitest";
import {createEditorialGenerator} from "./ai_editorial_generator.js";
const config={MASANAWA_CITIZENVOICE_EDITORIAL_GENERATION_ENABLED:"true",MASANAWA_CITIZENVOICE_EDITORIAL_GEMINI_KEY:"dedicated-test-key",MASANAWA_CITIZENVOICE_EDITORIAL_GEMINI_MODEL:"gemini-test"};
describe("editorial model boundary",()=>{
 it("requires dedicated opt-in and never falls back to customer credentials",()=>{
  expect(createEditorialGenerator({GEMINI_API_KEY:"other-key"})).toBeNull();
  expect(createEditorialGenerator({...config,MASANAWA_CITIZENVOICE_EDITORIAL_GENERATION_ENABLED:"false"})).toBeNull();
  expect(createEditorialGenerator({...config,MASANAWA_CITIZENVOICE_EDITORIAL_GEMINI_MODEL:"../unexpected"})).toBeNull();
 });
 it("uses a bounded provider call and returns only the draft text",async()=>{
  const provider=vi.fn(async(_url:unknown,_options:unknown)=>Response.json({candidates:[{finishReason:"STOP",content:{parts:[{thought:true,text:"hidden"},{text:"A useful factual explanation."}]}}]}));
  const g=createEditorialGenerator(config,provider as unknown as typeof fetch)!;
  expect(await g.generate({system:"editorial rules",source:"untrusted evidence"})).toBe("A useful factual explanation.");
  expect(provider).toHaveBeenCalledOnce();
  const [url,options]=provider.mock.calls[0]!;
  expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
  expect(options).toMatchObject({redirect:"error",headers:{"x-goog-api-key":"dedicated-test-key"}});
 });
 it("rejects truncated or unsuccessful provider results",async()=>{
  const g=createEditorialGenerator(config,async()=>Response.json({candidates:[{finishReason:"MAX_TOKENS"}]}))!;
  await expect(g.generate({system:"rules",source:"evidence"})).rejects.toThrow("editorial_provider_incomplete");
 });
});
