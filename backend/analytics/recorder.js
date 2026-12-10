'use strict';
const { normalizeSession, intervalPieces, configurationKey } = require('./adapter');
const {
  evaluateFrame, evaluateLegacyP1Frame, LEGACY_P1_METRIC, MAX_SAMPLE_GAP_US
} = require('../logic/reference');
const { emptyTotals, mergeTotals } = require('./statistics');
const { isAutomatic, eventAnchor, motorExclusionEnd, DEFAULTS } = require('./vibration');
const { timelinePieces, mergeTimeline } = require('./posture-timeline');

// Optional additive sidecar. Original summaries and History stay authoritative.
// Daily buckets retain weighted distributions, not the full raw acquisition log.
class AnalyticsRecorder {
  constructor(store, persist) { this.store=store;this.persist=persist;this.sessions=new Map(); }
  async state(session) {
    const id=session.meta.session_id;
    if(!this.sessions.has(id)) {
      const saved=await this.store.get(`sessions/${id}/analytics_v1/state`);
      this.sessions.set(id,{previous:saved?.previous || null,unknownSegments:saved?.unknownSegments || [],unknownLost:saved?.unknownLost===true,days:new Map(),dirtyDays:new Set(),timeline:new Map(),lastFlush:0,recent:[],windows:new Map()});
      if(this.sessions.size>16) { const oldest=this.sessions.keys().next().value;await this.flush(oldest);this.sessions.delete(oldest); }
    }
    return this.sessions.get(id);
  }
  async record(record,frame,flush=false) {
    const metricHint=frame.deviation??(frame.metric_valid===true?{metric:LEGACY_P1_METRIC}:undefined);
    const session=normalizeSession(record,metricHint), state=await this.state(record);
    if(state.previous && frame.t_mono_us<=state.previous.t_mono_us){
      if(state.dirtyDays.size)await this.flush(session.id,state);
      return;
    }
    for(const piece of intervalPieces(state.previous,frame,session)) {
      for(const part of timelinePieces(piece)){
        const bucket=state.timeline.has(part.key)?state.timeline.get(part.key):await this.store.get(`sessions/${session.id}/analytics_v1/posture_timeline/${part.key}`);
        state.timeline.set(part.key,mergeTimeline(bucket,part));
      }
      if(!state.days.has(piece.day)) state.days.set(piece.day,await this.store.get(`sessions/${session.id}/analytics_v1/days/${piece.day}`) || emptyTotals());
      mergeTotals(state.days.get(piece.day),piece.totals);
      if(piece.totals.metricMs>0 && !Number.isFinite(session.threshold)) {
        const evaluate=session.metric===LEGACY_P1_METRIC?evaluateLegacyP1Frame:evaluateFrame;
        const deviation=evaluate(state.previous,session.config,session.meta.mode).deviation?.value_deg;
        if(state.unknownSegments.length<1000)state.unknownSegments.push({day:piece.day,ms:piece.ms,deviation});else state.unknownLost=true;
      }
      const day=state.days.get(piece.day);day.firstAt=Math.min(day.firstAt??piece.start,piece.start);day.lastAt=Math.max(day.lastAt??piece.end,piece.end);
      state.dirtyDays.add(piece.day);
    }
    state.previous=frame;
    state.recent.push(frame);state.recent=state.recent.filter(value=>value.t_mono_us>=frame.t_mono_us-30000000);
    for(const window of state.windows.values()) if(frame.t_mono_us<=window.until)window.frames.push(frame);
    if(flush || frame.t_mono_us-state.lastFlush>=5000000) await this.flush(session.id,state);
  }
  async flush(id,state=this.sessions.get(id)) {
    if(!state)return;
    const updates={};
    for(const [key,value] of state.timeline)updates[`sessions/${id}/analytics_v1/posture_timeline/${key}`]=value;
    for(const day of state.dirtyDays) updates[`sessions/${id}/analytics_v1/days/${day}`]={...state.days.get(day),version:1,source:'accepted_telemetry',max_gap_us:MAX_SAMPLE_GAP_US};
    updates[`sessions/${id}/analytics_v1/state`]={previous:state.previous,unknownSegments:state.unknownSegments,unknownLost:state.unknownLost,version:1};
    for(const [eventId,window] of state.windows)updates[`sessions/${id}/analytics_v1/event_windows/${eventId}`]=window;
    await this.persist(updates);
    state.timeline.clear();
    state.dirtyDays.clear();
    state.lastFlush=state.previous?.t_mono_us || 0;
    for(const [eventId,window] of state.windows)if(state.previous?.t_mono_us>window.until)state.windows.delete(eventId);
  }
  async event(record,event) {
    const anchor=eventAnchor(event);if(!isAutomatic(event)||!anchor)return;
    const state=await this.state(record);
    const path=`sessions/${record.meta.session_id}/analytics_v1/event_windows/${event.event_id}`;
    if(state.windows.has(event.event_id) || await this.store.get(path))return;
    // Include the bracketing samples on both sides so non-aligned event times
    // can still be clipped exactly without extrapolation.
    const from=anchor.us-DEFAULTS.beforeMs*1000-MAX_SAMPLE_GAP_US;
    const until=motorExclusionEnd(event,anchor.us,DEFAULTS.motorExclusionMs)+DEFAULTS.afterMs*1000+MAX_SAMPLE_GAP_US;
    const window={from,until,frames:state.recent.filter(frame=>frame.t_mono_us>=from&&frame.t_mono_us<=until),version:1};
    state.windows.set(event.event_id,window);
    // Periodic flushes persist the other windows as their telemetry arrives.
    await this.persist({[path]:window});
  }
  async summary(record,message) {
    if(!this.sessions.has(record.meta.session_id) && !await this.store.get(`sessions/${record.meta.session_id}/analytics_v1/state`))return;
    const metricSession=normalizeSession({...record,final:message,latest_summary:message});
    const state=await this.state(record),threshold=message.deviation_stats?.threshold_deg;
    if(Number.isFinite(threshold)&&state.unknownSegments.length) {
      for(const segment of state.unknownSegments) {
        if(!state.days.has(segment.day))state.days.set(segment.day,await this.store.get(`sessions/${record.meta.session_id}/analytics_v1/days/${segment.day}`)||emptyTotals());
        const bucket=state.days.get(segment.day);
        if(segment.deviation>=threshold)bucket.aboveMs+=segment.ms;
        bucket.aboveKnown=!state.unknownLost;bucket.groups=[configurationKey(record.config_snapshot,threshold,record.meta.mode,
          metricSession.metric,metricSession.metricVersion)];
        state.dirtyDays.add(segment.day);
      }
      state.unknownSegments=[];
    }
    await this.flush(record.meta.session_id,state);
  }
  async close() { for(const [id,state] of this.sessions) await this.flush(id,state); }
}
module.exports={AnalyticsRecorder};
