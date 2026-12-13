'use strict';
const { EventEmitter } = require('node:events');
const { id, integer, frameAngles } = require('../integrations/mqtt/protocol');
const { assert } = require('./errors');

class LivePose extends EventEmitter {
  constructor(now = Date.now) { super(); this.now = now; this.latest = new Map(); }
  accept(topic, raw, retained, device) {
    assert(!retained, 'RETAINED_FORBIDDEN', 'Live pose cannot be retained');
    const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(typeof raw === 'string' ? raw : JSON.stringify(raw));
    assert(bytes.length <= 2048, 'PAYLOAD_TOO_LARGE', 'Live pose exceeds 2 KiB');
    let value;
    try { value = JSON.parse(bytes); } catch { assert(false, 'INVALID_JSON', 'Malformed live pose'); }
    assert(value && value.schema_version === 2, 'INVALID_MESSAGE', 'Invalid live pose');
    for (const key of ['device_id','boot_id','config_rev','geometry_rev','calibration_rev']) id(value[key], key);
    assert(topic === `posture/${value.device_id}/live`, 'DEVICE_MISMATCH', 'Live topic mismatch');
    integer(value.sample_seq, 'sample_seq'); integer(value.t_mono_us, 't_mono_us');
    frameAngles(value);
    assert(['IDLE','RUNNING','PREFLIGHT','STOPPING'].includes(value.state), 'INVALID_MESSAGE', 'Invalid live phase');
    if (value.session_id !== null) id(value.session_id, 'session_id');
    assert((value.state === 'IDLE') === (value.session_id === null), 'INVALID_MESSAGE', 'Invalid live session');
    const wire = device?.state;
    if (!wire || wire.boot_id !== value.boot_id || wire.config.config_rev !== value.config_rev ||
        wire.config.geometry_rev !== value.geometry_rev || wire.config.calibration_rev !== value.calibration_rev) return { ignored:'LIVE_CONTEXT_PENDING' };
    const previous = this.latest.get(value.device_id);
    if (previous?.boot_id === value.boot_id && previous.sample_seq >= value.sample_seq) return { ignored:'LIVE_OUT_OF_ORDER' };
    // Only allowlisted measurement fields leave the backend. No persistence or receipt on this preview channel.
    const frame = Object.fromEntries(['device_id','boot_id','config_rev','geometry_rev','calibration_rev','state','session_id','sample_seq','t_mono_us','pitch_deg','relative_deg','sensor_quality'].map(key => [key,value[key]]));
    frame.received_at_ms = this.now();
    this.latest.set(frame.device_id, frame);
    this.emit('pose', frame);
    return { live:true, sample_seq:frame.sample_seq };
  }
  snapshot(deviceId) {
    const value=this.latest.get(deviceId);
    return value && this.now()-value.received_at_ms<1000 ? value : null;
  }
}

function openLivePose(service, deviceId, req, res, clients, authorized = () => true) {
  assert(clients.size < 64, 'TOO_MANY_STREAMS', 'Too many live connections', 429);
  res.status(200).set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform',Connection:'keep-alive','X-Accel-Buffering':'no'});
  res.flushHeaders();
  const send = frame => {
    if (frame.device_id !== deviceId) return;
    if (!authorized()) { res.end(); return; }
    if (!res.write(`event: pose\ndata: ${JSON.stringify(frame)}\n\n`)) res.end();
  };
  const heartbeat=setInterval(()=>{if (!authorized() || !res.write(': live\n\n'))res.end();},1000);
  const expiry=setTimeout(()=>res.end(),Math.max(1,Math.min(15000,(req.account?.expiresAt ?? Date.now()+15000)-Date.now())));
  res.on('close',()=>{clearInterval(heartbeat);clearTimeout(expiry);clients.delete(res);service.livePose.off('pose',send);});
  clients.add(res);service.livePose.on('pose',send);
  const initial=service.livePose.snapshot(deviceId);if(initial)send(initial);
}
module.exports={LivePose,openLivePose};
