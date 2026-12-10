'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {record,history,frame}=require('./analytics-fixtures');
const {savedBoutMs}=require('../../backend/analytics/habits');
const {normalizeSession}=require('../../backend/analytics/adapter');
const {AnalyticsRecorder}=require('../../backend/analytics/recorder');
const {dayStart}=require('../../backend/analytics/time');
const {DemoSession}=require('../../backend/analytics/demo-session');
const {previewReport}=require('../../backend/analytics/preview');
const query={device_id:'esp32_01',preset:'all',grouping:'session'};

test('habit composition conserves recorded time across reference, missing and measurement-only sessions',async()=>{
  const a=record('a',{validMs:1000,metricMs:800,aboveMs:200,elapsedMs:1200});a.final.histogram_ms=[200,200,200,200,0,0];
  const b=record('b',{validMs:3000,aboveMs:1500});b.final.histogram_ms=[1000,0,500,500,500,500];
  const c=record('c',{reference:false,validMs:500,metricMs:0,elapsedMs:600,aboveMs:0});
  const {api}=await history([a,b,c]);const out=await api.report(query),h=out.current.habits;
  assert.deepEqual(h.composition.map(item=>item.ms),[2100,1700,700,300]);
  assert.equal(h.composition.reduce((sum,item)=>sum+item.ms,0),out.current.totals.elapsedMs);
  assert.equal(h.averageSessionMs,1600);assert.equal(h.longestSessionMs,3000);
  assert.deepEqual(h.distribution.binsMs,[1200,200,700,700,500,500]);assert.equal(h.distribution.coverageMs,3800);
  for(const session of h.sessions)assert.equal(session.composition.reduce((sum,item)=>sum+item.ms,0),session.elapsedMs);
});
test('legacy missing histograms and unknown exceedance stay unclassified instead of looking healthy',async()=>{
  const a=record('unknown',{validMs:1000,aboveMs:0});delete a.final.deviation_stats.above_threshold_ms;
  const {api}=await history([a]);const {habits}= (await api.report(query)).current;
  assert.deepEqual(habits.composition.map(item=>item.ms),[0,0,1000,0]);
  assert.equal(habits.distribution.coverageMs,0);assert.equal(habits.longestBoutMs,null);
  assert.equal(habits.distribution.binsMs.reduce((a,b)=>a+b,0),0);
});
test('longest saved bouts deduplicate revisions, ignore motor tests and preserve unknown duration',async()=>{
  const a=record('events',{validMs:60000,aboveMs:40000});
  const event={event_id:'one',event_seq:1,type:'posture',started_at_mono_us:1000000,ended_at_mono_us:11000000,duration_ms:10000};
  const {api}=await history([a],{events:{events:{one:event,newer:{...event,event_seq:2,ended_at_mono_us:31000000,duration_ms:30000},
    manual:{...event,event_id:'manual',origin:'manual',ended_at_mono_us:61000000,duration_ms:60000},
    open:{...event,event_id:'open',ended_at_mono_us:null,duration_ms:50000}}}});
  const out=await api.report(query);assert.equal(out.current.habits.longestBoutMs,30000);
  const session=normalizeSession(a);
  assert.equal(savedBoutMs({...event,ended_at_mono_us:31000000,duration_ms:30000},session,a.meta.started_at_ms+10000,a.meta.started_at_ms+20000),10000);
  assert.equal(savedBoutMs({...event,duration_ms:11000},session,0,Infinity),null);
  assert.equal(savedBoutMs({...event,ended_at_mono_us:null},session,0,Infinity),null);
  assert.equal(savedBoutMs({...event,type:'prolonged',ended_reason:'hold_met'},session,0,Infinity),null);
  const alertOnly = record('alert_only');
  delete alertOnly.final.deviation_stats;
  const alertHistory = await history([alertOnly], {alert_only: {events: {one: {...event, type:'prolonged', ended_reason:'hold_met'}}}});
  const alertReport = (await alertHistory.api.report(query)).current;
  assert.equal(alertReport.totals.eventCount, 1);
  assert.equal(alertReport.habits.longestBoutMs, null);
});
test('histograms split at midnight and canonical summaries never double-count daily distributions',async()=>{
  const start=dayStart('2026-12-03')-60,r=record('cross',{start,validMs:100,aboveMs:100});r.final.histogram_ms=[0,0,0,0,100,0];
  const {store,api}=await history([r]),recorder=new AnalyticsRecorder(store,updates=>store.update(updates));
  await recorder.record(r,frame(r,0));await recorder.record(r,frame(r,100),true);
  const all=await api.report(query);assert.equal(all.current.habits.distribution.coverageMs,100);
  api.service.now=()=>dayStart('2026-12-03')+100;
  const today=await api.report({...query,preset:'today',grouping:'day'});
  assert.equal(today.current.habits.distribution.coverageMs,40);assert.equal(today.current.habits.distribution.binsMs[4],40);
});
test('Demo persists real threshold bouts and histogram summaries through the shared History analyzer',async()=>{
  const start=dayStart('2026-12-02'),recorder=new DemoSession({id:'demo_habits',start,reference:[0,0,0,0]});
  for(let i=0;i<=400;i++)recorder.record({t:start+i*100,pitch:i<300?[20,20,20,20]:[0,0,0,0]});
  const record=JSON.parse(JSON.stringify(recorder.finish(start+40000)));
  const report=await previewReport({sessions:[record],filters:{preset:'all',grouping:'session'}}),h=report.current.habits;
  assert.equal(h.longestBoutMs,30000);assert.equal(h.distribution.coverageMs,40000);
  assert.deepEqual(h.distribution.binsMs,[10000,0,0,0,30000,0]);
  assert.equal(report.current.totals.eventCount,0,'Threshold crossings must not become firmware prolonged events');
  assert.equal(report.current.totals.angles[0].absoluteDeviation,15);assert.equal(report.current.totals.angles[0].referenceWeightMs,40000);
});

