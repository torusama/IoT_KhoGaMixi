'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {history,record}=require('./analytics-fixtures');
const {createGroqInsights,buildContext,aggregatePeriods,REMINDERS}=require('../../backend/analytics/ai-insights');
const {analyzeRequest}=require('../../backend/analytics/ai-request');
const settings=()=>({key:'unit-test-secret',model:'openai/gpt-oss-20b',enabled:true});
const feedback={overview:'Các phiên cho thấy bạn có một số khoảng lệch mốc khi học.',assessments:Object.fromEntries(['duration','exceedance','events','distribution','regions','angles','composition','vibration'].map(id=>[id,{title:'Chú ý thói quen trong các phiên',text:'Bạn có thể xem lại các phiên và điều chỉnh vị trí học tập thoải mái hơn.'}])),reminders:[REMINDERS[1]]};
const response=value=>({ok:true,status:200,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]})});
async function report(options={}){const {api}=await history([record('private_session_id',options)]);return api.report({device_id:'esp32_01',preset:'all',grouping:'session'});}

test('Groq is optional: missing key or disabled AI never invokes an external API',async()=>{
  for(const config of [()=>({...settings(),key:''}),()=>({...settings(),enabled:false})]){
    const ai=createGroqInsights({config,fetchImpl:()=>assert.fail('No external request expected')});
    assert.ok(['not_configured','disabled'].includes((await ai.generate(await report())).status));
  }
});
test('Groq receives only bounded aggregates, a user-focused prompt and strict structured output instructions',async()=>{
  const source=await report();source.notes='secret-user-note';source.api_key='never-send-this';source.current.raw=[{pitch:[1,2,3,4]}];
  const ai=createGroqInsights({config:settings,fetchImpl:async(url,request)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');assert.equal(request.headers.Authorization,'Bearer unit-test-secret');
    const body=JSON.parse(request.body);assert.equal(body.response_format.json_schema.strict,true);
    assert.equal(body.max_completion_tokens,2400);assert.equal(body.reasoning_effort,'low');
    assert.equal(body.model,'openai/gpt-oss-20b');assert.match(body.messages[0].content,/người dùng cuối/);assert.match(body.messages[0].content,/Không kết luận gù lưng/);
    const payload=body.messages.at(-1).content;for(const secret of ['private_session_id','esp32_01','secret-user-note','never-send-this','raw'])assert.equal(payload.includes(secret),false);
    const context=JSON.parse(payload);assert.equal(context.periods.length,1);assert.equal(context.facts.sessions.value,1);
    const assessments=body.response_format.json_schema.schema.properties.assessments;
    assert.deepEqual(assessments.required,context.charts.map(chart=>chart.id));
    for(const schema of Object.values(assessments.properties)){assert.deepEqual(schema.required,['title','text']);assert.equal(Object.hasOwn(schema.properties,'metric_ids'),false);}
    assert.equal(Object.hasOwn(body.response_format.json_schema.schema.properties,'limitations'),false);
    return response(feedback);
  }});
  const out=await ai.generate(source);assert.equal(out.status,'ready');assert.equal(out.feedback.attention.find(item=>item.chart.id==='exceedance').evidence[0].value,20);
  assert.equal(JSON.stringify(out).includes('unit-test-secret'),false);
});

