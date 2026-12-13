'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {analyzeVibrations,DEFAULTS}=require('../../backend/analytics/vibration');
const {AnalyticsRecorder}=require('../../backend/analytics/recorder');
const {DemoSession}=require('../../backend/analytics/demo-session');
const {previewReport,previewDetail}=require('../../backend/analytics/preview');
const {normalizeSession}=require('../../backend/analytics/adapter');
const {record,frame,history}=require('./analytics-fixtures');

test('two-second motor pulses are excluded completely and recorded windows extend through the real after period',async()=>{
  const r=record('long_pulse',{validMs:40000}),session=normalizeSession(r);
  const event={event_id:'motor',type:'reminder',origin:'automatic',vibrated:true,started_at_mono_us:16000000,
    vibrated_at_mono_us:16000000,ended_at_mono_us:18000000,duration_ms:2000};
  const frames=Array.from({length:401},(_,i)=>frame(r,i*100,[i<150?52:i<170?100:37,22,12,5]));
  const out=analyzeVibrations(session,frames,[event]).items[0];
  assert.equal(out.eligible,true);assert.equal(out.before,20);assert.equal(out.after,5);assert.equal(out.afterStartsSeconds,2);
  const {store}=await history([r]),recorder=new AnalyticsRecorder(store,updates=>store.update(updates));
  for(const value of frames.filter(value=>value.t_mono_us<=18000000))await recorder.record(r,value);
  await recorder.event(r,event);
  const window=await store.get('sessions/long_pulse/analytics_v1/event_windows/motor');
  assert.ok(window.until>=event.ended_at_mono_us+DEFAULTS.afterMs*1000);
  await recorder.close();
});

test('explicit Demo history includes labeled simulated vibration and real computed before/after; normal Demo recording does not invent vibration',async()=>{
  const start=Date.now()-120000;
  const demo=new DemoSession({id:'with_motor',start,reference:[0,0,0,0],simulateVibration:true});
  const normal=new DemoSession({id:'without_motor',start,reference:[0,0,0,0]});
  for(let ms=0;ms<=90000;ms+=200){const sample={t:start+ms,pitch:Array(4).fill(ms<35000?30:5)};demo.record(sample);normal.record(sample);}
  const saved=demo.finish(start+90000);
  const report=await previewReport({sessions:[saved],filters:{preset:'all',grouping:'session'}});
  assert.equal(report.vibration.items.length,1);assert.equal(report.vibration.items[0].simulated,true);
  assert.equal(report.vibration.eligibleCount,1);assert.ok(report.vibration.after<report.vibration.before);
  const detail=await previewDetail({sessions:[saved],detail_session_id:'with_motor'});
  assert.equal(detail.preview,true);assert.ok(detail.vibration.items[0].series.length>0);
  await assert.rejects(previewDetail({sessions:[saved],detail_session_id:'another_session'}),{code:'SESSION_NOT_FOUND'});
  await assert.rejects(previewDetail({sessions:[{...saved,meta:{...saved.meta,simulated:false}}],detail_session_id:'with_motor'}),{code:'INVALID_QUERY'});
  assert.equal(Object.values(normal.finish(start+90000).events).some(event=>event.vibrated),false);
});
