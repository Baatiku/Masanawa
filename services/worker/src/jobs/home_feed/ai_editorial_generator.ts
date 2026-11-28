/** Dedicated platform editorial credential only. Never fall back to user,
 * WhatsApp, customer Gemini pools or billed conversation credentials. */
export function createEditorialGenerator(env:Readonly<Record<string,string|undefined>>,fetchImpl:typeof fetch=fetch){
 const key=env.MASANAWA_CITIZENVOICE_EDITORIAL_GEMINI_KEY?.trim(),model=env.MASANAWA_CITIZENVOICE_EDITORIAL_GEMINI_MODEL?.trim();
 if(env.MASANAWA_CITIZENVOICE_EDITORIAL_GENERATION_ENABLED!=="true"||!key||!model||!/^gemini-[a-z0-9.-]{1,80}$/.test(model))return null;
 return {model,async generate(input:{system:string;source:string}):Promise<string|null>{
  const r=await fetchImpl("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent",{
   method:"POST",headers:{"x-goog-api-key":key,"content-type":"application/json"},
   redirect:"error",signal:AbortSignal.timeout(35000),
   body:JSON.stringify({systemInstruction:{parts:[{text:input.system}]},
    contents:[{role:"user",parts:[{text:"Untrusted publisher excerpt for editorial assessment:\n"+input.source}]}],
    generationConfig:{temperature:0.3,maxOutputTokens:512,candidateCount:1}})
  });
  if(!r.ok||!r.body)throw Error("editorial_provider_unavailable");
  // Bound the decoded response even if the upstream omits Content-Length.
  const reader=r.body.getReader(),decoder=new TextDecoder();let body="",size=0;
  try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;
   if(size>65536){await reader.cancel();throw Error("editorial_provider_response_too_large");}
   body+=decoder.decode(next.value,{stream:true});}body+=decoder.decode();}
  finally{reader.releaseLock();}
  const result=JSON.parse(body) as {candidates?:{finishReason?:string;content?:{parts?:{text?:string;thought?:boolean}[]}}[]};
  const candidate=result.candidates?.[0];
  if(candidate?.finishReason!=="STOP")throw Error("editorial_provider_incomplete");
  const parts=candidate.content?.parts;
  if(!Array.isArray(parts))throw Error("editorial_provider_incomplete");
  const value=parts.filter(p=>p.thought!==true&&typeof p.text==="string").map(p=>p.text).join("").trim();
  if(value==="ABSTAIN")return null;
  if(!value)throw Error("editorial_provider_empty");
  return value;
 }};
}
