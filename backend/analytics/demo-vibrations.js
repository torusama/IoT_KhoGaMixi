'use strict';
const {MAX_SAMPLE_GAP_US}=require('../logic/reference');
const {DEFAULTS}=require('./vibration');

// Explicit browser simulator only. Never imported by the device-command path.
class DemoVibrations {
  constructor(){this.recent=[];this.windows={};this.events={};this.lastPulse=0;this.count=0;}
  record(frame,posture){
    const time=frame.t_mono_us;
    const clean=Object.fromEntries(Object.entries(frame).filter(([,value])=>value!==undefined));
    this.recent.push(clean);this.recent=this.recent.filter(item=>item.t_mono_us>=time-(DEFAULTS.beforeMs*1000+MAX_SAMPLE_GAP_US));
    for(const window of Object.values(this.windows))if(time<=window.until)window.frames.push(clean);
    if(this.count>=2||!posture||posture.duration_ms<30000||(this.lastPulse&&time-this.lastPulse<60000000))return;
    const id='demo_motor_'+(++this.count),pulseUs=500000;
    this.lastPulse=time;
    this.events[id]={event_id:id,event_seq:1,type:'reminder',origin:'demo_simulator',simulated:true,
      metric:'rms_reference_deviation',metric_version:1,reference_rev:frame.reference_rev,
      started_at_mono_us:time,ended_at_mono_us:time+pulseUs,vibrated_at_mono_us:time,duration_ms:500,
      peak_deg:posture.peak_deg,threshold_deg:posture.threshold_deg,vibrated:true,notification_requested:false};
    const from=time-DEFAULTS.beforeMs*1000-MAX_SAMPLE_GAP_US,until=time+pulseUs+DEFAULTS.afterMs*1000+MAX_SAMPLE_GAP_US;
    this.windows[id]={from,until,version:1,frames:this.recent.filter(item=>item.t_mono_us>=from)};
  }
}
module.exports={DemoVibrations};
