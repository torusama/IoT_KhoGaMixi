'use strict';
const {
  METRIC, METRIC_VERSION, LEGACY_P1_METRIC, LEGACY_P1_VERSION,
  evaluateFrame, evaluateLegacyP1Frame, relativeAngles, MAX_SAMPLE_GAP_US, referenceMatches
} = require('../logic/reference');
const { wrapDegrees } = require('../../shared/geometry/spine2d');
const { emptyTotals, addAngle } = require('./statistics');
const { finite, splitDays } = require('./time');
const REVISIONS = ['config_rev','geometry_rev','calibration_rev','reference_rev','algorithm_version'];
function metricIdentity(summary, config, mode, metricHint) {
  if (mode !== 'reference' || !referenceMatches(config)) return { metric: null, metricVersion: null };
  const deviation = summary?.deviation_stats;
  const metric = deviation?.metric ?? summary?.metric ?? metricHint?.metric ?? config?.metric ??
    (summary?.valid_metric_ms > 0 ? LEGACY_P1_METRIC : null);
  const version = deviation?.metric_version ?? summary?.metric_version ?? metricHint?.metric_version ?? config?.metric_version;
  if (metric === METRIC && version === METRIC_VERSION) return { metric, metricVersion: version };
  if (metric === LEGACY_P1_METRIC && version === undefined) return { metric, metricVersion: LEGACY_P1_VERSION };
  return { metric: null, metricVersion: null };
}
function configurationKey(config, threshold, mode, metric = null, metricVersion = null) {
  return JSON.stringify([mode,...REVISIONS.map(key=>config?.[key] ?? null), config?.reference?.pitch_deg ?? null,
    config?.distances_mm ?? null, threshold ?? null, metric, metricVersion]);
}
function normalizeSession(record, metricHint) {
  const meta = record.meta || {}, summary = record.final || record.latest_summary || record.summary || null;
  const config = record.config_snapshot || {}, start = meta.started_at_ms;
  const startUs = meta.started_at_mono_us ?? summary?.coverage_start_mono_us;
  const elapsed = summary?.elapsed_ms;
  const end = finite(start) && finite(elapsed)?start+elapsed:meta.ended_at_ms??start;
  const validSummary = summary && [elapsed,summary.valid_measurement_ms,summary.invalid_ms,summary.valid_metric_ms].every(v=>finite(v)&&v>=0) &&
    summary.valid_measurement_ms+summary.invalid_ms === elapsed && summary.valid_metric_ms <= summary.valid_measurement_ms;
  const deviation = summary?.deviation_stats;
  const identity = metricIdentity(summary, config, meta.mode, metricHint);
  const metricMatches = identity.metric !== null && (deviation?.reference_rev == null || deviation.reference_rev === config.reference_rev);
  const threshold = metricMatches && finite(deviation?.threshold_deg)?deviation.threshold_deg:null;
  const totals = emptyTotals();
  if (validSummary) {
    Object.assign(totals,{elapsedMs:elapsed,validMs:summary.valid_measurement_ms,invalidMs:summary.invalid_ms,metricMs:summary.valid_metric_ms,
      aboveKnown:summary.valid_metric_ms===0 || metricMatches && finite(deviation?.above_threshold_ms) && deviation.above_threshold_ms>=0 && deviation.above_threshold_ms<=summary.valid_metric_ms,
      aboveMs:deviation?.above_threshold_ms || 0,postureCount:deviation?.posture_event_count || 0});
    const histogram=summary.histogram_ms;
    if(metricMatches&&Array.isArray(histogram)&&histogram.length===6&&histogram.every(v=>finite(v)&&v>=0)&&
      histogram.reduce((sum,v)=>sum+v,0)===totals.metricMs) {
      totals.deviationBinsMs=histogram.slice();totals.deviationCoverageMs=totals.metricMs;
    }
    [...(summary.angle_stats?.pitch || []),...(summary.angle_stats?.relative || [])].forEach((stat,i)=>{
      if (i>6 || !stat) return;
      const target=totals.angles[i];
      if(finite(stat.sin_ms)&&finite(stat.cos_ms)) Object.assign(target,{weight:totals.validMs,sin:stat.sin_ms,cos:stat.cos_ms,min:stat.min_deg,max:stat.max_deg});
    });
  }
  totals.sessionIds = meta.session_id?[meta.session_id]:[];
  totals.groups=[configurationKey(config,threshold,meta.mode,identity.metric,identity.metricVersion)];
  totals.incompleteCount = record.final ? 0 : 1;
  return {id:meta.session_id,meta,summary,config,start,startUs,end,threshold,metric:identity.metric,metricVersion:identity.metricVersion,
    totals,validSummary:!!validSummary,
    simulated:meta.simulated===true || summary?.simulated===true, incomplete:!record.final};
}
function validFrame(frame, session) {
  if (!frame || !Number.isSafeInteger(frame.t_mono_us) || frame.t_mono_us < session.startUs) return false;
  if (REVISIONS.some(key=>frame[key] !== session.config[key])) return false;
  if (frame.deviation && (frame.deviation.metric !== session.metric ||
    frame.deviation.metric === METRIC && frame.deviation.metric_version !== METRIC_VERSION ||
    frame.deviation.metric === LEGACY_P1_METRIC && frame.deviation.metric_version !== undefined)) return false;
  if (frame.measurement_valid === false || !evaluateFrame(frame,session.config,session.meta.mode).measurement_valid) return false;
  const relative=relativeAngles(frame.pitch_deg);
  return Array.isArray(frame.relative_deg) && frame.relative_deg.length===3 && relative.every((angle,i)=>finite(frame.relative_deg[i]) && Math.abs(wrapDegrees(angle-frame.relative_deg[i]))<0.05);
}
function normalizeFrames(frames, session) {
  const seen = new Map(); let rejected=0, duplicates=0;
  for (const frame of frames || []) {
    if (!Number.isSafeInteger(frame?.t_mono_us) || frame.t_mono_us < session.startUs) { rejected++;continue; }
    const existing=seen.get(frame.t_mono_us);
    if(existing) {
      duplicates++;
      const fields=[...REVISIONS,'sample_seq','sample_gap_before','pitch_deg','relative_deg','sensor_quality','measurement_valid','metric_valid','deviation'];
      if(fields.some(key=>JSON.stringify(existing[key])!==JSON.stringify(frame[key])))seen.set(frame.t_mono_us,{t_mono_us:frame.t_mono_us,measurement_valid:false});
    }
    else seen.set(frame.t_mono_us,frame);
  }
  return {frames:[...seen.values()].sort((a,b)=>a.t_mono_us-b.t_mono_us),rejected,duplicates};
}
function intervalPieces(previous, frame, session, {maxGapUs=MAX_SAMPLE_GAP_US}={}) {
  if (!previous || !finite(session.start) || !finite(session.startUs) || frame.t_mono_us<=previous.t_mono_us) return [];
  const start=session.start+(previous.t_mono_us-session.startUs)/1000;
  const end=session.start+(frame.t_mono_us-session.startUs)/1000;
  const valid=validFrame(previous,session) && validFrame(frame,session) && !frame.sample_gap_before && frame.t_mono_us-previous.t_mono_us<=maxGapUs;
  const evaluate = session.metric === LEGACY_P1_METRIC ? evaluateLegacyP1Frame : evaluateFrame;
  const metric=valid && session.metric !== null && previous.metric_valid===true && frame.metric_valid===true &&
    evaluate(previous,session.config,session.meta.mode).metric_valid;
  const relative=valid?relativeAngles(previous.pitch_deg):[];
  const references=referenceMatches(session.config)?[...session.config.reference.pitch_deg,...relativeAngles(session.config.reference.pitch_deg)]:[];
  const deviation=metric?evaluate(previous,session.config,session.meta.mode).deviation?.value_deg:null;
  return splitDays(start,end).map(piece=>{
    const totals=emptyTotals();totals.elapsedMs=piece.ms;totals.invalidMs=valid?0:piece.ms;
    totals.validMs=valid?piece.ms:0;totals.metricMs=metric?piece.ms:0;
    totals.aboveKnown=finite(session.threshold);totals.aboveMs=metric && totals.aboveKnown && deviation>=session.threshold?piece.ms:0;
    if(metric&&finite(deviation)){totals.deviationBinsMs[Math.min(5,Math.floor(deviation/5))]=piece.ms;totals.deviationCoverageMs=piece.ms;}
    if(valid) [...previous.pitch_deg,...relative].forEach((value,i)=>addAngle(totals.angles[i],value,piece.ms,references[i]));
    totals.sessionIds=[session.id];totals.groups=[configurationKey(session.config,session.threshold,session.meta.mode,session.metric,session.metricVersion)];
    return {...piece,totals};
  });
}
function uniqueEvents(events) {
  const byId=new Map();
  for(const event of events || []) {
    if(typeof event?.event_id!=='string') continue;
    const previous=byId.get(event.event_id);
    if(!previous || (event.event_seq||0)>(previous.event_seq||0))byId.set(event.event_id,event);
  }
  return [...byId.values()];
}
module.exports = { REVISIONS, metricIdentity, configurationKey, normalizeSession, validFrame, normalizeFrames, intervalPieces, uniqueEvents };
