'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseEnv}=require('node:util');
const {createNvidiaKeyPool,parseNvidiaKeys,aiInsights,nvidiaInsights,REMINDERS}=require('../../backend/analytics/ai-insights');
const {history,record}=require('./analytics-fixtures');
const settings=(keys=['key-A','key-B','key-C'])=>({keys,model:'mistralai/mistral-large-4-1t-a52b',enabled:true,timeoutMs:12000,totalTimeoutMs:20000});
const feedback={overview:'Observe the saved sessions.',assessments:Object.fromEntries(['duration','exceedance','events','distribution','regions','angles','composition','vibration'].map(id=>[id,{title:'Review',text:'Choose a comfortable position when you feel tired.'}])),reminders:[REMINDERS[0]]};
const response=()=>({ok:true,status:200,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(feedback)}}]})});
async function report(){const {api}=await history([record('private-session')]);return api.report({device_id:'esp32_01',preset:'all',grouping:'session'});}
const changed=(source,n)=>{const copy=structuredClone(source);copy.current.totals.aboveRate=n;return copy;};
const keyOf=options=>options.headers.Authorization.replace('Bearer ','');

test('multiline env key lists accept the requested braces, quotes, newlines and trailing comma without evaluating code',()=>{
  const env=parseEnv(`NVIDIA_API_KEYS='{\n  "key-A",\n  "key-B",\n  "",\n  "key-A",\n}'`);
  assert.deepEqual(parseNvidiaKeys(env.NVIDIA_API_KEYS),['key-A','key-B']);
  assert.deepEqual(parseNvidiaKeys('["key-A", "key-B",]'),['key-A','key-B']);
  assert.deepEqual(parseNvidiaKeys('{"",}'),[]);
  for(const input of ['{"secret-key":1}','{secret-key,}','{"secret-key",42}',JSON.stringify(Array(33).fill('key'))]){
    assert.throws(()=>parseNvidiaKeys(input),error=>error.code==='AI_CONFIG_INVALID'&&!error.message.includes('secret-key'));
  }
  assert.equal(aiInsights,nvidiaInsights,'The live service has no Groq fallback');
});

test('new requests rotate A B C A immediately, while cache hits do not consume a key or advance the ring',async()=>{
  const seen=[],source=await report();const ai=createNvidiaKeyPool({config:()=>settings(),now:()=>100000,fetchImpl:async(url,options)=>{
    assert.equal(new URL(url).hostname,'integrate.api.nvidia.com');seen.push(keyOf(options));return response();
  }});
  assert.equal((await ai.generate(source)).status,'ready');assert.equal((await ai.generate(source)).cached,true);
  for(const rate of [31,32,33])assert.equal((await ai.generate(changed(source,rate))).status,'ready');
  assert.deepEqual(seen,['key-A','key-B','key-C','key-A']);
});

test('identical concurrent reports share one request and cache across the key list',async()=>{
  let calls=0,release;const gate=new Promise(resolve=>release=resolve),source=await report();
  const ai=createNvidiaKeyPool({config:()=>settings(),fetchImpl:async()=>{calls++;await gate;return response();}});
  const first=ai.generate(source),second=ai.generate(structuredClone(source));release();
  assert.ok((await Promise.all([first,second])).every(result=>result.status==='ready'));assert.equal(calls,1);
  assert.equal((await ai.generate(source)).cached,true);assert.equal(calls,1);
});

test('different requests queue behind occupied slots instead of returning an artificial cooldown',async()=>{
  let active=0,peak=0,release;const seen=[],gate=new Promise(resolve=>release=resolve),source=await report();
  const ai=createNvidiaKeyPool({config:()=>settings(),fetchImpl:async(url,options)=>{
    seen.push(keyOf(options));active++;peak=Math.max(peak,active);if(seen.length<=2)await gate;active--;return response();
  }});
  const results=[ai.generate(source),ai.generate(changed(source,30)),ai.generate(changed(source,31))];
  assert.equal(seen.length,2);release();assert.ok((await Promise.all(results)).every(result=>result.status==='ready'));
  assert.equal(peak,2);assert.deepEqual(seen,['key-A','key-B','key-C']);
});

test('a single healthy key handles successive reports without a fixed pause',async()=>{
  let calls=0;const source=await report(),ai=createNvidiaKeyPool({config:()=>settings(['one-key']),now:()=>100000,fetchImpl:async()=>{calls++;return response();}});
  await ai.generate(source);assert.equal((await ai.generate(changed(source,30))).status,'ready');assert.equal(calls,2);
});

test('a failed key gets one bounded failover to another NVIDIA key without leaking credentials',async t=>{
  for(const status of [401,403,500,503])await t.test(String(status),async()=>{
    const seen=[],ai=createNvidiaKeyPool({config:()=>settings(),fetchImpl:async(url,options)=>{seen.push(keyOf(options));return seen.length===1?{ok:false,status}:response();}});
    const result=await ai.generate(await report());assert.equal(result.status,'ready');assert.deepEqual(seen,['key-A','key-B']);
    assert.equal(result.diagnostics.attempts,2);assert.doesNotMatch(JSON.stringify(result),/key-A|key-B/);
  });
});
test('incomplete NVIDIA results retry as short validated JSON without caching the partial answer',async t=>{
  for(const [name,broken] of Object.entries({
    interrupted:()=>new Response('data: {"choices":[{"delta":{"content":"{"}}]}\n\n',{headers:{'Content-Type':'text/event-stream'}}),
    malformed:()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"overview":'}}]}),
    unsupported:()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...feedback,overview:'You sat for 999 hours.'})}}]})
  }))await t.test(name,async()=>{
    const requests=[],source=await report();
    const ai=createNvidiaKeyPool({config:()=>({...settings(),model:'nvidia/nemotron-3.5-super-vl-120b-a12b'}),fetchImpl:async(url,options)=>{
      requests.push(JSON.parse(options.body));
      return requests.length===1?broken():response();
    }});
    const result=await ai.generate(source);
    assert.equal(result.status,'ready');
    assert.equal(result.feedback.overview,feedback.overview);
    assert.deepEqual(requests.map(request=>request.stream),[true,false]);
    assert.equal(requests[1].stream_options,undefined);
    assert.deepEqual(requests[1].response_format,requests[0].response_format);
    assert.equal((await ai.generate(source)).cached,true);
    assert.equal(requests.length,2);
  });
});

