'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {FileStore}=require('../../backend/integrations/firebase/store');
const {HistoryDataService}=require('../../backend/analytics/history-service');
const {AnalyticsRecorder}=require('../../backend/analytics/recorder');
const {normalizeSession,normalizeFrames,intervalPieces}=require('../../backend/analytics/adapter');
const {emptyTotals,mergeTotals,results,addAngle}=require('../../backend/analytics/statistics');
const {analyzeVibrations}=require('../../backend/analytics/vibration');
const {comparison}=require('../../backend/analytics/insights');
const {dayStart,dayKey,weekKey,period}=require('../../backend/analytics/time');
const {relativeAngles}=require('../../backend/logic/reference');
const {buildContext}=require('../../backend/analytics/ai-insights');
const {snapshot}=require('./helpers');

const {record,frame,history,vibrationFixture}=require('./analytics-fixtures');
const report=api=>api.report({device_id:'esp32_01',preset:'all',grouping:'day'});

test('F04 sums unequal durations before dividing: 27/90 = 30%',async()=>{
  const {api}=await history([record('a',{validMs:3600000,aboveMs:720000}),record('b',{validMs:1800000,aboveMs:900000})]);
  const r=await report(api);assert.equal(r.current.totals.aboveRate,30);assert.equal(r.current.totals.validMs,5400000);assert.equal(r.current.rows[0].aboveRate,30);
});
test('F04 empty history and zero valid duration return null ratios',async()=>{
  const empty=await report((await history([])).api);assert.equal(empty.current.totals.sessionCount,0);assert.equal(empty.current.totals.aboveRate,null);
  const zero=await report((await history([record('zero',{validMs:0,metricMs:0,aboveMs:0,elapsedMs:1000})])).api);assert.equal(zero.current.totals.aboveRate,null);assert.equal(zero.current.totals.eventRate,null);assert.equal(zero.current.totals.invalidMs,1000);
});
test('F04 does not use zero as a replacement for unavailable reference data',async()=>{
  const r=await report((await history([record('measurement',{reference:false,metricMs:0})])).api);
  assert.equal(r.current.totals.aboveRate,null);assert.equal(r.current.totals.metricCoverageRate,0);assert.equal(r.current.totals.angles[0].median,null);
});
test('F04 deduplicates timestamps, sorts samples, and invalidates conflicting duplicate frames',()=>{
  const s=record(),a=frame(s,0),b=frame(s,100),bad={...a,pitch_deg:[60,22,12,5]};
  const n=normalizeFrames([b,a,a,{t_mono_us:NaN}],normalizeSession(s));assert.equal(n.frames.length,2);assert.equal(n.duplicates,1);assert.equal(n.rejected,1);assert.ok(n.frames[0].t_mono_us<n.frames[1].t_mono_us);
  const conflict=normalizeFrames([a,bad,b],normalizeSession(s));assert.equal(intervalPieces(conflict.frames[0],b,normalizeSession(s))[0].totals.validMs,0);
});
test('F04 excludes missing sensors, NaN, explicit gaps and abnormal sample gaps from valid time',()=>{
  const r=record(),s=normalizeSession(r),a=frame(r,0);
  for(const b of [frame(r,100,[52,null,12,5],{sensor_quality:['OK','MISSING','OK','OK']}),frame(r,100,[NaN,22,12,5]),frame(r,100,undefined,{sample_gap_before:true}),frame(r,1000)]){
    const t=intervalPieces(a,b,s)[0].totals;assert.equal(t.validMs,0);assert.ok(t.invalidMs>0);
  }
});
test('F04 splits only valid measured intervals at local midnight; weeks start Monday',()=>{
  const r=record('midnight',{start:dayStart('2026-12-03')-60,validMs:100}),s=normalizeSession(r);
  const pieces=intervalPieces(frame(r,0),frame(r,100),s);assert.deepEqual(pieces.map(p=>p.ms),[60,40]);assert.deepEqual(pieces.map(p=>p.day),['2026-12-02','2026-12-03']);
  assert.equal(weekKey(dayStart('2026-12-06')),'2026-11-30');
});
test('F04 weights angle distributions by measured time and wraps relative angles',()=>{
  const t=emptyTotals();addAngle(t.angles[0],10,900,0);addAngle(t.angles[0],20,100,0);
  const out=results(t).angles[0];assert.ok(out.mean>10&&out.mean<12);assert.equal(out.median,10.5);assert.equal(out.absoluteDeviation,11);assert.equal(out.amplitude,10);
  const r=record();const pieces=intervalPieces(frame(r,0,[179,-179,0,0]),frame(r,100,[179,-179,0,0]),normalizeSession(r));assert.ok(Math.abs(results(pieces[0].totals).angles[4].mean+2)<1e-6);
});
test('F04 event IDs are scoped per session, posture and motor tests are not prolonged events',async()=>{
  const a=record('a'),b=record('b'),e={event_id:'same',event_seq:1,type:'prolonged',vibrated:false,started_at_mono_us:1001000};
  const {api}=await history([a,b],{a:{events:{one:e,two:{...e,event_seq:2},posture:{...e,event_id:'posture',type:'posture'},test:{...e,event_id:'test',type:'reminder',origin:'test',vibrated:true}}},b:{events:{one:e}}});
  const r=await report(api);assert.equal(r.current.totals.eventCount,2);assert.equal(r.current.totals.vibrationCount,0);assert.equal(r.vibration.items.length,0);
});
test('F04 real/simulated sources remain separate and do not fall back on failures',async()=>{
  const {api}=await history([record('real'),record('simulated',{simulated:true})]);assert.equal((await report(api)).current.totals.sessionCount,1);
  assert.equal((await api.report({device_id:'esp32_01',preset:'all',source:'simulated'})).current.totals.sessionCount,1);
  api.store.list=async()=>{throw new Error('permission_denied');};api.cache.clear();await assert.rejects(report(api),/permission_denied/);
});
test('F04 mixed RMS and legacy P1 sessions keep separate distributions and omit combined AI facts',async()=>{
  const legacy=record('legacy'),rms=record('rms');
  rms.final.metric='rms_reference_deviation';rms.final.metric_version=1;
  rms.final.deviation_stats.metric='rms_reference_deviation';rms.final.deviation_stats.metric_version=1;
  rms.final.histogram_ms=[60000,0,0,0,0,0];
  rms.latest_summary=structuredClone(rms.final);
  const {api}=await history([legacy,rms]);
  const report=await api.report({device_id:'esp32_01',preset:'all',grouping:'day'});
  assert.equal(report.current.habits.distribution,null);
  assert.equal(report.current.totals.deviationBinsMs,null);
  assert.equal(report.current.rows[0].deviationBinsMs,null);
  assert.deepEqual(report.current.habits.distributionsByMetric.map(item=>[item.metric,item.metricVersion]).sort(),
    [['rms_reference_deviation',1],['upper_reference_deviation','legacy_p1_only']]);
  assert.ok(report.warnings.some(warning=>/metric\/version khác nhau/.test(warning)));
  const context=buildContext(report);
  assert.equal(Object.hasOwn(context.facts,'dominantDeviationMs'),false);
  assert.equal(context.distribution,null);
});
test('F04 incomplete sessions are explicit; missing previous periods produce no fake percent',async()=>{
  const r=await report((await history([record('current',{incomplete:true})])).api);assert.equal(r.current.totals.incompleteCount,1);assert.equal(r.comparison.comparable,false);assert.equal(r.comparison.metrics.aboveRate.relativePercent,null);
});
test('F04 comparison refuses changed references or thresholds and zero previous denominator',()=>{
  const a={sessionCount:1,groups:['same'],aboveRate:20,eventRate:0,validMs:60000},b={...a,aboveRate:0};
  assert.equal(comparison(a,b).metrics.aboveRate.relativePercent,null);assert.equal(comparison(a,{...b,groups:['changed']}).comparable,false);
  assert.notDeepEqual(normalizeSession(record()).totals.groups,normalizeSession(record('x',{threshold:20})).totals.groups);
});
test('F04 today uses the same elapsed portion of the previous day',()=>{
  const now=dayStart('2026-12-03')+5*3600000,r=period({preset:'today'},now);
  assert.equal(r.to-r.from,r.previousTo-r.previousFrom);assert.equal(dayKey(r.previousFrom),'2026-12-02');
});
test('F04 legacy midnight sessions are not divided equally over days',async()=>{
  const r=await report((await history([record('legacy',{start:dayStart('2026-12-03')-30000,validMs:60000})])).api);
  assert.equal(r.current.totals.validMs,60000);assert.ok(r.current.excluded.some(x=>x.id==='legacy'));assert.ok(r.current.rows.every(row=>row.validMs===0));
});
test('F04 daily sidecar persists and resumes without duplicate time after restart',async()=>{
  const {store}=await history([]),r=record('new',{start:dayStart('2026-12-03')-60,validMs:200});
  let recorder=new AnalyticsRecorder(store,updates=>store.update(updates));await recorder.record(r,frame(r,0));await recorder.record(r,frame(r,100),true);
  recorder=new AnalyticsRecorder(store,updates=>store.update(updates));await recorder.record(r,frame(r,100));await recorder.record(r,frame(r,200),true);
  const days=await store.get('sessions/new/analytics_v1/days');assert.equal(days['2026-12-02'].validMs,60);assert.equal(days['2026-12-03'].validMs,140);
});
test('F04 waits for a stored device threshold before backfilling early reference intervals',async()=>{
  const r=record('threshold'),unknown={...r,final:null,latest_summary:null};
  const {store}=await history([]),recorder=new AnalyticsRecorder(store,updates=>store.update(updates));
  await recorder.record(unknown,frame(r,0));await recorder.record(unknown,frame(r,100),true);
  const path='sessions/threshold/analytics_v1/days/'+dayKey(r.meta.started_at_ms);
  assert.equal((await store.get(path)).aboveKnown,false);
  await recorder.summary(unknown,r.final);
  const bucket=await store.get(path);assert.equal(bucket.aboveKnown,true);assert.equal(bucket.aboveMs,100);
});
test('F04 a midnight session contributes only today\'s measured intervals to today',async()=>{
  const start=dayStart('2026-12-03')-100,r=record('cross',{start,validMs:300,aboveMs:300});
  const {store,api}=await history([r]);const recorder=new AnalyticsRecorder(store,updates=>store.update(updates));
  for(const ms of [0,100,200,300])await recorder.record(r,frame(r,ms),ms===300);
  api.service.now=()=>dayStart('2026-12-03')+300;
  const out=await api.report({device_id:'esp32_01',preset:'today',grouping:'day'});
  assert.equal(out.current.totals.validMs,200);assert.equal(out.current.rows.find(row=>row.key==='2026-12-03').validMs,200);
});
test('F04 invalid filter dates and unavailable history do not create empty success reports',async()=>{
  const {api}=await history([]);await assert.rejects(api.report({device_id:'esp32_01',preset:'custom',from:'2026-02-30',to:'2026-03-01'}),error=>error.code==='INVALID_QUERY');
  await assert.rejects(api.report({device_id:'esp32_01',grouping:'invalid'}),error=>error.code==='INVALID_QUERY');
});
test('F04 Demo preview uses the same pipeline without writing to history',async()=>{
  const {previewReport}=require('../../backend/analytics/preview'),{DemoSession}=require('../../backend/analytics/demo-session');const start=dayStart('2026-12-02');
  const recorder=new DemoSession({id:'demo_one',start,reference:[0,0,0,0]});
  [{t:start,pitch:[0,0,0,0]},{t:start+100,pitch:[40,0,0,0]},{t:start+200,pitch:[40,0,0,0]}].forEach(sample=>recorder.record(sample));
  const first=JSON.parse(JSON.stringify(recorder.finish(start+200)));
  const out=await previewReport({sessions:[first],filters:{preset:'all',grouping:'session'}});
  assert.equal(out.storage,'memory');assert.equal(out.source,'simulated');assert.equal(out.current.totals.validMs,200);assert.equal(out.current.totals.aboveRate,50);assert.equal(out.preview,true);
  assert.equal(out.current.rows.length,1);
  const second=new DemoSession({id:'demo_two',start:start+1000,reference:[0,0,0,0]});
  second.record({t:start+1000,pitch:[5,0,0,0]});second.record({t:start+1100,pitch:[5,0,0,0]});
  const report=await previewReport({sessions:[first,second.finish(start+1100)],filters:{preset:'all',grouping:'session'}});
  assert.equal(report.current.rows.length,2);assert.equal(report.current.totals.validMs,300);
  assert.ok(Math.abs(report.current.rows[0].angles[0].mean-20)<0.001);
  assert.ok(Math.abs(report.current.rows[1].angles[0].mean-5)<0.001);
  assert.equal(report.angleTimeline,undefined);
  const daily=await previewReport({sessions:[first,second.finish(start+1100)],filters:{preset:'all',grouping:'day'}});
  assert.equal(daily.current.rows.filter(row=>row.sessionCount).length,1);assert.equal(daily.current.rows[0].validMs,300);
  assert.ok(Math.abs(daily.current.totals.aboveRate-100/3)<0.001);
});
test('F04 Demo recorder excludes gaps, freezes the reference and retains the whole session',async()=>{
  const {DemoSession}=require('../../backend/analytics/demo-session'),{previewReport}=require('../../backend/analytics/preview');const start=dayStart('2026-12-02'),reference=[0,0,0,0];
  const recorder=new DemoSession({id:'demo_long',start,reference});reference[0]=100;
  for(let i=0;i<=1200;i++)recorder.record({t:start+i*100,pitch:[40,0,0,0],gapBefore:i===500});
  const record=recorder.finish(start+120000);
  assert.equal(record.final.valid_measurement_ms,119900);
  assert.equal(record.config_snapshot.reference.pitch_deg[0],0);
  assert.equal(Object.values(record.analytics_v1.days)[0].validMs,119900);
  assert.equal(record.keyframes,undefined);
  const out=await previewReport({sessions:[record],filters:{preset:'all',grouping:'session'}});
  assert.equal(out.current.totals.aboveRate,100);assert.equal(out.current.totals.validMs,119900);
  await assert.rejects(previewReport({sessions:[{...record,final:null}]}),error=>error.code==='INVALID_QUERY');
});
test('F04 history view can exclude active sessions without changing stored History',async()=>{
  const {api}=await history([record('saved'),record('active',{incomplete:true})]);
  const out=await api.report({device_id:'esp32_01',preset:'all',grouping:'session',completed_only:'1'});
  assert.deepEqual(out.current.rows.map(row=>row.key),['saved']);
  const all=await api.report({device_id:'esp32_01',preset:'all',grouping:'session'});
  assert.equal(all.current.rows.length,2);
});
test('F04 previous calendar week aligns seven completed daily buckets with the week before',async()=>{
  const {period,weekKey,DAY}=require('../../backend/analytics/time'),now=dayStart('2026-12-03')+12*3600000;
  const range=period({preset:'lastweek'},now);
  assert.equal(range.to,dayStart(weekKey(now)));assert.equal(range.to-range.from,7*DAY);
  assert.equal(range.previousTo,range.from);assert.equal(range.previousTo-range.previousFrom,7*DAY);assert.equal(range.incomplete,false);
});
test('F04 before/after uses two continuous weighted windows and excludes motor duration',()=>{
  const {s,frames,event}=vibrationFixture(),out=analyzeVibrations(s,frames,[event,event]);
  assert.equal(out.eligibleCount,1);assert.equal(out.before,20);assert.equal(out.after,5);assert.equal(out.delta,-15);assert.equal(out.distribution.decreased,1);
});
test('F04 starts the after window after the final pulse of a reminder', () => {
  const { r, s, frames, event } = vibrationFixture();
  const duringMotor = frames.map(sample => sample.t_mono_us >= 16500000 && sample.t_mono_us < 16900000
    ? frame(r, (sample.t_mono_us - s.startUs) / 1000, [62, 22, 12, 5]) : sample);
  const out = analyzeVibrations(s, duringMotor, [{ ...event, ended_at_mono_us: 16900000 }]);
  assert.equal(out.eligibleCount, 1);
  assert.equal(out.after, 5);
});
test('consecutive reminders persist only their own analysis window on arrival', async () => {
  const { r, frames, event } = vibrationFixture();
  const store = await new FileStore().init();
  const writes = [];
  const recorder = new AnalyticsRecorder(store, async updates => {
    writes.push(Object.keys(updates));
    await store.update(updates);
  });
  await recorder.record(r, frames[0]);
  const root = `sessions/${r.meta.session_id}/analytics_v1/event_windows`;
  await recorder.event(r, event);
  await recorder.event(r, { ...event, event_id: 'second' });
  assert.deepEqual(writes, [[`${root}/auto`], [`${root}/second`]]);
  await recorder.close();
  assert.deepEqual(Object.keys(await store.get(root)), ['auto', 'second']);
});
test('F04 excludes manual/test motors from the automatic population',()=>{
  const {s,frames,event}=vibrationFixture();const out=analyzeVibrations(s,frames,[{...event,origin:'manual'},{...event,event_id:'test',origin:'test'}]);assert.equal(out.items.length,0);
});
test('F04 rejects vibration without timestamp, near session edges or with overlapping windows',()=>{
  const {s,frames,event}=vibrationFixture();
  assert.equal(analyzeVibrations(s,frames,[{...event,vibrated_at_mono_us:undefined}]).items[0].reasonCode,'timestamp_missing');
  assert.equal(analyzeVibrations(s,frames,[{...event,vibrated_at_mono_us:2000000}]).items[0].reasonCode,'partial_window');
  const overlap=analyzeVibrations(s,frames,[event,{...event,event_id:'other',vibrated_at_mono_us:17000000}]);assert.equal(overlap.eligibleCount,0);assert.ok(overlap.items.every(x=>x.reasonCode==='overlap'));
});
test('F04 rejects sparse keyframes, reference changes and missing data around vibration',()=>{
  const {s,frames,event}=vibrationFixture();assert.equal(analyzeVibrations(s,frames.filter((_,i)=>i%50===0),[event]).items[0].reasonCode,'data_gap');
  const changed=structuredClone(frames);changed[120].reference_rev='other';assert.equal(analyzeVibrations(s,changed,[event]).items[0].reasonCode,'config_changed');
});
