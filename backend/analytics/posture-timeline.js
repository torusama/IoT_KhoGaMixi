'use strict';
const {emptyTotals,mergeTotals,results}=require('./statistics');
const MINUTE=60000;

function timelinePieces(piece){
  const output=[];
  for(let start=piece.start;start<piece.end;){
    const at=Math.floor(start/MINUTE)*MINUTE,end=Math.min(piece.end,at+MINUTE),fraction=(end-start)/piece.ms;
    const totals=structuredClone(piece.totals);
    for(const key of ['elapsedMs','validMs','invalidMs','metricMs','aboveMs','deviationCoverageMs'])totals[key]*=fraction;
    totals.deviationBinsMs=totals.deviationBinsMs.map(value=>value*fraction);
    for(const angle of totals.angles){
      for(const key of ['weight','sin','cos','absoluteSum','referenceWeight'])angle[key]*=fraction;
      for(const key of Object.keys(angle.histogram))angle.histogram[key]*=fraction;
    }
    output.push({key:String(at),start,end,totals});start=end;
  }
  return output;
}
function mergeTimeline(bucket,piece){
  bucket ||= emptyTotals();mergeTotals(bucket,piece.totals);
  // Timeline views need moments and bounds, not a second copy of every histogram.
  for(const angle of bucket.angles)angle.histogram={};
  bucket.firstAt=Math.min(bucket.firstAt??piece.start,piece.start);bucket.lastAt=Math.max(bucket.lastAt??piece.end,piece.end);
  return bucket;
}
function compactTimeline(items,sessionStart,limit=12){
  const ordered=items.sort((a,b)=>a.firstAt-b.firstAt),out=[];
  // Fixed consecutive minute windows preserve empty windows instead of bridging outages.
  const first=ordered[0]?.firstAt,last=ordered.at(-1)?.lastAt;
  if(!Number.isFinite(first)||!Number.isFinite(last))return out;
  const width=Math.max(MINUTE,Math.ceil((last-first)/limit/MINUTE)*MINUTE),groups=new Map();
  for(const item of ordered){
    const key=Math.floor((item.firstAt-first)/width);
    const bucket=groups.get(key)||emptyTotals();mergeTotals(bucket,item);
    bucket.firstAt=Math.min(bucket.firstAt??item.firstAt,item.firstAt);bucket.lastAt=Math.max(bucket.lastAt??item.lastAt,item.lastAt);groups.set(key,bucket);
  }
  for(const [window,bucket] of groups){const value=results(bucket);out.push({window,fromMs:bucket.firstAt-sessionStart,toMs:bucket.lastAt-sessionStart,
    validMs:value.validMs,invalidMs:value.invalidMs,metricMs:value.metricMs,aboveRate:value.aboveRate,
    angles:value.angles.map(({mean,min,max,standardDeviation,absoluteDeviation,referenceWeightMs})=>({mean,min,max,standardDeviation,absoluteDeviation,referenceWeightMs}))});}
  return out;
}
module.exports={timelinePieces,mergeTimeline,compactTimeline};
