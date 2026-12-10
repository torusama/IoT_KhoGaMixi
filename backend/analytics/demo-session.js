'use strict';
const { SessionStats, EVENT_THRESHOLD_DEG } = require('../logic/session-stats');
const { relativeAngles } = require('../logic/reference');
const { normalizeSession, intervalPieces } = require('./adapter');
const { emptyTotals, mergeTotals } = require('./statistics');
const {timelinePieces,mergeTimeline}=require('./posture-timeline');
const {DemoVibrations}=require('./demo-vibrations');

// The browser demo uses the canonical recorder and keeps summaries, never raw history.
class DemoSession {
  constructor({ id, start, reference, distances = [100,100,100], simulateProlonged = false,simulateVibration=false }) {
    const pitch=Array.isArray(reference)&&reference.length===4&&reference.every(Number.isFinite)?reference.slice():null;
    this.config={config_rev:'demo_cfg',geometry_rev:'demo_geometry',calibration_rev:'demo_calibration',algorithm_version:'arc2d_v1',
      metric:'rms_reference_deviation',metric_version:1,
      reference_rev:pitch?'demo_reference':null,reference:pitch?{reference_rev:'demo_reference',pitch_deg:pitch}:null,distances_mm:distances.slice()};
    this.meta={session_id:id,device_id:'browser_demo',simulated:true,status:'running',time_quality:'device_utc',
      started_at_ms:start,started_at_mono_us:1000000,mode:pitch?'reference':'measurement_only'};
    this.stats=new SessionStats({startUs:1000000,mode:this.meta.mode,snapshot:this.config});
    this.session=normalizeSession({meta:this.meta,config_snapshot:this.config});
    this.session.threshold=pitch?EVENT_THRESHOLD_DEG:null;
    this.days={};this.timeline={};this.events={};this.previous=null;this.sequence=0;
    this.prolongedHoldMs=simulateProlonged?30000:null;
    this.vibrations=simulateVibration?new DemoVibrations():null;
    if(this.prolongedHoldMs)this.config.demo_prolonged_hold_ms=this.prolongedHoldMs;
  }
  record(sample) {
    const mono=1000000+Math.round((sample.t-this.meta.started_at_ms)*1000);
    if(!Number.isSafeInteger(mono)||mono<1000000||this.previous&&mono<=this.previous.t_mono_us)return;
    const pitch=Array.isArray(sample.pitch)&&sample.pitch.length===4?sample.pitch:[null,null,null,null];
    const frame={...this.config,reference:undefined,distances_mm:undefined,t_mono_us:mono,sample_seq:++this.sequence,
      pitch_deg:pitch.slice(),relative_deg:relativeAngles(pitch),sensor_quality:pitch.map(v=>Number.isFinite(v)&&v>=-180&&v<180?'OK':'MISSING'),
      metric_valid:!!this.config.reference,measurement_valid:pitch.every(Number.isFinite),sample_gap_before:sample.gapBefore===true};
    // An explicit gap breaks the preceding interval, while the current sample can recover.
    if(frame.sample_gap_before&&this.stats.previous)this.stats.previous.values.measurement_valid=false;
    this.stats.record(frame);
    this.vibrations?.record(frame,this.stats.posture);
    for(const piece of intervalPieces(this.previous,frame,this.session)) {
      for(const part of timelinePieces(piece))this.timeline[part.key]=mergeTimeline(this.timeline[part.key],part);
      const day=this.days[piece.day]||=emptyTotals();mergeTotals(day,piece.totals);
      day.firstAt=Math.min(day.firstAt??piece.start,piece.start);day.lastAt=Math.max(day.lastAt??piece.end,piece.end);
    }
    this.previous=frame;
    this.collectEvents();
  }
  collectEvents() {
    for(const event of this.stats.drainEvents()) {
      const id='posture_'+event.number;this.events[id]={...event,event_id:id};
      // Only the explicit sample-history generator creates simulated prolonged events.
      // Keep threshold crossings intact and never invent motor confirmations.
      if(this.prolongedHoldMs&&event.type==='posture'&&Number.isFinite(event.ended_at_mono_us)&&event.duration_ms>=this.prolongedHoldMs) {
        const prolongedId='demo_prolonged_'+event.number;
        this.events[prolongedId]={...event,event_id:prolongedId,type:'prolonged',origin:'demo_simulator',simulated:true,
          hold_ms:this.prolongedHoldMs,derived_from:id,vibrated:false};
      }
    }
  }
  finish(end) {
    this.stats.finish(1000000+Math.round((end-this.meta.started_at_ms)*1000));
    this.collectEvents();
    const summary=this.stats.summary();
    return {meta:{...this.meta,status:'stopped',ended_at_ms:end},config_snapshot:this.config,final:summary,latest_summary:summary,
      events:{...this.events,...this.vibrations?.events},analytics_v1:{days:this.days,posture_timeline:this.timeline,...(this.vibrations?{event_windows:this.vibrations.windows}:{})}};
  }
}
module.exports={DemoSession};
