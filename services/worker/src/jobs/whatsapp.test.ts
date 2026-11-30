import {describe,expect,it,vi} from 'vitest';
import {createHash,randomBytes} from 'node:crypto';
import {createWhatsAppWorker} from './whatsapp.js';
import {encryptLinkedSecret} from './whatsapp_linked.js';
import {LiveProviderError,type generateLiveReply} from './whatsapp_live.js';

const row={job_id:'job-1',kind:'reply',message_id:'message-1',tenant_id:'tenant-1',channel_id:'channel-1',
  thread_id:'thread-1',customer_wa_id:'2348012345678@s.whatsapp.net',mode:'ai',body:'Hello',direction:'inbound',
  message_kind:'text',reply_to_message_id:null,media_payload_ciphertext:null,
  inbound_created_at:'2026-11-18T08:00:00Z',last_human_reply_at:null,last_away_notice_at:null,
  welcome_sent_at:null,account_match:'unregistered',memory_summary:'',memory_updated_at:null,
  verified_contact_name:'',number_purpose:'service',owner_name:'',owner_title:'',
  enabled:true,state:'connected',assistant_name:'Assistant',personality:'Helpful',instructions:'',greeting:'Welcome',language:'en',
  permissions:['greet','faq'],role_level:1,text_replies:true,voice_replies:false,transcribe_voice:false,voice_id:null,
  reply_mode:'always',away_after_seconds:120,absence_message:'I am away',remember_context:true,
  escalation_keywords:['human'],last_message_at:'2026-11-18T08:00:00Z',
  working_hours:{timezone:'Africa/Lagos',days:[0,1,2,3,4,5,6],start:'00:00',end:'23:59'},
};

function setup(overrides:Record<string,unknown>,options:{env?:Record<string,string>;fetch?:typeof fetch;generateVoice?:typeof generateLiveReply;
  transcribe?:(channelId:string,ciphertext:Buffer)=>Promise<string>;
  previousDeliveredText?:string;taskHistory?:{body?:string;source_body?:string;service_task?:unknown}[];receiptApproval?:Record<string,unknown>;geminiKeyCiphertext?:Buffer;liveGate?:{enabled:boolean;reply_mode:string;mode:string}}={}){
  const calls:{sql:string;parameters:unknown[]}[]=[];
  const pool={query:async(sql:string,params:unknown[]=[])=>{
    calls.push({sql,parameters:params});
    if(sql.includes('SELECT job_id FROM security.whatsapp_jobs WHERE state=\'pending\'')||sql.includes('RETURNING j.job_id'))return {rows:[{job_id:'job-1'}]};
    if(sql.includes('SELECT j.job_id,j.kind'))return {rows:[{...row,...overrides}]};
    if(sql.includes('FROM security.whatsapp_gemini_keys WHERE tenant_id'))return {rows:options.geminiKeyCiphertext?
      [{key_id:'key-1',key_ciphertext:options.geminiKeyCiphertext}]:[]};
    if(sql.includes('SELECT c.enabled,a.reply_mode,t.mode'))return {rows:[options.liveGate??{
      enabled:overrides.enabled??row.enabled,reply_mode:overrides.reply_mode??row.reply_mode,
      mode:overrides.mode??row.mode,
    }]};
    if(sql.includes('FROM security.whatsapp_purchase_approvals p JOIN'))return {rows:options.receiptApproval?[options.receiptApproval]:[]};
    if(sql.includes('SELECT m.body,source.body AS source_body'))return {rows:options.taskHistory??[]};
    if(sql.includes("AND created_at>=$4::timestamptz-interval '15 minutes'"))return {rows:options.previousDeliveredText?[{body:options.previousDeliveredText}]:[]};
    if(sql.includes('created_at>$3'))return {rows:[]};
    if(sql.includes('count(*)::int'))return {rows:[{count:1}]};
    return {rows:[]};
  }};
  const send=vi.fn(async()=> 'wa-receipt');
  const sendVoice=vi.fn(async()=> 'wa-voice-receipt');
  return {calls,send,sendVoice,worker:createWhatsAppWorker({pool:pool as never,env:options.env??{},
    ...(options.fetch?{fetch:options.fetch}:{}),...(options.transcribe?{transcribe:options.transcribe}:{}),...(options.generateVoice?{generateVoice:options.generateVoice}:{}),send,sendVoice})};
}

