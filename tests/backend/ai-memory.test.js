'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createAnalysisMemory,numericVector,cosine}=require('../../backend/analytics/ai-memory');
const {createAnalysisJobs}=require('../../backend/analytics/ai-jobs');
const {buildContext,createNvidiaKeyPool,REMINDERS}=require('../../backend/analytics/ai-insights');
const {history,record}=require('./analytics-fixtures');
const {requestScope,analyzeRequest}=require('../../backend/analytics/ai-request');
const {DAY,dayStart}=require('../../backend/analytics/time');
const feedback={overview:'Observe your saved posture.',assessments:Object.fromEntries(['duration','exceedance','events','distribution','regions','angles','composition','vibration'].map(id=>[id,{title:'Review',text:'Change position when you feel tired.'}])),reminders:[REMINDERS[0]],memory_summary:'Several sustained deviations were recorded. Pay attention to comfortable study habits.'};
const response=()=>({ok:true,status:200,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(feedback)}}]})});
async function fixture(t){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'spt-ai-memory-'));
  t.after(async()=>{assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir())+path.sep));await fs.rm(directory,{recursive:true,force:true});});
  const {api}=await history(Array.from({length:9},(_,i)=>record('private_'+i,{start:dayStart('2026-11-05')+i*DAY})));
  const full=await api.report({device_id:'esp32_01',preset:'custom',from:'2026-11-05',to:'2026-11-13',grouping:'day',completed_only:'1'});
  const part=structuredClone(full);part.range.to=dayStart('2026-11-11');part.current.rows=full.current.rows.slice(0,6);
  part.current.totals.sessionCount=6;part.current.totals.sessionIds=part.current.totals.sessionIds.slice(0,6);
  part.sessions=full.sessions.filter(item=>item.start<part.range.to);part.current.habits.sessions=part.current.habits.sessions.filter(item=>item.start<part.range.to);
  const file=path.join(directory,'memory.json');return {full,part,file,memory:createAnalysisMemory({file}),directory};
}
const planFor=(memory,report,extra={})=>memory.prepare({scope:'owner-a',report,context:buildContext(report),revision:'v1',model:'test-model',...extra});
async function remember(memory,report,plan){return memory.save({scope:'owner-a',report,context:buildContext(report),revision:'v1',model:'test-model',plan,result:{status:'ready',provider:'NVIDIA',generatedAt:1,feedback:{overview:feedback.overview,attention:[],reminders:feedback.reminders},memorySummary:feedback.memory_summary}});}

test('saved AI summary and verified facts survive restart, without raw MPU or credential storage',async t=>{
  const {part,file,memory}=await fixture(t),plan=await planFor(memory,part);await remember(memory,part,plan);
  const next=await planFor(createAnalysisMemory({file}),part);assert.equal(next.exact.status,'ready');assert.equal(next.exact.persisted,true);
  const data=JSON.parse(await fs.readFile(file,'utf8')),entry=data.entries[0];
  assert.equal(entry.summary,feedback.memory_summary);assert.equal(entry.facts.sessions.value,6);assert.equal(entry.vector.length,96);
  assert.doesNotMatch(JSON.stringify(data),/Bearer|nvapi-|pitch_deg|GROQ_API_KEY|NVIDIA_API_KEYS/);
});

test('range 5-10 is reused for 5-13 only when every covered row remains unchanged',async t=>{
  const {part,full,memory}=await fixture(t);await remember(memory,part,await planFor(memory,part));
  const next=await planFor(memory,full);assert.equal(next.reusedRows,6);assert.equal(next.context.memory.newPeriodRows,3);
  assert.equal(next.context.memory.items[0].usage,'unchanged_prefix');assert.equal(next.context.facts.sessions.value,9);
  const changed=structuredClone(full);changed.current.rows[2].aboveRate=99;
  const revised=await planFor(memory,changed);assert.equal(revised.reusedRows,0);assert.equal(revised.context.memory,undefined);
});

test('source, device, viewer, configuration, grouping, prompt and model are hard retrieval boundaries',async t=>{
  const {part,full,memory}=await fixture(t);await remember(memory,part,await planFor(memory,part));
  for(const mutate of [r=>r.source='simulated',r=>r.deviceId='another-device',r=>r.groups=[{id:'different-reference'}],r=>r.grouping='session']){
    const other=structuredClone(full);mutate(other);const next=await planFor(memory,other);assert.equal(next.reusedRows,0);assert.equal(next.context.memory,undefined);
  }
  for(const extra of [{scope:'owner-b'},{revision:'v2'},{model:'other-model'}]){
    const next=await planFor(memory,full,extra);assert.equal(next.reusedRows,0);assert.equal(next.context.memory,undefined);
  }
});

