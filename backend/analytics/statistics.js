'use strict';
const { wrapDegrees } = require('../../shared/geometry/spine2d');
const { angleMean } = require('../logic/reference');
const valid = Number.isFinite;
function emptyAngle() { return { weight:0, sin:0, cos:0, min:null, max:null, histogram:{}, absoluteSum:0, referenceWeight:0 }; }
function addAngle(out, value, ms, reference) {
  if (!valid(value) || !(ms > 0)) return;
  out.weight += ms; out.sin += Math.sin(value*Math.PI/180)*ms; out.cos += Math.cos(value*Math.PI/180)*ms;
  out.min = out.min == null ? value : Math.min(out.min,value); out.max = out.max == null ? value : Math.max(out.max,value);
  const bin = String(Math.floor(wrapDegrees(value)));
  out.histogram[bin] = (out.histogram[bin] || 0) + ms;
  if (valid(reference)) { out.absoluteSum += Math.abs(wrapDegrees(value-reference))*ms; out.referenceWeight += ms; }
}
function mergeAngle(out, value) {
  if (!value || !(value.weight > 0)) return;
  for (const field of ['weight','sin','cos','absoluteSum','referenceWeight']) out[field] += value[field] || 0;
  if (valid(value.min)) out.min = out.min == null ? value.min : Math.min(out.min,value.min);
  if (valid(value.max)) out.max = out.max == null ? value.max : Math.max(out.max,value.max);
  for (const [key,ms] of Object.entries(value.histogram || {})) out.histogram[key] = (out.histogram[key] || 0) + ms;
}
function angleResult(value) {
  const mean = angleMean(value.sin,value.cos,value.weight);
  let median = null;
  if (mean != null && Object.keys(value.histogram).length) {
    const bins = Object.entries(value.histogram).map(([bin,weight])=>({offset:wrapDegrees(Number(bin)+0.5-mean),weight})).sort((a,b)=>a.offset-b.offset);
    let sum = 0; for (const bin of bins) { sum += bin.weight; if (sum >= value.weight/2) { median=wrapDegrees(mean+bin.offset); break; } }
  }
  const resultant = value.weight ? Math.min(1,Math.hypot(value.sin,value.cos)/value.weight) : null;
  return { mean, median, medianResolutionDeg:median == null?null:1, min:value.min, max:value.max,
    standardDeviation:resultant > 1e-9 ? Math.sqrt(Math.max(0,-2*Math.log(resultant)))*180/Math.PI : null,
    amplitude:valid(value.min) && valid(value.max)?value.max-value.min:null,
    absoluteDeviation:value.referenceWeight > 0?value.absoluteSum/value.referenceWeight:null, referenceWeightMs:value.referenceWeight, weightMs:value.weight };
}
function emptyTotals() { return { elapsedMs:0, validMs:0, metricMs:0, aboveMs:0, invalidMs:0, aboveKnown:true,
  eventCount:0, eventCountKnown:true, postureCount:0, vibrationCount:0, deviationBinsMs:Array(6).fill(0), deviationCoverageMs:0,
  angles:Array.from({length:7},emptyAngle), sessionIds:[], groups:[], incompleteCount:0 }; }
function mergeTotals(out, value) {
  for (const key of ['elapsedMs','validMs','metricMs','aboveMs','invalidMs','eventCount','postureCount','vibrationCount','incompleteCount','deviationCoverageMs']) out[key] = (out[key]||0)+(valid(value[key]) ? value[key] : 0);
  out.deviationBinsMs ||= Array(6).fill(0);
  value.deviationBinsMs?.forEach((ms,index)=>{if(index<6&&valid(ms)&&ms>=0)out.deviationBinsMs[index]+=ms;});
  if (value.aboveKnown === false && value.metricMs > 0) out.aboveKnown = false;
  if (value.eventCountKnown === false) out.eventCountKnown = false;
  value.angles?.forEach((angle,i)=>mergeAngle(out.angles[i],angle));
  for (const key of ['sessionIds','groups']) out[key] = [...new Set([...out[key],...(value[key] || [])])];
  return out;
}
function results(totals) {
  return { ...totals, angles:totals.angles.map(angleResult), sessionCount:totals.sessionIds.length,
    aboveMs:totals.aboveKnown && totals.metricMs > 0?totals.aboveMs:null,
    aboveRate:totals.aboveKnown && totals.metricMs > 0?totals.aboveMs/totals.metricMs*100:null,
    // Metric time is explicit: measurement-only sessions have no reference metric.
    eventRate:totals.eventCountKnown!==false && totals.metricMs > 0 && totals.validMs > 0?totals.eventCount/(totals.validMs/3600000):null,
    validRate:totals.elapsedMs > 0?totals.validMs/totals.elapsedMs*100:null,
    metricCoverageRate:totals.validMs > 0?totals.metricMs/totals.validMs*100:null };
}
module.exports = { emptyAngle, addAngle, mergeAngle, angleResult, emptyTotals, mergeTotals, results };
