'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DemoSession}=require('../../backend/analytics/demo-session');
const {previewReport}=require('../../backend/analytics/preview');
const {buildContext}=require('../../backend/analytics/ai-insights');
const {AnalyticsRecorder}=require('../../backend/analytics/recorder');
const {history,record,frame}=require('./analytics-fixtures');
const {compactTimeline}=require('../../backend/analytics/posture-timeline');

test('saved posture timeline keeps all sensor regions and chronological changes, with gaps excluded',async()=>{
  const start=Date.now()-180000,recorder=new DemoSession({id:'timeline_demo',start,reference:[0,0,0,0]});
  for(let elapsed=0;elapsed<=120000;elapsed+=100){
    if(elapsed>30000&&elapsed<60000)continue;
    recorder.record({t:start+elapsed,pitch:elapsed<60000?[10,5,-5,0]:[30,15,-10,5]});
  }
  const saved=recorder.finish(start+120000);
  const report=await previewReport({sessions:[saved],filters:{preset:'all',grouping:'session'}});
  const context=buildContext(report),series=context.postureSeries[0];
  assert.equal(series.sessionMean.length,7);assert.ok(series.windows.length>=2);
  assert.ok(series.windows[0].angles[0].mean<series.windows.at(-1).angles[0].mean);
  assert.ok(series.windows.some(window=>window.invalidMs>0));
  assert.equal(series.reference.length,7);
  assert.equal(JSON.stringify(context).includes('timeline_demo'),false);
  assert.ok(series.windows.at(-1).angles[2].mean<0);
  assert.equal(context.postureComparison.withinSessions[0].regions.length,4);
  assert.equal(context.postureComparison.withinSessions[0].regions[0].direction,'farther_from_reference');
});

test('timeline persistence survives recorder restart without double-counting measured time',async()=>{
  const session=record('timeline_real',{start:100000,validMs:1000});const {store}=await history([session]);
  let recorder=new AnalyticsRecorder(store,updates=>store.update(updates));
  await recorder.record(session,frame(session,0),true);
  await recorder.record(session,frame(session,100),true);
  recorder=new AnalyticsRecorder(store,updates=>store.update(updates));
  await recorder.record(session,frame(session,100),true);
  await recorder.record(session,frame(session,200),true);
  const buckets=Object.values(await store.get('sessions/timeline_real/analytics_v1/posture_timeline'));
  assert.equal(buckets.reduce((sum,bucket)=>sum+bucket.validMs,0),200);
  const timeline=compactTimeline(buckets,session.meta.started_at_ms);
  assert.equal(timeline[0].angles.length,7);assert.equal(timeline[0].validMs,200);
  assert.ok(Math.abs(timeline[0].angles[0].mean-52)<1e-9);
});