test('period compaction represents the entire range and preserves weighted sums instead of truncating to recent rows',()=>{
  const rows=Array.from({length:301},(_,i)=>({sessionIds:['private_'+i],sessionCount:1,elapsedMs:(i+1)*200,validMs:(i+1)*100,
    metricMs:(i+1)*100,aboveMs:i%2?(i+1)*100:0,eventCount:i%3,aboveKnown:true,eventCountKnown:true}));
  const compact=aggregatePeriods(rows);assert.equal(compact.length,30);
  assert.equal(compact[0].firstPeriod,1);assert.equal(compact.at(-1).lastPeriod,301);
  for(const key of ['rowsCombined','sessionCount'])assert.equal(compact.reduce((sum,row)=>sum+row[key],0),301);
  for(const key of ['elapsedMs','validMs','metricMs','aboveMs','eventCount'])assert.equal(compact.reduce((sum,row)=>sum+row[key],0),rows.reduce((sum,row)=>sum+row[key],0));
  assert.equal(JSON.stringify(compact).includes('private_'),false);
  const first=compact[0];assert.equal(first.aboveRate,first.aboveMs/first.metricMs*100);assert.equal(first.eventRate,first.eventCount/(first.validMs/3600000));
  assert.deepEqual(aggregatePeriods([]),[]);
});
test('period compaction keeps unknown measurements null instead of converting missing events or reference to zeros',()=>{
  const [out]=aggregatePeriods([{sessionIds:['a'],validMs:1000,metricMs:1000,aboveMs:null,aboveKnown:false,eventCount:0,eventCountKnown:false},
    {sessionIds:['b'],validMs:1000,metricMs:1000,aboveMs:500,eventCount:2}],1);
  assert.equal(out.aboveMs,null);assert.equal(out.aboveRate,null);assert.equal(out.eventCount,null);assert.equal(out.eventRate,null);
  const [measurement]=aggregatePeriods([{sessionIds:['a'],validMs:1000,metricMs:0,aboveMs:null,eventCount:0}],1);
  assert.equal(measurement.aboveRate,null);assert.equal(measurement.eventRate,null);
});
test('AI context includes angle distributions, valid comparisons, observation-only vibration and explicit range coverage',async()=>{
  const source=await report();
  source.comparison={comparable:true,metrics:{aboveRate:{absolute:-5,previous:25},eventRate:{absolute:-1}}};
  source.previous={totals:{sessionCount:2,validMs:90000,aboveRate:25,eventRate:3}};
  source.vibration={eligibleCount:2,excludedCount:1,before:20,after:10,delta:-10,items:[{id:'private_event'}]};
  source.current.excluded=[{id:'private_excluded'}];
  const context=buildContext(source);
  assert.equal(context.coverage.allPeriodRowsRepresented,true);assert.equal(context.coverage.excludedAllocations,1);
  assert.equal(context.coverage.analyzedSessions,1);assert.equal(context.angleStatistics.length,7);
  assert.equal(context.facts.vibrationDelta.value,-10);assert.equal(context.previousPeriod.sessionCount,2);
  assert.equal(context.facts.eventRateChange.value,-1);assert.equal(context.thresholdsDeg[0],15);
  assert.equal(JSON.stringify(context).includes('private_'),false);
});
test('AI response diagnostics report real token usage and correct daily-request/minute-token header units',async()=>{
  const ai=createGroqInsights({config:settings,fetchImpl:async(url,request)=>{
    const result=response(feedback),json=result.json;result.json=async()=>({...await json(),usage:{prompt_tokens:2600,completion_tokens:700,total_tokens:3300,completion_tokens_details:{reasoning_tokens:200}}});
    result.headers=new Headers({'x-ratelimit-limit-requests':'1000','x-ratelimit-limit-tokens':'8000'});
    return result;
  }});
  const out=await ai.generate(await report());
  assert.equal(out.diagnostics.usage.promptTokens,2600);assert.equal(out.diagnostics.usage.reasoningTokens,200);
  assert.equal(out.diagnostics.limits.requestsPerDay,1000);assert.equal(out.diagnostics.limits.tokensPerMinute,8000);
  assert.ok(out.diagnostics.requestBytes>out.diagnostics.contextBytes);
  assert.equal(JSON.stringify(out.diagnostics).includes('unit-test-secret'),false);
});
test('rate-limit responses return a shared wait state and block retries until provider cooldown expires',async()=>{
  let calls=0,clock=100000;const ai=createGroqInsights({config:settings,now:()=>clock,fetchImpl:async()=>{calls++;return calls===1?{ok:false,status:429,headers:new Headers({'retry-after':'12.2'})}:response(feedback);}});
  const source=await report(),waiting=await ai.generate(source);
  assert.equal(waiting.status,'waiting');assert.equal(waiting.retryAfter,14);
  clock+=5000;source.current.totals.aboveRate=30;assert.equal((await ai.generate(source)).status,'waiting');assert.equal(calls,1);
  clock+=10000;assert.equal((await ai.generate(source)).status,'ready');assert.equal(calls,2);
});
test('null metrics and incomparable periods are not exposed as measured zeros or improvements',async()=>{
  const source=await report({reference:false,metricMs:0});source.current.totals.eventCountKnown=false;
  const context=buildContext(source);assert.equal(Object.hasOwn(context.facts,'aboveRate'),false);
  assert.equal(Object.hasOwn(context.facts,'eventCount'),false);assert.equal(Object.hasOwn(context.facts,'aboveRateChange'),false);
  assert.equal(context.facts.metricMs.value,0);assert.equal(context.comparison.comparable,false);
});
test('simultaneous and repeated requests for identical history reuse one completion',async()=>{
  let calls=0,release;const gate=new Promise(resolve=>release=resolve),source=await report();source.range.to-=10000;
  const ai=createGroqInsights({config:settings,minRequestIntervalMs:0,fetchImpl:async()=>{calls++;await gate;return response(feedback);}});
  const a=ai.generate(source),b=ai.generate(structuredClone(source));release();await Promise.all([a,b]);assert.equal(calls,1);
  const unchanged=structuredClone(source);unchanged.updatedAt+=1000;unchanged.range.to+=1000;
  assert.equal((await ai.generate(unchanged)).cached,true);assert.equal(calls,1);
  unchanged.current.totals.aboveRate=30;await ai.generate(unchanged);assert.equal(calls,2);
});
test('unsupported evidence, malformed output and provider failures never become user feedback',async()=>{
  for(const value of [{...feedback,assessments:{}},{...feedback,reminders:['Nghỉ sau 30 phút.']},{...feedback,overview:'Bạn có 99 giờ ngồi lệch.'},...['(Không thêm)','Đợt này kéo dài hơn hai tiếng.','Tư thế không ổn định.'].map(text=>({...feedback,assessments:{...feedback.assessments,exceedance:{title:'Review',text}}})),{overview:'unfinished'},null]){
    const ai=createGroqInsights({config:settings,fetchImpl:async()=>response(value)});
    await assert.rejects(ai.generate(await report()),error=>['AI_INVALID_RESPONSE','AI_UNAVAILABLE'].includes(error.code));
  }
  let calls=0;const ai=createGroqInsights({config:settings,fetchImpl:async()=>{calls++;return {ok:false,status:429,json:async()=>({error:'unit-test-secret'})};}});
  assert.equal((await ai.generate(await report())).status,'waiting');assert.equal(calls,1);
  const slow=createGroqInsights({config:settings,fetchImpl:async()=>{throw Object.assign(new Error('unit-test-secret'),{name:'TimeoutError'});}});
  await assert.rejects(slow.generate(await report()),error=>error.code==='AI_TIMEOUT'&&!error.message.includes('unit-test-secret'));
});