test('sample-history opt-in simulates prolonged events only after a continuous 30-second threshold bout',async()=>{
  const start=dayStart('2026-12-02');
  const recorder=new DemoSession({id:'demo_prolonged',start,reference:[0,0,0,0],simulateProlonged:true});
  for(let i=0;i<=1000;i++) {
    // First 20-second bout is too short; the second lasts 40 seconds.
    const high=i<200||i>=300&&i<700;
    recorder.record({t:start+i*100,pitch:high?[20,20,20,20]:[0,0,0,0]});
  }
  const record=JSON.parse(JSON.stringify(recorder.finish(start+100000)));
  const simulated=Object.values(record.events).filter(event=>event.type==='prolonged');
  assert.equal(simulated.length,1);assert.equal(simulated[0].duration_ms,40000);
  assert.equal(simulated[0].origin,'demo_simulator');assert.equal(simulated[0].simulated,true);assert.equal(simulated[0].vibrated,false);
  assert.equal(record.config_snapshot.demo_prolonged_hold_ms,30000);
  const report=await previewReport({sessions:[record],filters:{preset:'all',grouping:'session'}});
  assert.equal(report.current.totals.eventCount,1);assert.equal(report.current.totals.eventRate,36);
  assert.equal(report.current.totals.vibrationCount,0);assert.equal(report.current.totals.postureCount,2);
});
test('sample-history prolonged rule cannot bridge a gap or work without a reference',()=>{
  const start=dayStart('2026-12-02');
  for(const reference of [[0,0,0,0],null]) {
    const recorder=new DemoSession({id:'demo_gap',start,reference,simulateProlonged:true});
    for(let i=0;i<=400;i++)recorder.record({t:start+i*100,pitch:[20,20,20,20],gapBefore:i===200});
    const record=recorder.finish(start+40000);
    assert.equal(Object.values(record.events).filter(event=>event.type==='prolonged').length,0);
  }
});