test('incomplete replacements still fail validation and respect the request budget',async()=>{
  let calls=0;
  const ai=createNvidiaKeyPool({config:()=>settings(),maxAttempts:2,fetchImpl:async()=>{
    calls++;return Response.json({choices:[{finish_reason:'length',message:{content:JSON.stringify(feedback)}}]});
  }});
  const source=await report();
  await assert.rejects(ai.generate(source),error=>error.code==='AI_INVALID_RESPONSE');
  assert.equal(ai.cached(source),null);
  assert.equal(calls,2);
});

test('unsupported request parameters or account billing errors stop without wasting every key',async()=>{
  for(const status of [400,404,422,402]){
    let calls=0;const ai=createNvidiaKeyPool({config:()=>settings(),fetchImpl:async()=>{calls++;return {ok:false,status};}});
    await assert.rejects(ai.generate(await report()),error=>['AI_REQUEST_INVALID','AI_QUOTA_EXHAUSTED'].includes(error.code));
    assert.equal(calls,1);
  }
});

test('per-key timeout aborts the slow call and moves to the next key inside the total budget',async t=>{
  const keepAlive=setTimeout(()=>{},2000);t.after(()=>clearTimeout(keepAlive));const seen=[],start=Date.now();
  const ai=createNvidiaKeyPool({config:()=>({...settings(['key-A','key-B']),timeoutMs:20,totalTimeoutMs:150}),fetchImpl:async(url,options)=>{
    seen.push(keyOf(options));if(seen.length>1)return response();
    return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
  }});
  const result=await ai.generate(await report());assert.equal(result.status,'ready');assert.deepEqual(seen,['key-A','key-B']);assert.ok(Date.now()-start<1000);
});

test('the total budget caps successive timeouts instead of multiplying the timeout by every key',async t=>{
  const keepAlive=setTimeout(()=>{},2000);t.after(()=>clearTimeout(keepAlive));let calls=0;const start=Date.now();
  const ai=createNvidiaKeyPool({config:()=>({...settings(),timeoutMs:80,totalTimeoutMs:120}),fetchImpl:async(url,options)=>{
    calls++;return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
  }});
  await assert.rejects(ai.generate(await report()),error=>error.code==='AI_TIMEOUT');assert.ok(calls>=1&&calls<=2);assert.ok(Date.now()-start<1000);
});

test('NVIDIA 429 blocks the pool for Retry-After and never cycles keys to retry the account limit',async()=>{
  let clock=100000;const seen=[],source=await report();
  const ai=createNvidiaKeyPool({config:()=>settings(),now:()=>clock,fetchImpl:async(url,options)=>{
    seen.push(keyOf(options));return seen.length===1?{ok:false,status:429,headers:new Headers({'retry-after':'12'})}:response();
  }});
  const first=await ai.generate(source);assert.equal(first.status,'waiting');assert.equal(first.retryAfter,13);
  assert.equal((await ai.generate(changed(source,30))).status,'waiting');assert.deepEqual(seen,['key-A']);
  clock+=14000;assert.equal((await ai.generate(changed(source,30))).status,'ready');assert.deepEqual(seen,['key-A','key-B']);
  assert.equal((await ai.generate(changed(source,30))).cached,true);
});

test('Retry-After HTTP dates are respected and an already successful concurrent call is still returned',async()=>{
  let release,clock=Date.UTC(2026,11,3),calls=0;const gate=new Promise(resolve=>release=resolve),source=await report();
  const ai=createNvidiaKeyPool({config:()=>settings(),now:()=>clock,fetchImpl:async()=>{
    calls++;if(calls===1){await gate;return response();}
    return {ok:false,status:429,headers:new Headers({'retry-after':new Date(clock+10000).toUTCString()})};
  }});
  const success=ai.generate(source),limited=await ai.generate(changed(source,30));assert.equal(limited.retryAfter,11);
  release();assert.equal((await success).status,'ready');assert.equal((await ai.generate(source)).cached,true);
});

test('disabled or empty inventories never call a provider; changing inventory invalidates old cached results',async()=>{
  for(const config of [()=>({...settings(),enabled:false}),()=>settings([])]){
    const ai=createNvidiaKeyPool({config,fetchImpl:()=>assert.fail('Unexpected external call')});
    assert.ok(['disabled','not_configured'].includes((await ai.generate(await report())).status));
  }
  let keys=['key-A'],calls=0;const ai=createNvidiaKeyPool({config:()=>settings(keys),fetchImpl:async()=>{calls++;return response();}}),source=await report();
  await ai.generate(source);keys=['key-B'];assert.equal((await ai.generate(source)).cached,undefined);assert.equal(calls,2);
});
