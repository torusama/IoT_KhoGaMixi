'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {history,record}=require('./analytics-fixtures');
const {createGroqInsights,createNvidiaInsights,createFallbackInsights,groqInsights,nvidiaInsights,REMINDERS}=require('../../backend/analytics/ai-insights');
const {AppError}=require('../../backend/logic/errors');
const groqConfig=()=>({key:'groq-test-secret',model:'openai/gpt-oss-20b',enabled:true});
const nvidiaConfig=()=>({key:'nvidia-test-secret',model:'mistralai/mistral-large-4-1t-a52b',enabled:true});
const feedback={overview:'Review the selected sessions.',assessments:Object.fromEntries(['duration','exceedance','events','distribution','regions','angles','composition','vibration'].map(id=>[id,{title:'Observe this chart',text:'Compare the saved measurements and choose a comfortable study position.'}])),reminders:[REMINDERS[1]]};
const response=(value=feedback,options={})=>({ok:true,status:200,json:async()=>({choices:[{finish_reason:options.finish||'stop',message:{content:options.content??JSON.stringify(value)}}]})});
const limited=seconds=>({ok:false,status:429,headers:new Headers({'retry-after':String(seconds)})});
async function report(){const {api}=await history([record('private_session')]);return api.report({device_id:'esp32_01',preset:'all',grouping:'session'});}
const unused=()=>assert.fail('Unexpected external request');

test('NVIDIA uses its documented hosted API recipe, bounded JSON context and server-side evidence validation',async()=>{
  let calls=0;const ai=createNvidiaInsights({config:nvidiaConfig,fetchImpl:async(url,request)=>{
    calls++;assert.equal(url,'https://integrate.api.nvidia.com/v1/chat/completions');
    assert.equal(request.headers.Authorization,'Bearer nvidia-test-secret');
    const body=JSON.parse(request.body);
    assert.equal(body.model,nvidiaConfig().model);assert.equal(body.reasoning_effort,'low');assert.equal(body.max_tokens,3072);assert.equal(body.stream,true);
    assert.equal(body.max_completion_tokens,undefined);assert.equal(body.response_format,undefined);
    const schema=JSON.parse(body.messages[0].content.split('\nJSON Schema: ')[1].split('\nFINAL OUTPUT CONTRACT:')[0]);
    assert.ok(schema.properties.assessments.required.includes('exceedance'));
    assert.deepEqual(schema.properties.reminders.items.enum,REMINDERS);
    const context=JSON.parse(body.messages.at(-1).content);assert.equal(context.facts.sessions.value,1);
    assert.equal(request.body.includes('private_session'),false);assert.equal(request.body.includes('nvidia-test-secret'),false);
    return response(feedback,{content:'```json\n'+JSON.stringify(feedback)+'\n```'});
  }});
  const out=await ai.generate(await report());assert.equal(calls,1);assert.equal(out.provider,'NVIDIA');assert.equal(out.status,'ready');
  assert.ok(out.feedback.attention.every(item=>item.evidence.length>0));assert.equal(JSON.stringify(out).includes('nvidia-test-secret'),false);
});

test('Nemotron disables reasoning and requests structured streamed feedback with token usage',async()=>{
  const ai=createNvidiaInsights({config:()=>({...nvidiaConfig(),model:'nvidia/nemotron-3.5-super-vl-120b-a12b',reasoningEffort:'none'}),fetchImpl:async(url,request)=>{
    const body=JSON.parse(request.body);assert.equal(body.reasoning_effort,'none');assert.equal(body.stream,true);
    assert.equal(body.stream_options.include_usage,true);assert.equal(body.response_format.type,'json_schema');
    assert.equal(body.response_format.json_schema.schema.properties.overview.maxLength,280);
    assert.equal(body.response_format.json_schema.schema.properties.reminders.maxItems,3);return response();
  }});
  assert.equal((await ai.generate(await report())).status,'ready');
});