test('source remains explicit in metadata without requiring technical labels in the user-facing overview',async()=>{
  const source=await report();source.source='simulated';
  const ai=createGroqInsights({config:settings,fetchImpl:async()=>response(feedback)});
  const out=await ai.generate(source);assert.equal(out.status,'ready');assert.equal(out.source,'simulated');
  assert.equal(out.feedback.overview,feedback.overview);assert.equal(out.feedback.attention.find(item=>item.chart.id==='exceedance').chart.id,'exceedance');
});

test('internal interpretation instructions are rejected rather than presented as awkward user advice',async()=>{
  const source=await report();
  for(const text of ['Thời gian mỗi lần theo dõi khác nhau, không nhất định là ngồi liên tục.','Số liệu không chứng minh bạn đã ngồi liên tục.','Không nên dùng số liệu này để khẳng định bạn đã ngồi liên tục.','Không nên suy ra các mức còn lại chia đều.','Không dùng góc tuyệt đối để kết luận vùng nào ngồi sai.']){
    const value={...feedback,assessments:{...feedback.assessments,duration:{title:'Thời gian mỗi lần theo dõi',text}}};
    await assert.rejects(createGroqInsights({config:settings,fetchImpl:async()=>response(value)}).generate(source),error=>error.code==='AI_INVALID_RESPONSE');
  }
  const value={...feedback,assessments:{...feedback.assessments,duration:{title:'Thời gian mỗi lần theo dõi',text:'Nếu ngồi học lâu và thấy mỏi, bạn nên nghỉ một chút hoặc đổi tư thế.'}}};
  const result=await createGroqInsights({config:settings,fetchImpl:async()=>response(value)}).generate(source);
  assert.equal(result.feedback.attention.find(item=>item.chart.id==='duration').text,value.assessments.duration.text);
});