test('vector retrieval finds earlier summaries as background, never as extra current measurements or future evidence',async t=>{
  const {part,full,memory}=await fixture(t);await remember(memory,part,await planFor(memory,part));
  const newer=structuredClone(full);newer.range.from=part.range.to;newer.current.rows=full.current.rows.slice(6);
  const next=await planFor(memory,newer);assert.equal(next.reusedRows,0);assert.equal(next.context.memory.items.length,1);
  assert.equal(next.context.memory.items[0].usage,'background_only_do_not_add_to_current_totals');
  assert.equal(next.context.facts.sessions.value,9);assert.ok(cosine(numericVector(buildContext(part)),numericVector(buildContext(part)))>0.99);
  const earlier=structuredClone(full);earlier.range.from-=20*DAY;earlier.range.to=part.range.from;
  assert.equal((await planFor(memory,earlier)).context.memory,undefined);assert.equal(await memory.previous('owner-a',earlier),null);
});

test('concurrent saves remain valid and malformed memory is not silently overwritten',async t=>{
  const {part,full,memory,file}=await fixture(t);
  const otherProcess=createAnalysisMemory({file});
  await Promise.all([remember(memory,part,await planFor(memory,part)),remember(otherProcess,full,await planFor(otherProcess,full))]);
  assert.equal(JSON.parse(await fs.readFile(file,'utf8')).entries.length,2);
  await fs.writeFile(file,'invalid memory');await assert.rejects(planFor(memory,full),error=>error.code==='AI_MEMORY_UNAVAILABLE');
  assert.equal(await fs.readFile(file,'utf8'),'invalid memory');
});

test('NVIDIA pool sends previous summary and only new timeline rows, then serves exact persistent results after restart',async t=>{
  const {part,full,memory,file}=await fixture(t),contexts=[];
  const config=()=>({keys:['test-key'],model:'test-model',enabled:true,timeoutMs:1000,totalTimeoutMs:2000});
  const fetchImpl=async(url,request)=>{const body=JSON.parse(request.body);contexts.push(JSON.parse(body.messages.at(-1).content));assert.equal(body.messages[0].content.includes('BỘ NHỚ:'),false);return response();};
  const ai=createNvidiaKeyPool({config,memory,fetchImpl});
  const first=await ai.generate(part,{scope:'owner-a'});assert.equal(first.diagnostics.memory.saved,true);
  assert.equal(contexts[0].periods.length,6);
  const next=await ai.generate(full,{scope:'owner-a'});assert.equal(next.diagnostics.memory.reusedRows,6);assert.equal(contexts[1].periods.length,3);
  assert.equal(contexts[1].memory.items[0].summary,feedback.overview);assert.equal(contexts[1].facts.sessions.value,9);
  assert.ok(Buffer.byteLength(JSON.stringify(contexts[1]))<Buffer.byteLength(JSON.stringify(buildContext(full))),'Summary retrieval must reduce the actual context size, not duplicate all old labels and measurements');
  assert.doesNotMatch(JSON.stringify(contexts),/private_|test-key|device_id|pitch_deg/);
  const restarted=createNvidiaKeyPool({config,memory:createAnalysisMemory({file}),fetchImpl:()=>assert.fail('Exact saved result should not call NVIDIA')});
  assert.equal((await restarted.generate(full,{scope:'owner-a'})).persisted,true);
});

test('failed generation never creates a summary and can return a labeled earlier assessment',async t=>{
  const {part,full,memory}=await fixture(t),config=()=>({keys:['test-key'],model:'test-model',enabled:true,timeoutMs:1000,totalTimeoutMs:2000});
  const ai=createNvidiaKeyPool({config,memory,maxAttempts:1,fetchImpl:async()=>response()});await ai.generate(part,{scope:'owner-a'});
  const failed=createNvidiaKeyPool({config,memory,maxAttempts:1,fetchImpl:async()=>({ok:false,status:500})});
  await assert.rejects(failed.generate(full,{scope:'owner-a'}),error=>error.previous?.range.to===part.range.to);
});