test('healthy Groq completes without calling NVIDIA',async()=>{
  const primary=createGroqInsights({config:groqConfig,fetchImpl:async()=>response()});
  const fallback=createNvidiaInsights({config:nvidiaConfig,fetchImpl:unused});
  const out=await createFallbackInsights({primary,fallback}).generate(await report());
  assert.equal(out.provider,'Groq');assert.equal(out.status,'ready');assert.equal(out.fallback,undefined);
});

test('Groq rate limits, provider errors, timeouts and invalid completions all fail over once and cache NVIDIA results',async t=>{
  const failures={rate_limit:async()=>limited(60),upstream:async()=>({ok:false,status:500}),unauthorized:async()=>({ok:false,status:401}),
    timeout:async()=>{throw Object.assign(new Error('groq-test-secret'),{name:'TimeoutError'});},
    network:async()=>{throw Error('groq-test-secret');},malformed:async()=>response(null,{content:'invalid JSON'}),
    missing_sections:async()=>response({...feedback,assessments:{}}),truncated:async()=>response(null,{finish:'length',content:''})};
  for(const [name,fail] of Object.entries(failures))await t.test(name,async()=>{
    let primaryCalls=0,fallbackCalls=0;
    const primary=createGroqInsights({config:groqConfig,fetchImpl:async()=>{primaryCalls++;return fail();}});
    const fallback=createNvidiaInsights({config:nvidiaConfig,fetchImpl:async()=>{fallbackCalls++;return response();}});
    const ai=createFallbackInsights({primary,fallback}),source=await report();
    const out=await ai.generate(source);assert.equal(out.provider,'NVIDIA');assert.equal(out.status,'ready');assert.equal(out.fallback,true);
    assert.equal(primaryCalls,1);assert.equal(fallbackCalls,1);
    assert.equal((await ai.generate(source)).cached,true);assert.equal(primaryCalls,1);assert.equal(fallbackCalls,1);
  });
});

test('Groq cooldown skips failed primary calls across reports, then recovers for new data',async()=>{
  let clock=100000,primaryCalls=0,fallbackCalls=0;
  const primary=createGroqInsights({config:groqConfig,now:()=>clock,fetchImpl:async()=>++primaryCalls===1?limited(60):response()});
  const fallback=createNvidiaInsights({config:nvidiaConfig,now:()=>clock,minRequestIntervalMs:0,fetchImpl:async()=>{fallbackCalls++;return response();}});
  const ai=createFallbackInsights({primary,fallback}),source=await report();
  assert.equal((await ai.generate(source)).provider,'NVIDIA');
  source.current.totals.aboveRate=30;assert.equal((await ai.generate(source)).provider,'NVIDIA');
  assert.equal(primaryCalls,1);assert.equal(fallbackCalls,2);
  clock+=62000;source.current.totals.aboveRate=31;
  assert.equal((await ai.generate(source)).provider,'Groq');assert.equal(primaryCalls,2);assert.equal(fallbackCalls,2);
});

test('missing NVIDIA credentials preserve Groq-only behavior without external fallback requests',async()=>{
  const fallback=createNvidiaInsights({config:()=>({...nvidiaConfig(),key:''}),fetchImpl:unused});
  const primary=createGroqInsights({config:groqConfig,fetchImpl:async()=>limited(10)});
  assert.equal((await createFallbackInsights({primary,fallback}).generate(await report())).status,'waiting');
  const failing=createGroqInsights({config:groqConfig,fetchImpl:async()=>({ok:false,status:500})});
  await assert.rejects(createFallbackInsights({primary:failing,fallback}).generate(await report()),error=>error.code==='AI_UNAVAILABLE');
});

