'use strict';
const { finite } = require('./time');

// Duration of a saved threshold event, clipped to the analyzed range.
// Open/partial events and manual motor tests cannot establish a complete bout.
function savedBoutMs(event,session,from,to) {
  if(!['posture','prolonged'].includes(event.type)||['manual','test'].includes(event.origin)||event.ended_reason==='hold_met')return null;
  const start=event.started_at_mono_us,end=event.ended_at_mono_us;
  if(!finite(start)||!finite(end)||end<start||!finite(session.startUs))return null;
  const at=session.start+(start-session.startUs)/1000,until=session.start+(end-session.startUs)/1000;
  if(at<session.start||until>session.end||!finite(event.duration_ms)||event.duration_ms<0||event.duration_ms>(end-start)/1000)return null;
  return Math.min(event.duration_ms,Math.max(0,Math.min(until,to)-Math.max(at,from)));
}
function timeComposition(totals) {
  const measuredWithoutMetric=Math.max(0,totals.validMs-totals.metricMs);
  const known=finite(totals.aboveMs);
  return [
    {key:'below',label:'Dưới ngưỡng',ms:known?totals.metricMs-totals.aboveMs:0,color:'#087f6b'},
    {key:'above',label:'Vượt ngưỡng',ms:known?totals.aboveMs:0,color:'#d58b43'},
    {key:'unclassified',label:'Chưa phân loại theo mốc',ms:measuredWithoutMetric+(known?0:totals.metricMs),color:'#9aaec0'},
    {key:'invalid',label:'Thiếu / lỗi cảm biến',ms:totals.invalidMs,color:'#dce3df'}
  ];
}
function summarizeHabits(totals,sessions,distributions=[]) {
  const durations=sessions.map(s=>s.elapsedMs).filter(finite),bouts=sessions.map(s=>s.longestBoutMs).filter(finite);
  const distribution=distributions.length===1?distributions[0]:distributions.length===0
    ?{binsMs:totals.deviationBinsMs||Array(6).fill(0),coverageMs:totals.deviationCoverageMs||0,metricMs:totals.metricMs}
    :null;
  return {composition:timeComposition(totals),classifiedMs:finite(totals.aboveMs)?totals.metricMs:0,averageSessionMs:durations.length?durations.reduce((sum,ms)=>sum+ms,0)/durations.length:null,
    longestSessionMs:durations.length?Math.max(...durations):null,longestBoutMs:bouts.length?Math.max(...bouts):null,
    boutSessionCount:sessions.filter(s=>s.longestBoutMs!==null).length,
    distribution,distributionsByMetric:distributions,
    sessions:sessions.sort((a,b)=>a.start-b.start).map(session=>({...session,composition:timeComposition(session)}))};
}
module.exports={savedBoutMs,summarizeHabits,timeComposition};