test('AI feedback can cover six distinct charts with evidence validated against each chart',async()=>{
  const source=await report();source.current.habits.distribution={binsMs:[100,200,300,400,0,0],coverageMs:1000,metricMs:1000};
  const context=buildContext(source),charts=context.charts.slice(0,6);
  const six={...feedback,assessments:Object.fromEntries(charts.map(chart=>[chart.id,{title:chart.label,text:'Xem số liệu của biểu đồ để chú ý thói quen phù hợp.'}]))};
  const ai=createGroqInsights({config:settings,fetchImpl:async()=>response(six)});
  const out=await ai.generate(source);assert.equal(out.feedback.attention.length,6);
  assert.deepEqual(out.feedback.attention.map(item=>item.chart.id),charts.map(chart=>chart.id));
  for(const item of out.feedback.attention)assert.ok(item.evidence.every(fact=>charts.find(chart=>chart.id===item.chart.id).metric_ids.includes(fact.id)));
  const bad={...six,assessments:{...six.assessments,duration:undefined}};
  await assert.rejects(createGroqInsights({config:settings,fetchImpl:async()=>response(bad)}).generate(source),error=>error.code==='AI_INVALID_RESPONSE');
});

test('extra or repeated model fields cannot duplicate charts or replace server-selected evidence',async()=>{
  const source=await report();
  const value={...feedback,attention:Array(10).fill({chart_id:'fake',metric_ids:['made_up_metric']}),reminders:[...REMINDERS,REMINDERS[0]],
    assessments:{...feedback.assessments,exceedance:{...feedback.assessments.exceedance,metric_ids:['made_up_metric']}}};
  const out=await createGroqInsights({config:settings,fetchImpl:async()=>response(value)}).generate(source);
  assert.equal(out.status,'ready');assert.equal(out.feedback.reminders.length,3);
  assert.equal(new Set(out.feedback.attention.map(item=>item.chart.id)).size,out.feedback.attention.length);
  assert.equal(JSON.stringify(out.feedback).includes('made_up_metric'),false);
});
test('in-flight requests and low remaining token budgets wait without sending additional completions',async()=>{
  let release,calls=0,clock=100000;
  const gate=new Promise(resolve=>release=resolve),source=await report();
  const ai=createGroqInsights({config:settings,now:()=>clock,fetchImpl:async()=>{
    calls++;await gate;const out=response(feedback),json=out.json;out.json=async()=>({...await json(),usage:{prompt_tokens:4000}});
    out.headers=new Headers({'x-ratelimit-remaining-tokens':'1000','x-ratelimit-reset-tokens':'30s'});return out;
  }});
  const first=ai.generate(source),other=structuredClone(source);other.current.totals.aboveRate=30;
  assert.equal((await ai.generate(other)).status,'waiting');assert.equal(calls,1);
  release();await first;clock+=20000;assert.equal((await ai.generate(other)).status,'waiting');assert.equal(calls,1);
  assert.equal((await ai.generate(source)).cached,true,'Identical history still uses cache during account cooldown');
});
test('distribution and rate extremes are derived from displayed chart data with real coverage',async()=>{
  const source=await report();source.current.habits.distribution={binsMs:[200,500,0,100,0,0],coverageMs:800,metricMs:1000};
  source.current.rows=[{...source.current.rows[0],aboveRate:10},{...source.current.rows[0],aboveRate:50}];
  const context=buildContext(source);assert.equal(context.facts.highestPeriodRate.value,50);assert.equal(context.facts.lowestPeriodRate.value,10);
  assert.equal(context.facts.dominantDeviationMs.value,500);assert.equal(context.facts.dominantDeviationRate.value,62.5);
  assert.ok(context.charts.find(chart=>chart.id==='distribution').metric_ids.includes('dominantDeviationMs'));
});
test('plain-language evidence preserves actual reference deviations, angle variation and distribution coverage',async()=>{
  const source=await report();
  source.current.totals.angles.forEach((angle,i)=>{angle.absoluteDeviation=13.456-i;angle.standardDeviation=7.891-i/2;});
  source.current.habits.distribution={binsMs:[200,500,0,100,0,0],coverageMs:800,metricMs:1000};
  const context=buildContext(source),out=await createGroqInsights({config:settings,fetchImpl:async()=>response(feedback)}).generate(source);
  const labels=out.feedback.attention.flatMap(item=>[item.chart.label,...item.evidence.map(fact=>fact.label)]).join(' ');
  assert.doesNotMatch(labels,/độ lệch chuẩn|lệch tuyệt đối|phần có phân bố|giờ đo hợp lệ|P[1-4]|sự kiện|khác ban đầu|tư thế ban đầu|mức (đã )?đặt|cúi lâu/i);
  assert.equal(out.feedback.attention.find(item=>item.chart.id==='exceedance').title,'Thời gian ngồi lệch khỏi tư thế chuẩn');
  const region=out.feedback.attention.find(item=>item.chart.id==='regions').evidence;
  const variation=out.feedback.attention.find(item=>item.chart.id==='angles').evidence;
  assert.equal(region.length,4);assert.equal(variation.length,4);
  assert.ok(out.feedback.attention.every(item=>item.title===item.chart.label),'Headings stay readable even if a provider rewrites them using jargon');
  for(let i=0;i<4;i++){
    assert.equal(region[i].value,Math.round(source.current.totals.angles[i].absoluteDeviation*1000)/1000);
    assert.equal(variation[i].value,Math.round(source.current.totals.angles[i].standardDeviation*1000)/1000);
  }
  assert.equal(context.facts.eventCount.unit,'lần');assert.equal(context.facts.eventRate.unit,'lần/giờ');
  assert.equal(context.facts.dominantDeviationRate.value,62.5);
  assert.equal(context.facts.distributionCoverageMs.value,800,'The denominator remains measured distribution time, not the whole session');
});
test('both providers receive concrete natural-language examples and the same conditional slouching reminder',async()=>{
  const {createNvidiaInsights}=require('../../backend/analytics/ai-insights');
  for(const create of [createGroqInsights,createNvidiaInsights]){
    const ai=create({config:settings,fetchImpl:async(url,request)=>{
      const messages=JSON.parse(request.body).messages;
      const example=JSON.parse(messages.find(message=>message.role==='assistant').content);
      assert.match(example.assessments.duration.text,/Có buổi bạn theo dõi lâu hơn những buổi khác/);
      assert.match(example.assessments.duration.text,/Nếu ngồi học lâu và thấy mỏi/);
      assert.doesNotMatch(JSON.stringify(example),/không nhất định|ngồi liên tục|cảm giác thoải mái của cơ thể/);
      assert.equal(example.assessments.exceedance.title,'Thời gian ngồi lệch khỏi tư thế chuẩn');
      assert.match(example.assessments.exceedance.text,/khi nhận ra mình đang ngồi khom quá mức/);
      assert.match(example.reminders[0],/^Khi nhận ra mình đang ngồi khom quá mức/);
      assert.doesNotMatch(JSON.stringify(example),/cúi lâu|khác ban đầu|mức (đã )?đặt/);
      assert.equal(JSON.parse(messages[1].content).example_only,true);
      assert.equal(JSON.parse(messages.at(-1).content).facts.sessions.value,1,'Actual evidence stays separate from the example');
      return response(feedback);
    }});
    assert.equal((await ai.generate(await report())).status,'ready');
  }
});
test('AI request rebuilds real reports server-side and keeps browser Demo in its isolated pipeline',async()=>{
  const source=await report();let queries=0;
  const ai={status:()=>({status:'available'}),generate:async value=>({selected:value.current.totals.sessionCount,source:value.source})};
  const analytics={report:async query=>{queries++;assert.equal(query.completed_only,'1');assert.equal(query.device_id,'esp32_01');return source;}};
  const real=await analyzeRequest(analytics,{filters:{device_id:'esp32_01'},report:{current:{totals:{sessionCount:999}}}},ai);
  assert.equal(real.selected,1);assert.equal(queries,1);
  const demo=await analyzeRequest(analytics,{preview:{sessions:[],filters:{preset:'all'}}},ai);
  assert.equal(demo.selected,0);assert.equal(demo.source,'simulated');assert.equal(queries,1);
});

test('backend AI endpoint routes selected filters through History rather than trusting submitted metrics',async t=>{
  const {aiInsights}=require('../../backend/analytics/ai-insights'),{route}=require('../../backend/node-red/api');
  const source=await report();let queried=false;
  t.mock.method(aiInsights,'status',()=>({status:'available'}));
  t.mock.method(aiInsights,'generate',async selected=>{assert.equal(selected,source);return {status:'ready',feedback};});
  const service={analytics:{report:async filters=>{queried=true;assert.equal(filters.device_id,'esp32_01');assert.equal(filters.completed_only,'1');return source;}}};
  const result=await route(service,{method:'POST',originalUrl:'/api/v1/reports/trends/insights',body:{filters:{device_id:'esp32_01',preset:'7d'},report:{made_up:999}}},{},new Set());
  assert.equal(queried,true);assert.equal(result.status,'ready');
});