describe('WhatsApp availability and owner takeover',()=>{
  it('retrieves published Forum topics only on explicitly qualified service channels',async()=>{
    const channelId='12345678-1234-1234-1234-123456789abc';
    const provider=vi.fn(async()=>Response.json({topics:[{id:'6c7eb432-2250-4d76-8ae4-17a41bbc92ca',room:'cac',title:'Business registration question',system_channel:false}]}));
    const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_FORUM_CHANNELS:channelId,MASANAWA_WEB_BASE_URL:'https://example.com'};
    const mock=setup({channel_id:channelId,body:'Forum updates CAC'},{env,fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect(provider).toHaveBeenCalledOnce();
    expect(provider).toHaveBeenCalledWith('https://example.com/api/forum/topics?room=cac&sort=recent',expect.any(Object));
    const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
    expect(outgoing?.parameters[3]).toContain('Business registration question');
    const denied=setup({channel_id:channelId,body:'Forum updates CAC'},{env:{...env,MASANAWA_CITIZENVOICE_WHATSAPP_FORUM_CHANNELS:''},fetch:provider as unknown as typeof fetch});
    await denied.worker.runOnce();
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it('resumes a permitted earlier read-only task after an unrelated conversation without using Gemini',async()=>{
    const channelId='12345678-1234-1234-1234-123456789abc';
    const provider=vi.fn(async()=>Response.json({items:[{title:'Fresh headline',publisher:'Publisher',publishedAt:new Date().toISOString(),url:'https://example.com/news',states:['katsina']}]}));
    const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_WEB_BASE_URL:'https://example.com'};
    const taskHistory=[{body:'Unrelated answer',source_body:'Hello'},{body:'Citizenvoice News · KATSINA\n\nOld headline',source_body:'Katsina news'}];
    const mock=setup({channel_id:channelId,body:'Resume news',inbound_created_at:new Date().toISOString()},
      {env,taskHistory,fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect(provider).toHaveBeenCalledOnce();
    expect(provider).toHaveBeenCalledWith('https://example.com/api/news?state=katsina',expect.any(Object));
    const query=mock.calls.find(c=>c.sql.includes('SELECT m.body,source.body AS source_body'));
    expect(query?.parameters.slice(0,3)).toEqual(['tenant-1','thread-1',channelId]);
    expect(query?.sql).toContain("interval '24 hours'");
    const noMemory=setup({channel_id:channelId,body:'Resume news',remember_context:false},{env,taskHistory,fetch:provider as unknown as typeof fetch});
    await noMemory.worker.runOnce();
    expect(noMemory.calls.some(c=>c.sql.includes('SELECT m.body,source.body AS source_body'))).toBe(false);
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it('lists distinct wallet navigation tasks and hides unqualified bill services',async()=>{
    const channelId='12345678-1234-1234-1234-123456789abc';
    const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,
      MASANAWA_CITIZENVOICE_WHATSAPP_WALLET_CHANNELS:channelId,MASANAWA_WEB_BASE_URL:'https://example.com'};
    const taskHistory=[{service_task:{kind:'wallet',action:'utility'}},{service_task:{kind:'wallet',action:'send'}},
      {service_task:{kind:'wallet',action:'request'}}];
    const mock=setup({channel_id:channelId,body:'My tasks',role_level:5,permissions:['faq','advanced_actions']},{env,taskHistory});
    await mock.worker.runOnce();
    const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
    expect(outgoing?.parameters[3]).toContain('resume transfer');
    expect(outgoing?.parameters[3]).toContain('resume money request');
    expect(outgoing?.parameters[3]).not.toContain('resume utility payment');
  });
  it('retrieves state news on a recent delivered news follow-up without rewriting it through voice generation',async()=>{
    const channelId='12345678-1234-1234-1234-123456789abc';
    const provider=vi.fn(async()=>Response.json({items:[{title:'Verified publisher headline',publisher:'Publisher',
      publishedAt:new Date().toISOString(),url:'https://example.com/news',states:['kano']}]}));
    const mock=setup({channel_id:channelId,body:'What about Kano?',voice_replies:true,text_replies:false,
      inbound_created_at:new Date().toISOString()},{env:{MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,
      MASANAWA_WEB_BASE_URL:'https://example.com'},previousDeliveredText:'Citizenvoice News · Nigeria\n\nPrevious headline',
      fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect(provider).toHaveBeenCalledOnce();
    expect(provider).toHaveBeenCalledWith('https://example.com/api/news?state=kano',expect.any(Object));
    const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
    expect(outgoing?.parameters[3]).toContain('https://example.com/news');
    expect(outgoing?.parameters[6]).toEqual(['text']);
    const lookup=mock.calls.find(c=>c.sql.includes("AND created_at>=$4::timestamptz-interval '15 minutes'"));
    expect(lookup?.parameters.slice(0,3)).toEqual(['tenant-1','thread-1',channelId]);
  });
  it('does not call the news feed for an unrelated bare state or when memory is disabled',async()=>{
    const channelId='12345678-1234-1234-1234-123456789abc';
    const provider=vi.fn(async()=>Response.json({items:[]}));
    for(const remember_context of [true,false]){
      const mock=setup({channel_id:channelId,body:'Kano',remember_context},{env:{MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId},
        previousDeliveredText:remember_context?'Unrelated conversation':'Citizenvoice News · Nigeria\n\nPrevious headline',
        fetch:provider as unknown as typeof fetch});
      await mock.worker.runOnce();
      if(!remember_context)expect(mock.calls.some(c=>c.sql.includes("AND created_at>=$4::timestamptz-interval '15 minutes'"))).toBe(false);
    }
    expect(provider).not.toHaveBeenCalled();
  });
  it('prioritizes configured human takeover over pilot service routing',async()=>{
    const channelId='12345678-1234-1234-1234-123456789abc';
    const provider=vi.fn(async()=>Response.json({items:[]}));
    const mock=setup({channel_id:channelId,body:'Human help with Kano news'},
      {env:{MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId},fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect(provider).not.toHaveBeenCalled();
    expect(mock.calls.some(c=>c.sql.includes("SET mode='human'"))).toBe(true);
  });
  it('loads human and assistant context without double-counting a spoken reply as text plus audio',async()=>{
    const mock=setup({voice_replies:true,body:'Could we continue our earlier discussion?',welcome_sent_at:'2026-11-18T07:00:00Z'});
    await mock.worker.runOnce();
    const lookup=mock.calls.find(c=>c.sql.includes('ORDER BY created_at DESC LIMIT 24')&&
      c.sql.includes('message_id<>$3'));
    expect(lookup?.sql).toContain("direction='outbound' AND kind='text'");
    expect(lookup?.sql).toContain("delivery_state IN ('sent','delivered','read')");
  });
  it('never starts AI generation in manual/off mode',async()=>{
    const mock=setup({reply_mode:'manual'});
    await mock.worker.runOnce();
    expect(mock.send).not.toHaveBeenCalled();
    expect(mock.calls.some(c=>c.sql.includes("SET state=$2,last_error_code")&&c.parameters[1]==='completed')).toBe(true);
  });
  it('stops an already queued voice reply before network send when admin pauses AI',async()=>{
    const mock=setup({kind:'send',direction:'outbound',reply_to_message_id:'message-0',
      message_kind:'audio',body:'Previously generated speech',
      media_payload_ciphertext:Buffer.from([1,2])},
    {liveGate:{enabled:false,reply_mode:'manual',mode:'ai'}});
    await mock.worker.runOnce();
    expect(mock.sendVoice).not.toHaveBeenCalled();
    expect(mock.calls.some(c=>c.parameters.includes('assistant_paused_before_send'))).toBe(true);
  });
  it('still delivers an authorized human takeover reply while the AI is disabled',async()=>{
    const mock=setup({kind:'send',direction:'outbound',reply_to_message_id:null,
      mode:'human',enabled:false,body:'Thank you. I will reply personally.'});
    await mock.worker.runOnce();
    expect(mock.send).toHaveBeenCalledOnce();
    expect(mock.send).toHaveBeenCalledWith('channel-1','2348012345678@s.whatsapp.net',
      'Thank you. I will reply personally.');
  });
  it('cancels away-mode AI when the real owner has replied since the customer message',async()=>{
    const mock=setup({reply_mode:'away',last_human_reply_at:'2026-11-18T08:00:30Z'});
    await mock.worker.runOnce();
    expect(mock.calls.some(c=>c.parameters.includes('owner_replied'))).toBe(true);
    expect(mock.calls.some(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))).toBe(false);
  });
  it('responds to a first-time contact without duplicating a welcome or advertising signup',async()=>{
    const mock=setup({body:'Hi'});
    await mock.worker.runOnce();
    const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
    expect(outgoing).toBeDefined();
    expect(outgoing!.parameters[3]).toContain("I'm Assistant");
    expect(outgoing!.parameters[3]).not.toContain('Welcome');
    expect(outgoing!.parameters[3]).not.toContain('https://app.masanawa.com');
    expect(mock.send).not.toHaveBeenCalled(); // queued for the outbox
  });
  it('queues a safe customer reply and a precise error code when Gemini rejects the request',async()=>{
    const provider=vi.fn(async()=>new Response('',{status:429})) as unknown as typeof fetch;
    const mock=setup({body:'What does Masanawa offer?',account_match:'registered'},
      {env:{MASANAWA_GEMINI_API_KEY:'test-key'},fetch:provider});
    await mock.worker.runOnce();
    expect(provider).toHaveBeenCalledOnce();
    expect(provider).toHaveBeenCalledWith(expect.stringContaining('/models/gemini-3.8-flash:generateContent'),
      expect.any(Object));
    const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
    expect(outgoing?.parameters[3]).toContain('I cannot give you a reliable answer');
    expect(mock.calls.some(c=>c.sql.includes('last_error_code=$2')&&
      c.parameters.includes('gemini_quota_exceeded'))).toBe(true);
    expect(mock.calls.some(c=>c.parameters.includes('reply_generation_unavailable'))).toBe(false);
  });
  it('transcribes inbound WhatsApp voice notes, persists the transcript and replies to its question',async()=>{
    const transcribe=vi.fn(async()=> 'Could you explain how elections work in Nigeria?');
    const provider=vi.fn(async(_url:string,_init:RequestInit)=>Response.json({candidates:[{content:{parts:[{text:
      'Elections determine who represents citizens. Here is how the process works.'}]}}]}));
    const mock=setup({message_kind:'audio',body:null,media_payload_ciphertext:Buffer.from([1,2,3]),
      transcribe_voice:true,welcome_sent_at:'2026-11-17T12:00:00Z'},
    {env:{MASANAWA_GEMINI_API_KEY:'test-key'},transcribe,fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect(transcribe).toHaveBeenCalledWith('channel-1',Buffer.from([1,2,3]));
    const saved=mock.calls.find(c=>c.sql.includes("WHERE tenant_id=$1 AND message_id=$2 AND kind='audio'"));
    expect(saved?.parameters[2]).toBe('Could you explain how elections work in Nigeria?');
    const payload=JSON.parse(String((provider.mock.calls[0]![1] as RequestInit).body));
    expect(payload.contents[0].parts[0].text).toContain('Could you explain how elections work in Nigeria?');
    expect(mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))?.parameters[3])
      .toContain('Elections determine who represents citizens');
  });
  it('retries a definitely unsent voice transcription failure without inventing a reply',async()=>{
    const transcribe=vi.fn(async()=>{throw Error('audio_transcription_quota_exceeded');});
    const mock=setup({message_kind:'audio',body:null,transcribe_voice:true,
      media_payload_ciphertext:Buffer.from([1,2,3])},{transcribe});
    await mock.worker.runOnce();
    expect(mock.calls.some(c=>c.sql.includes('attempts>=16')&&
      c.parameters.includes('audio_transcription_quota_exceeded'))).toBe(true);
    expect(mock.calls.some(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))).toBe(false);
  });
  it('reuses a previously saved voice transcript after a generation retry',async()=>{
    const transcribe=vi.fn();
    const provider=vi.fn(async()=>Response.json({candidates:[{content:{parts:[{text:'Certainly.'}]}}]}));
    const mock=setup({message_kind:'audio',body:'Could you clarify?',media_payload_ciphertext:null,
      transcribe_voice:true},{env:{MASANAWA_GEMINI_API_KEY:'test-key'},transcribe,
      fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect(transcribe).not.toHaveBeenCalled();
    expect(provider).toHaveBeenCalledOnce();
  });
  it('uses encrypted administrator-managed Gemini keys for text, without a legacy env key',async()=>{
    const sessionKey=randomBytes(32).toString('base64');
    const provider=vi.fn(async(_url:string,_init:RequestInit)=>Response.json({candidates:[{content:{parts:[{text:
      'That is an interesting question. Let us explore it carefully.'}]}}]}));
    const mock=setup({body:'Tell me about this topic',welcome_sent_at:'2026-11-17T12:00:00Z'},
      {env:{MASANAWA_WHATSAPP_SESSION_KEY:sessionKey},
        geminiKeyCiphertext:encryptLinkedSecret('admin-managed-key',sessionKey),fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect((provider.mock.calls[0]![1] as RequestInit).headers).toMatchObject({'x-goog-api-key':'admin-managed-key'});
    const payload=JSON.parse(String((provider.mock.calls[0]![1] as RequestInit).body));
    expect(payload.systemInstruction.parts[0].text).not.toContain('under 700 characters');
    expect(payload.generationConfig.maxOutputTokens).toBeGreaterThan(500);
  });
  it('introduces the assistant after the configured unanswered delay',async()=>{
    const mock=setup({reply_mode:'away',account_match:'registered',body:'Hello'});
    await mock.worker.runOnce();
    const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
    expect(outgoing).toBeDefined();
    expect(outgoing!.parameters[3]).not.toContain('I am away');
    expect(mock.calls.some(c=>c.sql.includes('last_away_notice_at=clock_timestamp()'))).toBe(true);
  });
  it('lets Gemini compose one coherent personal-number salam without a Masanawa welcome',async()=>{
    const provider=vi.fn(async(_url:unknown,_init?:RequestInit)=>Response.json({candidates:[{content:{parts:[{text:
      'Wa alaikum assalam. I am Hassan, helping Bello with messages. How may I assist?'}]}}]}));
    const mock=setup({body:'Salam',number_purpose:'personal',owner_name:'Bello Abubakar',owner_title:'Founder',
      greeting:'Welcome to Masanawa. How may I help you?',account_match:'unregistered'},
    {env:{MASANAWA_GEMINI_API_KEY:'test-key'},fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    expect(provider).toHaveBeenCalledOnce();
    const request=provider.mock.calls[0]![1] as RequestInit;
    const payload=JSON.parse(String(request.body));
    const prompt=String(payload.systemInstruction.parts[0].text);
    expect(prompt).toContain('personal WhatsApp number of Bello Abubakar, Founder');
    expect(prompt).toContain('do not advertise Masanawa');
    expect(prompt).not.toContain('Optional personal greeting guidance: "Welcome to Masanawa');
    expect(prompt).toContain('no verified name');
    const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
    expect(outgoing?.parameters[3]).toBe('Wa alaikum assalam. I am Hassan, helping Bello with messages. How may I assist?');
    expect(outgoing?.parameters[3]).not.toContain('https://app.masanawa.com');
  });
  it('allows Gemini up to 45 seconds instead of cancelling verified 17.5-second responses',async()=>{
    const provider=vi.fn(async()=>Response.json({candidates:[{content:{parts:[{text:'Wa alaikum assalam.'}]}}]}));
    const timer=vi.spyOn(AbortSignal,'timeout');
    try{
      const mock=setup({body:'Salam',number_purpose:'personal',owner_name:'Bello'},
        {env:{MASANAWA_GEMINI_API_KEY:'test-key'},fetch:provider as unknown as typeof fetch});
      await mock.worker.runOnce();
      expect(timer).toHaveBeenCalledWith(45000);
      expect(mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))?.parameters[3])
        .toBe('Wa alaikum assalam.');
    }finally{timer.mockRestore();}
  });
  it('backs off voice-only jobs for exhausted provider quota without an uncertain WhatsApp send',async()=>{
    const mock=setup({kind:'send',direction:'outbound',message_kind:'audio',body:'Wa alaikum assalam.',
      reply_to_message_id:'message-0',media_payload_ciphertext:Buffer.from([1,2])});
    mock.sendVoice.mockRejectedValueOnce(Error('whatsapp_voice_quota_exceeded'));
    await mock.worker.runOnce();
    expect(mock.sendVoice).toHaveBeenCalledOnce();
    expect(mock.calls.some(c=>c.sql.includes('300*LEAST(attempts,12)')&&
      c.parameters.includes('whatsapp_voice_quota_exceeded')&&c.parameters.includes(true))).toBe(true);
    expect(mock.calls.some(c=>c.parameters.includes('linked_send_outcome_unknown'))).toBe(false);
  });
  it('does not replay old TTS audio jobs without a Live generation payload',async()=>{
    const mock=setup({kind:'send',direction:'outbound',message_kind:'audio',
      body:'Old canned fallback',reply_to_message_id:'message-0',media_payload_ciphertext:null});
    await mock.worker.runOnce();
    expect(mock.sendVoice).not.toHaveBeenCalled();
    expect(mock.calls.some(c=>c.parameters.includes('legacy_audio_requires_live_generation'))).toBe(true);
  });
  it('erases the encrypted voice payload after the WhatsApp provider confirms a send',async()=>{
    const payload=Buffer.from([1,2,3]);
    const mock=setup({kind:'send',direction:'outbound',message_kind:'audio',
      media_payload_ciphertext:payload,body:'Wa alaikum assalam.',reply_to_message_id:'message-0'});
    await mock.worker.runOnce();
    expect(mock.sendVoice).toHaveBeenCalledWith('channel-1','2348012345678@s.whatsapp.net',
      'Wa alaikum assalam.',null,payload);
    expect(mock.calls.some(c=>c.sql.includes('media_payload_ciphertext=NULL')&&
      c.sql.includes("delivery_state='sent'"))).toBe(true);
  });
  it('continues returning conversations with only an administrator-verified name',async()=>{
    const provider=vi.fn(async(_url:unknown,_init?:RequestInit)=>Response.json({candidates:[{content:{parts:[{text:'Certainly, Amina. Here is the answer.'}]}}]}));
    const mock=setup({body:'Can you clarify?',welcome_sent_at:'2026-11-17T12:00:00Z',
      verified_contact_name:'Amina',number_purpose:'personal',owner_name:'Bello Abubakar'},
    {env:{MASANAWA_GEMINI_API_KEY:'test-key'},fetch:provider as unknown as typeof fetch});
    await mock.worker.runOnce();
    const prompt=String(JSON.parse(String((provider.mock.calls[0]![1] as RequestInit).body)).systemInstruction.parts[0].text);
    expect(prompt).toContain('confirmed by an administrator as "Amina"');
    expect(prompt).toContain('do not introduce yourself');
    expect(prompt).toContain('Do not claim they are offline or away');
    expect(mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))?.parameters[3])
      .toBe('Certainly, Amina. Here is the answer.');
  });
  it('preserves a delayed reply during a temporary linked-device reconnection',async()=>{
    const mock=setup({reply_mode:'away',state:'degraded'});
    await mock.worker.runOnce();
    expect(mock.calls.some(c=>c.sql.includes("THEN 'failed' ELSE 'pending'")&&
      c.parameters.includes('linked_socket_reconnecting'))).toBe(true);
    expect(mock.calls.some(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))).toBe(false);
  });
  it('requeues a definitely unsent outbound message when the socket is not ready',async()=>{
    const mock=setup({kind:'send',direction:'outbound',reply_to_message_id:'message-0'});
    mock.send.mockRejectedValueOnce(Error('whatsapp_linked_socket_unavailable'));
    await mock.worker.runOnce();
    expect(mock.calls.some(c=>c.sql.includes("THEN 'failed' ELSE 'pending'")&&
      c.parameters.includes('whatsapp_linked_socket_unavailable'))).toBe(true);
    expect(mock.calls.some(c=>c.parameters.includes('linked_send_outcome_unknown'))).toBe(false);
  });
  it('holds genuinely ambiguous send outcomes for reconciliation, never automatic replay',async()=>{
    const mock=setup({kind:'send',direction:'outbound',reply_to_message_id:'message-0'});
    mock.send.mockRejectedValueOnce(Error('whatsapp_send_receipt_unknown'));
    await mock.worker.runOnce();
    expect(mock.calls.some(c=>c.parameters.includes('linked_send_outcome_unknown'))).toBe(true);
    expect(mock.calls.some(c=>c.sql.includes("THEN 'failed' ELSE 'pending'"))).toBe(false);
  });
});

it('registration guidance uses configured web origin without changing account or session authority',async()=>{
 for(const configured of [undefined,'https://legacy.example.test']){
  const mock=setup({body:'register',role_level:2,permissions:['registration_guide'],welcome_sent_at:'2026-11-18T07:00:00Z'},
    {env:configured?{MASANAWA_WEB_BASE_URL:configured}:{}});
  await mock.worker.runOnce();
  const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
  expect(outgoing?.parameters[3]).toContain(configured||'https://app.chatmeup.online');
  expect(outgoing?.parameters[3]).toContain('Citizenvoice');
  expect(mock.calls.some(c=>c.sql.includes('DELETE FROM security.whatsapp'))).toBe(false);
 }
});

describe('Citizenvoice receipt dispatch',()=>{
  const channelId='12345678-1234-1234-1234-123456789abc',operation='ngndata_'+'a'.repeat(48);
  const approval={user_id:'user-1',idempotency_key:'approved_original_key',bundle_id:'MTN:DATA',recipient_phone:'08012345678',reviewed_cost_kobo:10000,operation_id:operation};
  const requestId='wa_data_'+createHash('sha256').update('tenant-1:'+approval.user_id+':'+approval.idempotency_key).digest('hex');
  const body='Citizenvoice Buy Data receipt: MTN:DATA for ••••5678. Amount: ₦100.00. Status: delivered. Reference: '+operation+'.';
  const receipt={kind:'send',direction:'outbound',channel_id:channelId,operator_request_id:requestId,body,role_level:4,permissions:['receipts']};
  const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId};
  it('permits the exact verified receipt while the conversation is in AI mode',async()=>{
    const mock=setup(receipt,{env,receiptApproval:approval});
    await mock.worker.runOnce();
    expect(mock.send).toHaveBeenCalledWith(channelId,row.customer_wa_id,body);
  });
  it('rejects revoked or missing approval and unqualified channels',async()=>{
    for(const options of [{env},{env:{},receiptApproval:approval}]){
      const mock=setup(receipt,options);await mock.worker.runOnce();
      expect(mock.send).not.toHaveBeenCalled();
      expect(mock.calls.some(c=>c.parameters.includes('receipt_authorization_unavailable'))).toBe(true);
    }
  });
  it('rejects altered receipt content',async()=>{
    const mock=setup({...receipt,body:body.replace('₦100.00','₦999.00')},{env,receiptApproval:approval});
    await mock.worker.runOnce();expect(mock.send).not.toHaveBeenCalled();
  });
});

it('uses Hausa for a greeting-only assistant and does not invent a service capability',async()=>{
 const mock=setup({body:'Sannu',language:'auto',permissions:['greet']});
 await mock.worker.runOnce();
 const outgoing=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
 expect(outgoing?.parameters[3]).toContain('Me zan iya taimaka maka');expect(outgoing?.parameters[3]).not.toContain('How may I help');
});

describe('Voice generation failure continuity',()=>{
 it('falls back to one contextual text answer without queuing bogus audio or echoing the question',async()=>{
  const generateVoice=vi.fn(async()=>{throw new LiveProviderError('live_quota');});
  const provider=vi.fn(async()=>Response.json({candidates:[{content:{parts:[{text:'Ga cikakken bayani.'}]}}]}));
  const mock=setup({body:'Gyara lambar NIN',voice_replies:true,text_replies:true,language:'auto',remember_context:false},
   {env:{MASANAWA_GEMINI_API_KEY:'test-key'},generateVoice,fetch:provider as unknown as typeof fetch});
  // Use an ordinary, non-account FAQ to exercise the model path.
  const ordinary=setup({body:'Sannu, yi min bayani game da ilimi',voice_replies:true,text_replies:true,language:'auto',remember_context:false},
   {env:{MASANAWA_GEMINI_API_KEY:'test-key'},generateVoice,fetch:provider as unknown as typeof fetch});
  await ordinary.worker.runOnce();
  expect(generateVoice).toHaveBeenCalledOnce();expect(provider).toHaveBeenCalledOnce();
  const out=ordinary.calls.filter(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
  expect(out).toHaveLength(1);expect(out[0]?.parameters[3]).toBe('Ga cikakken bayani.');
  expect(out[0]?.parameters[6]).toEqual(['text']);expect(out[0]?.parameters[7]).toBeNull();
  expect(ordinary.calls.some(c=>c.parameters.includes('live_quota'))).toBe(true);
  // The protected request must not invoke generic model reasoning.
  await mock.worker.runOnce();
  expect(provider).toHaveBeenCalledOnce();
 });
 it('keeps exact scripted text when narration is altered and never queues altered audio',async()=>{
  const generateVoice=vi.fn(async()=>({transcript:'Incorrect message',pcm:Buffer.from([1,2])}));
  const mock=setup({body:'Sannu',voice_replies:true,text_replies:true,language:'ha',permissions:['greet']},
   {env:{MASANAWA_GEMINI_API_KEY:'test-key'},generateVoice});
  await mock.worker.runOnce();
  const out=mock.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'));
  expect(out?.parameters[3]).toContain('Me zan iya taimaka maka');expect(out?.parameters[6]).toEqual(['text']);
  expect(out?.parameters[7]).toBeNull();
 });
 it('preserves voice-only retry policy without unsolicited text fallback',async()=>{
  const generateVoice=vi.fn(async()=>{throw new LiveProviderError('live_unavailable');});
  const provider=vi.fn();
  const mock=setup({body:'Tell me about education',voice_replies:true,text_replies:false,remember_context:false},
   {env:{MASANAWA_GEMINI_API_KEY:'test-key'},generateVoice,fetch:provider as unknown as typeof fetch});
  await mock.worker.runOnce();
  expect(generateVoice).toHaveBeenCalledOnce();expect(provider).not.toHaveBeenCalled();
  expect(mock.calls.some(c=>c.parameters.includes('live_unavailable')&&c.sql.includes('attempts>=16'))).toBe(true);
  expect(mock.calls.some(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))).toBe(false);
 });
});

it('leases each candidate immediately before processing and marks interrupted sends and their message projection uncertain',async()=>{
 const mock=setup({body:'Hello'});
 await mock.worker.runOnce();
 const snapshot=mock.calls.findIndex(c=>c.sql.includes("SELECT job_id FROM security.whatsapp_jobs WHERE state='pending'"));
 const lease=mock.calls.findIndex(c=>c.sql.includes('RETURNING j.job_id'));
 expect(snapshot).toBeGreaterThanOrEqual(0);expect(lease).toBeGreaterThan(snapshot);
 expect(mock.calls[lease]?.parameters).toEqual(['job-1']);
 const stale=mock.calls.find(c=>c.sql.includes('WITH interrupted AS'));
 expect(stale?.sql).toContain("delivery_state='uncertain'");expect(stale?.sql).toContain('m.provider_message_id IS NULL');
});

it('resumes the exact earlier state task instead of the most recent one',async()=>{
 const channelId='12345678-1234-1234-1234-123456789abc';
 const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_WEB_BASE_URL:'https://example.com'};
 const provider=vi.fn(async()=>Response.json({items:[]}));
 const mock=setup({channel_id:channelId,body:'Resume task news:lagos'}, {env,fetch:provider as unknown as typeof fetch,
  taskHistory:[{service_task:{kind:'news',state:'kano'}},{service_task:{kind:'news',state:'lagos'}}]});
 await mock.worker.runOnce();
 expect(provider).toHaveBeenCalledWith('https://example.com/api/news?state=lagos',expect.anything());
 const absent=setup({channel_id:channelId,body:'Resume task news:plateau'}, {env,fetch:provider as unknown as typeof fetch,taskHistory:[{service_task:{kind:'news',state:'lagos'}}]});
 await absent.worker.runOnce();expect(provider).toHaveBeenCalledOnce();
 expect(absent.calls.find(c=>c.sql.includes('INSERT INTO security.whatsapp_messages'))?.parameters[3]).toContain('could not find');
});
