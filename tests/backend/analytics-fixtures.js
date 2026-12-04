'use strict';
const {FileStore}=require('../../backend/integrations/firebase/store');
const {HistoryDataService}=require('../../backend/analytics/history-service');
const {normalizeSession}=require('../../backend/analytics/adapter');
const {dayStart}=require('../../backend/analytics/time');
const {relativeAngles}=require('../../backend/logic/reference');
const {snapshot}=require('./helpers');
function record(name='session_a',options={}) {
  const start=options.start??dayStart('2026-12-02')+12*3600000,valid=options.validMs??60000,elapsed=options.elapsedMs??valid,metric=options.metricMs??valid;
  const config=snapshot(options.reference!==false);if(options.referenceRev){config.reference_rev=options.referenceRev;config.reference.reference_rev=options.referenceRev;}
  const angleStats=[32,22,12,5,10,10,7].map(value=>({mean_deg:value,min_deg:value,max_deg:value,sin_ms:Math.sin(value*Math.PI/180)*valid,cos_ms:Math.cos(value*Math.PI/180)*valid}));
  const summary={elapsed_ms:elapsed,valid_measurement_ms:valid,valid_metric_ms:metric,invalid_ms:elapsed-valid,coverage_start_mono_us:1000000,coverage_end_mono_us:1000000+elapsed*1000,
    angle_stats:{pitch:angleStats.slice(0,4),relative:angleStats.slice(4)},deviation_stats:options.reference===false?null:{reference_rev:config.reference_rev,metric:'upper_reference_deviation',threshold_deg:options.threshold??15,above_threshold_ms:options.aboveMs??12000,posture_event_count:4}};
  return {meta:{session_id:name,device_id:'esp32_01',boot_id:'boot_1',mode:options.reference===false?'measurement_only':'reference',started_at_ms:start,started_at_mono_us:1000000,ended_at_ms:start+elapsed,status:options.incomplete?'running':'stopped',simulated:!!options.simulated},config_snapshot:config,
    final:options.incomplete?null:summary,latest_summary:summary};
}
function frame(session,ms,pitch=[52,22,12,5],overrides={}) {
  const s=normalizeSession(session);
  return {...s.config,reference:undefined,distances_mm:undefined,t_mono_us:s.startUs+ms*1000,sample_seq:ms+1,pitch_deg:pitch,relative_deg:relativeAngles(pitch),sensor_quality:['OK','OK','OK','OK'],measurement_valid:true,metric_valid:true,...overrides};
}
async function history(records,extras={}) {
  const store=await new FileStore().init(),updates={...extras};
  for(const r of records){updates[`sessions/${r.meta.session_id}`]={...r,...extras[r.meta.session_id]};updates[`device_sessions/esp32_01/${r.meta.session_id}`]=true;}
  // Per-session extras are merged before writing to the real storage interface.
  for(const key of Object.keys(updates))if(!key.includes('/'))delete updates[key];
  await store.update(updates);
  const service={store,now:()=>dayStart('2026-12-04'),sessionInfo:id=>Promise.resolve(store.data.sessions[id])};
  return {store,api:new HistoryDataService(service)};
}
function vibrationFixture() {
  const r=record('vibration',{validMs:40000,aboveMs:10000}),s=normalizeSession(r),frames=[];
  for(let ms=0;ms<=40000;ms+=100)frames.push(frame(r,ms,[ms<15500?52:37,22,12,5]));
  const event={event_id:'auto',type:'reminder',origin:'automatic',vibrated:true,started_at_mono_us:16000000,vibrated_at_mono_us:16000000,event_seq:1};
  return {r,s,frames,event};
}

module.exports={record,frame,history,vibrationFixture};
