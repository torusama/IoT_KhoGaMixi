'use strict';
const { normalizeFrames, validFrame, uniqueEvents } = require('./adapter');
const {
  evaluateFrame, evaluateLegacyP1Frame, LEGACY_P1_METRIC, referenceMatches, MAX_SAMPLE_GAP_US
} = require('../logic/reference');
const { finite } = require('./time');
const DEFAULTS = {beforeMs:10000,afterMs:10000,motorExclusionMs:500,unchangedDeg:0.5,maxGapUs:MAX_SAMPLE_GAP_US};
const REASONS = {
  timestamp_missing:'Không có timestamp rung hoặc kích hoạt được ghi rõ.',reference_missing:'Không có mốc cá nhân khớp cấu hình phiên.',
  partial_window:'Sự kiện gần đầu/cuối phiên, thiếu cửa sổ đối chiếu.',data_gap:'Cửa sổ thiếu mẫu hợp lệ hoặc có khoảng mất dữ liệu.',
  overlap:'Cửa sổ chồng với một lần rung khác.',config_changed:'Mốc hoặc cấu hình trong cửa sổ đã thay đổi.',
  no_automatic_events:'Không có sự kiện rung tự động được lưu.',not_reference:'Phiên chỉ đo, không có chỉ số độ lệch so với mốc.'
};
function evaluateMetric(frame, session) {
  return session.metric === LEGACY_P1_METRIC
    ? evaluateLegacyP1Frame(frame, session.config, session.meta.mode)
    : evaluateFrame(frame, session.config, session.meta.mode);
}
function isAutomatic(event) { return ['reminder','prolonged'].includes(event.type) && event.vibrated===true && !['manual','test'].includes(event.origin); }
function eventAnchor(event) {
  if(finite(event.vibrated_at_mono_us))return {us:event.vibrated_at_mono_us,quality:'confirmed'};
  if(finite(event.triggered_at_mono_us))return {us:event.triggered_at_mono_us,quality:'trigger_only'};
  return null;
}
function motorDurationUs(event, minimumMs = DEFAULTS.motorExclusionMs) {
  const anchor = eventAnchor(event);
  const elapsed = anchor && finite(event.ended_at_mono_us) ? Math.max(0, event.ended_at_mono_us - anchor.us) : 0;
  const reported = finite(event.duration_ms) ? Math.max(0, event.duration_ms) * 1000 : 0;
  return Math.max(minimumMs * 1000, reported, elapsed);
}
function motorExclusionEnd(event, anchorUs, minimumMs = DEFAULTS.motorExclusionMs) {
  return anchorUs + motorDurationUs(event, minimumMs);
}
function windowMean(frames,start,end,session,config) {
  let weight=0,sum=0;
  for(let i=1;i<frames.length;i++) {
    const a=frames[i-1],b=frames[i],left=Math.max(start,a.t_mono_us),right=Math.min(end,b.t_mono_us);
    if(right<=left)continue;
    if(!validFrame(a,session)||!validFrame(b,session)||a.metric_valid!==true||b.metric_valid!==true||b.sample_gap_before||b.t_mono_us-a.t_mono_us>config.maxGapUs)return null;
    const value=evaluateMetric(a,session).deviation?.value_deg;
    if(!finite(value))return null;
    weight+=right-left;sum+=value*(right-left);
  }
  return weight >= end-start-1 && weight>0?sum/weight:null;
}
function analyzeVibrations(session,frames,events,options={}) {
  const config={...DEFAULTS,...options};
  const normalized=normalizeFrames(frames,session).frames, candidates=uniqueEvents(events).filter(isAutomatic);
  // All motor events can contaminate a window, including manual/test vibration.
  const motors=uniqueEvents(events).filter(event=>event.vibrated===true).map(event=>({event,anchor:eventAnchor(event)}));
  const items=candidates.map(event=>{
    const anchor=eventAnchor(event), item={id:event.event_id,eligible:false,anchorUs:anchor?.us??null,timestampQuality:anchor?.quality??null,simulated:event.simulated===true||session.simulated===true,before:null,after:null,delta:null,direction:null};
    let reason;
    const a=anchor?.us-config.beforeMs*1000,b=motorExclusionEnd(event,anchor?.us,config.motorExclusionMs),c=b+config.afterMs*1000;
    item.afterStartsSeconds=anchor?(b-anchor.us)/1000000:null;
    if(!anchor) reason='timestamp_missing';
    else if(session.meta.mode!=='reference')reason='not_reference';
    else if(!referenceMatches(session.config))reason='reference_missing';
    else if(a<session.startUs || c>session.startUs+(session.summary?.elapsed_ms||0)*1000)reason='partial_window';
    else if(motors.some(other=>other.event.event_id!==event.event_id && other.anchor && motorExclusionEnd(other.event,other.anchor.us,config.motorExclusionMs)>a && other.anchor.us<c))reason='overlap';
    else if(normalized.some(frame=>frame.t_mono_us>=a&&frame.t_mono_us<=c&&['config_rev','reference_rev','geometry_rev','calibration_rev'].some(key=>frame[key]!==session.config[key])))reason='config_changed';
    else {
      item.before=windowMean(normalized,a,anchor.us,session,config); item.after=windowMean(normalized,b,c,session,config);
      if(item.before==null||item.after==null)reason='data_gap';
      else {item.eligible=true;item.delta=item.after-item.before;item.direction=Math.abs(item.delta)<=config.unchangedDeg?'unchanged':item.delta<0?'decreased':'increased';}
    }
    item.reason=reason?REASONS[reason]:null;item.reasonCode=reason||null;
    item.series=anchor?normalized.filter(frame=>frame.t_mono_us>=a&&frame.t_mono_us<=c).map(frame=>({
      seconds:(frame.t_mono_us-anchor.us)/1000000,
      gapBefore:frame.sample_gap_before===true,
      deviation:validFrame(frame,session)&&frame.metric_valid===true
        ?evaluateMetric(frame,session).deviation?.value_deg??null:null
    })):[];
    return item;
  });
  const eligible=items.filter(item=>item.eligible), average=key=>eligible.length?eligible.reduce((sum,item)=>sum+item[key],0)/eligible.length:null;
  return {config,items,eligibleCount:eligible.length,excludedCount:items.length-eligible.length,before:average('before'),after:average('after'),delta:average('delta'),
    distribution:Object.fromEntries(['decreased','unchanged','increased'].map(key=>[key,eligible.filter(item=>item.direction===key).length])),
    note:'Đối chiếu quan sát trước/sau; không chứng minh rung gây ra sự thay đổi.'};
}
module.exports={DEFAULTS,REASONS,isAutomatic,eventAnchor,motorDurationUs,motorExclusionEnd,analyzeVibrations};