test('jobs return immediately, coalesce identical work and enforce viewer scope while work finishes independently',async()=>{
  let release,calls=0;const gate=new Promise(resolve=>release=resolve),jobs=createAnalysisJobs();
  const initial=jobs.start({scope:'a',fingerprint:'same',run:async()=>{calls++;await gate;return {status:'ready',feedback:{overview:'Done'}};}});
  assert.equal(initial.status,'processing');assert.equal(jobs.start({scope:'a',fingerprint:'same',run:()=>assert.fail()}).jobId,initial.jobId);
  assert.throws(()=>jobs.poll(initial.jobId,'b'),error=>error.code==='AI_JOB_NOT_FOUND');
  await Promise.resolve();assert.equal(calls,1);release();await new Promise(resolve=>setImmediate(resolve));assert.equal(jobs.poll(initial.jobId,'a').status,'ready');
  assert.equal(jobs.start({scope:'a',fingerprint:'same',run:()=>assert.fail('Completed analysis must be reused')}).status,'ready');
});

test('failed jobs stay failed on navigation and only an explicit retry starts another completion',async()=>{
  const jobs=createAnalysisJobs();let calls=0;
  const run=async()=>{calls++;return {status:'failed',error:{code:'AI_TIMEOUT',message:'Timed out'}};};
  const first=jobs.start({scope:'a',fingerprint:'data',run});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(jobs.poll(first.jobId,'a').status,'failed');assert.equal(jobs.start({scope:'a',fingerprint:'data',run}).status,'failed');assert.equal(calls,1);
  assert.equal(jobs.start({scope:'a',fingerprint:'data',retry:true,run}).status,'processing');await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);
});

test('clock-only report refreshes reuse identity but edited numbers invalidate it',async t=>{
  const {full}=await fixture(t),{analysisFingerprint}=require('../../backend/analytics/ai-insights');
  full.range.to-=3600000;
  const refreshed=structuredClone(full);refreshed.updatedAt+=120000;refreshed.range.to+=120000;
  assert.equal(analysisFingerprint(full),analysisFingerprint(refreshed));
  refreshed.current.rows[0].aboveMs+=1000;assert.notEqual(analysisFingerprint(full),analysisFingerprint(refreshed));
});

test('assessment view/job keys change with model and reasoning settings, not just the data',async t=>{
  const {full}=await fixture(t),{analysisCacheKey}=require('../../backend/analytics/ai-insights');
  const model=process.env.NVIDIA_MODEL,effort=process.env.NVIDIA_REASONING_EFFORT;
  try{
    process.env.NVIDIA_MODEL='test-model-a';process.env.NVIDIA_REASONING_EFFORT='none';const first=analysisCacheKey(full);
    process.env.NVIDIA_MODEL='test-model-b';assert.notEqual(analysisCacheKey(full),first);
    process.env.NVIDIA_MODEL='test-model-a';process.env.NVIDIA_REASONING_EFFORT='low';assert.notEqual(analysisCacheKey(full),first);
  }finally{if(model===undefined)delete process.env.NVIDIA_MODEL;else process.env.NVIDIA_MODEL=model;if(effort===undefined)delete process.env.NVIDIA_REASONING_EFFORT;else process.env.NVIDIA_REASONING_EFFORT=effort;}
});

test('async report route returns persistent assessments immediately without creating a loading job',async()=>{
  let calls=0;const ai={status:()=>({status:'available'}),recall:async()=>({status:'ready',persisted:true,feedback:{overview:'Already saved'}}),generate:()=>{calls++;assert.fail('No provider call');}};
  const result=await analyzeRequest({report:async()=>({current:{}})},{async:true,filters:{device_id:'saved-device'}},ai);
  assert.equal(result.status,'ready');assert.equal(result.persisted,true);assert.equal(calls,0);
});

test('async report route polls without rebuilding History and reports failed jobs rather than hanging',async()=>{
  let calls=0;const report={range:{},current:{},groups:[]};
  const ai={status:()=>({status:'available'}),generate:async()=>{throw Object.assign(Error('Retry later'),{code:'AI_TIMEOUT'});}};
  const input={async:true,filters:{device_id:'test-device'}};
  const first=await analyzeRequest({report:async()=>{calls++;return report;}},input,ai);assert.equal(first.status,'processing');
  await new Promise(resolve=>setImmediate(resolve));const result=await analyzeRequest(null,{...input,jobId:first.jobId},ai);
  assert.equal(result.status,'failed');assert.equal(result.error.code,'AI_TIMEOUT');assert.equal(calls,1);
  assert.notEqual(requestScope({preview:{memory_scope:'browser_one_123'}}),requestScope({preview:{memory_scope:'browser_two_123'}}));
});