test('NVIDIA can operate when Groq has no key or is disabled; both providers can be disabled',async()=>{
  for(const config of [()=>({...groqConfig(),key:''}),()=>({...groqConfig(),enabled:false})]){
    const primary=createGroqInsights({config,fetchImpl:unused});
    const fallback=createNvidiaInsights({config:nvidiaConfig,fetchImpl:async()=>response()});
    const ai=createFallbackInsights({primary,fallback});assert.equal(ai.status().status,'available');
    assert.equal((await ai.generate(await report())).provider,'NVIDIA');
  }
  const primary=createGroqInsights({config:()=>({...groqConfig(),enabled:false}),fetchImpl:unused});
  const fallback=createNvidiaInsights({config:()=>({...nvidiaConfig(),enabled:false}),fetchImpl:unused});
  assert.equal((await createFallbackInsights({primary,fallback}).generate(await report())).status,'disabled');
});

test('both rate-limited providers expose the earliest retry time without polling or repeated upstream calls',async()=>{
  let clock=100000,primaryCalls=0,fallbackCalls=0;
  const primary=createGroqInsights({config:groqConfig,now:()=>clock,fetchImpl:async()=>{primaryCalls++;return limited(60);}});
  const fallback=createNvidiaInsights({config:nvidiaConfig,now:()=>clock,fetchImpl:async()=>++fallbackCalls===1?limited(20):response()});
  const ai=createFallbackInsights({primary,fallback}),source=await report();
  const out=await ai.generate(source);assert.equal(out.status,'waiting');assert.equal(out.retryAfter,21);
  await ai.generate(source);assert.equal(primaryCalls,1);assert.equal(fallbackCalls,1);
  clock+=22000;assert.equal((await ai.generate(source)).provider,'NVIDIA');assert.equal(primaryCalls,1);assert.equal(fallbackCalls,2);
});

test('concurrent fallback requests share one NVIDIA completion and never return malformed feedback',async()=>{
  let release,calls=0;const gate=new Promise(resolve=>release=resolve);
  const primary=createGroqInsights({config:groqConfig,fetchImpl:async()=>limited(60)});
  const fallback=createNvidiaInsights({config:nvidiaConfig,fetchImpl:async()=>{calls++;await gate;return response();}});
  const ai=createFallbackInsights({primary,fallback}),source=await report();
  const first=ai.generate(source),second=ai.generate(structuredClone(source));release();
  const results=await Promise.all([first,second]);assert.equal(calls,1);assert.ok(results.every(item=>item.status==='ready'));
  const invalid=createNvidiaInsights({config:nvidiaConfig,fetchImpl:async()=>response({...feedback,assessments:{}})});
  const broken=createGroqInsights({config:groqConfig,fetchImpl:async()=>({ok:false,status:500})});
  await assert.rejects(createFallbackInsights({primary:broken,fallback:invalid}).generate(source),error=>error.code==='AI_INVALID_RESPONSE'&&!error.message.includes('secret'));
});

test('the backend AI route uses NVIDIA only for server-rebuilt History reports',async t=>{
  const {route}=require('../../backend/node-red/api'),source=await report();let queried=false;
  t.mock.method(groqInsights,'status',()=>({status:'available',provider:'Groq'}));
  t.mock.method(groqInsights,'cached',()=>null);
  t.mock.method(groqInsights,'generate',async()=>{throw new AppError('AI_TIMEOUT','Primary timed out',504);});
  t.mock.method(nvidiaInsights,'status',()=>({status:'available',provider:'NVIDIA'}));
  t.mock.method(nvidiaInsights,'cached',()=>null);
  t.mock.method(nvidiaInsights,'generate',async selected=>{assert.equal(selected,source);return {status:'ready',provider:'NVIDIA',feedback};});
  const service={analytics:{report:async filters=>{queried=true;assert.equal(filters.completed_only,'1');return source;}}};
  const out=await route(service,{method:'POST',originalUrl:'/api/v1/reports/trends/insights',body:{filters:{device_id:'esp32_01'},report:{made_up:999}}},{},new Set());
  assert.equal(queried,true);assert.equal(out.status,'ready');assert.equal(out.provider,'NVIDIA');assert.equal(out.fallback,undefined);
});
