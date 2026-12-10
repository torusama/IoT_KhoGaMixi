'use strict';

// Compare only the latest uninterrupted run with the same reference and settings.
function sessionEvolution(sessions) {
  const ordered=[...sessions].sort((a,b)=>a.start-b.start);
  const latest=ordered.at(-1),run=[];
  for(let i=ordered.length-1;i>=0;i--){
    const item=ordered[i];
    if(!item.complete || !item.whole || !item.group || item.group!==latest.group || !Number.isFinite(item.aboveRate))break;
    run.unshift(item);
  }
  const comparable=run.length>=2,first=run[0],last=run.at(-1);
  const delta=comparable?last.aboveRate-first.aboveRate:null;
  const regions=Array.from({length:4},(_,index)=>{
    const before=first?.deviations?.[index],after=last?.deviations?.[index];
    return {index,first:Number.isFinite(before)?before:null,latest:Number.isFinite(after)?after:null,
      change:comparable&&Number.isFinite(before)&&Number.isFinite(after)?after-before:null};
  });
  return {comparable,sessionCount:run.length,totalSessions:ordered.length,
    reason:comparable?null:ordered.length<2?'Cần ít nhất hai phiên đã lưu để so sánh.':'Cần thêm phiên hoàn tất dùng cùng mốc và cài đặt gần nhất.',
    firstRate:comparable?first.aboveRate:null,latestRate:comparable?last.aboveRate:null,change:delta,
    direction:delta===null?'unknown':Math.abs(delta)<0.05?'unchanged':delta<0?'decreased':'increased',regions,
    recent:run.slice(-30).map(item=>({aboveRate:item.aboveRate,metricMs:item.metricMs,deviations:item.deviations}))};
}
module.exports={sessionEvolution};
