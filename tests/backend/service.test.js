'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { FileStore } = require('../../backend/integrations/firebase/store');
const { validateMessage, DEFAULT_REMINDER_CONFIG } = require('../../backend/integrations/mqtt/protocol');
const { route } = require('../../backend/node-red/api');
const { relativeAngles } = require('../../backend/logic/reference');
const { PostureCalibration } = require('../../backend/logic/posture-calibration');
const { localDay } = require('../../backend/logic/service');
const { encode, decode } = require('../../backend/integrations/firebase/store');
const { fixture, running, state, snapshot, ack, summary, event, data, clusterData, removeTestDir } = require('./helpers');
const rejects = (operation, code) => assert.rejects(operation, error => error.code === code);

test('command retries preserve wire JSON after Firebase changes object key order', async () => {
  const f=await fixture();await f.ingest(state());
  const command=await f.service.command('esp32_01',{command:'START',command_id:'stable_wire'});
  const first=JSON.stringify(f.transport.sent.at(-1).payload);
  const stored=await f.store.get(`commands/${command.command_id}`);
  stored.payload=Object.fromEntries(Object.entries(stored.payload).reverse());
  await f.store.update({[`commands/${command.command_id}`]:stored});
  f.advance(2500);await f.service.tick();
  assert.equal(JSON.stringify(f.transport.sent.at(-1).payload),first);
});

test('IDLE closed-session evidence recovers a lost STOP result and preserves the saved final', async () => {
  const f=await running();
  await f.ingest(summary(f.command,{is_final:true}));
  const reads=[];
  const get=f.store.get.bind(f.store);
  f.store.get=async path=>{reads.push(path);return get(path);};
  await f.ingest(state({state_seq:2,last_closed_session_id:f.command.payload.session_id}));
  assert.ok(reads.includes(`sessions/${f.command.payload.session_id}/meta`));
  assert.ok(reads.includes(`sessions/${f.command.payload.session_id}/final`));
  assert.ok(!reads.includes(`sessions/${f.command.payload.session_id}`));
  reads.length=0;
  await f.ingest(state({state_seq:3,t_mono_us:2000000,last_closed_session_id:f.command.payload.session_id}));
  assert.deepEqual(reads,[]);
  const session=await f.service.sessionInfo(f.command.payload.session_id);
  assert.equal(session.meta.status,'stopped');assert.equal(session.meta.storage_status,'saved');
  assert.equal(session.meta.ended_at_ms,session.meta.started_at_ms+2000);
  assert.equal(session.final.is_final,true);
});

test('device endpoint returns 409 until a new boot state is persisted', async () => {
  const f=await fixture();
  let release,started;
  const blocked=new Promise(resolve=>release=resolve),writing=new Promise(resolve=>started=resolve);
  const update=f.store.update.bind(f.store);
  f.store.update=async changes=>{started();await blocked;await update(changes);};
  const first=f.ingest(state());
  await writing;
  await assert.rejects(route(f.service,{url:'/api/v1/devices/esp32_01',method:'GET'}, {}, new Set()),
    error=>error.code==='DEVICE_SYNCING'&&error.status===409);
  release();
  await first;
  f.store.update=update;
  assert.equal(f.service.synchronizedDevice('esp32_01').state.state,'IDLE');
});

test('calibration refuses pending commands and observe tolerates an unsynchronized state', async () => {
  const f=await fixture();
  await f.ingest(state());
  const calibration=new PostureCalibration({store:f.store,service:f.service});
  f.service.devices.get('esp32_01').control={pending_command_id:'pending_start'};
  await assert.rejects(calibration.start('esp32_01',true),
    error=>error.code==='SESSION_LOCKED'&&error.status===409&&/lệnh đang chờ/.test(error.message));

  f.service.devices.set('esp32_01',{state:null,connection:'online',last_state_at_ms:1794405600000,control:{},fresh:false});
  f.service.heartbeats.set('esp32_01',{state:state({boot_id:'boot_new'}),receivedAt:1794405600000,online:true});
  calibration.captures.set('esp32_01',{active:true,saving:false,startedAt:1794405600000,progress:{status:'stabilizing'}});
  await assert.doesNotReject(calibration.observe('esp32_01'));
  assert.equal(calibration.captures.get('esp32_01').active,false);
  assert.equal(calibration.captures.get('esp32_01').progress.status,'error');
});

test('retained state cannot authorize commands; heartbeat sequence controls freshness', async () => {
  const f = await fixture();
  await f.service.ingest('posture/esp32_01/state', state(), { retained: true });
  assert.equal(f.service.device('esp32_01').connection, 'offline');
  await rejects(f.service.command('esp32_01', { command: 'START' }), 'DEVICE_OFFLINE');
  await f.ingest(state()); assert.equal(f.service.device('esp32_01').connection, 'online');
  f.advance(7000); await f.ingest(state()); await f.service.tick();
  assert.equal(f.service.device('esp32_01').connection, 'stale');
  f.advance(9000); assert.equal(f.service.device('esp32_01').connection, 'offline');
  assert.equal(f.transport.sent.length, 0);
});

test('a broker reconnect requires a current heartbeat before sending or retrying commands', async () => {
  const f = await fixture();
  f.transport.connectionGeneration = 1;
  await f.ingest(state());
  const command = await f.service.command('esp32_01', { command: 'START' });

  f.transport.connected = false;
  f.advance(2500);
  f.transport.connectionGeneration = 2;
  f.transport.connected = true;
  const nextState = state({ state_seq: 2, t_mono_us: 3500000 });
  await f.service.ingest('posture/esp32_01/state', nextState, { connectionGeneration: 2, retained: true });
  await f.service.ingest('posture/esp32_01/state', nextState, { connectionGeneration: 1 });
  await f.ingest(state());
  assert.equal(f.service.device('esp32_01').connection, 'offline');
  await rejects(f.service.command('esp32_01', { command: 'START' }), 'DEVICE_OFFLINE');
  await f.service.tick();
  assert.equal(f.transport.sent.length, 1);

  await f.ingest(nextState);
  assert.equal(f.service.device('esp32_01').connection, 'online');
  await f.service.tick();
  assert.equal(f.transport.sent.length, 2);
  assert.deepEqual(f.transport.sent[1].payload, command.payload);
});

test('a reconnect during the command write holds the publish until a fresh heartbeat', async () => {
  const f = await fixture();
  f.transport.connectionGeneration = 1;
  await f.ingest(state());
  const update = f.store.update.bind(f.store);
  f.store.update = async updates => {
    await update(updates);
    if (updates['commands/start_1']?.attempts === 1) f.transport.connectionGeneration = 2;
  };
  const pending = await f.service.command('esp32_01', { command: 'START', command_id: 'start_1' });
  assert.equal(pending.status, 'pending');
  assert.equal(f.transport.sent.length, 0);

  await f.ingest(state({ state_seq: 2 }));
  f.advance(2500);
  await f.service.tick();
  assert.deepEqual(f.transport.sent.map(message => message.payload), [pending.payload]);
});

test('live heartbeat and idle preview stay fresh while Firebase state writes are blocked', async () => {
  const f = await fixture(); await f.ingest(state());
  const update = f.store.update.bind(f.store);
  let release, started;
  const blocked = new Promise(resolve => { release = resolve; });
  const writing = new Promise(resolve => { started = resolve; });
  f.store.update = async updates => { started(); await blocked; await update(updates); };
  const sendState = (seq, pitch) => f.ingest(state({ state_seq: seq, t_mono_us: seq * 1000000, idle_sample: {
    t_mono_us: seq * 1000000 - 10000, sensor_quality: ['OK', 'OK', 'OK', 'OK'],
    pitch_deg: [pitch, 3, 2, 1], relative_deg: [pitch - 3, 1, 1]
  } }));
  f.advance(1000);
  const first = sendState(2, 4);
  await writing;
  f.advance(6500);
  const latest = sendState(3, 5);
  let offline;
  try {
    const device = f.service.device('esp32_01');
    assert.equal(device.connection, 'online');
    assert.equal(device.state_age_ms, 0);
    assert.equal(device.state.idle_sample.pitch_deg[0], 5);
    assert.equal((await f.store.get('devices/esp32_01/state')).state_seq, 1);
    offline = f.ingest(state({ online: false }));
    assert.equal(f.service.device('esp32_01').connection, 'offline');
  } finally { release(); await Promise.all([first, latest, offline]); }
  assert.equal(f.service.device('esp32_01').connection, 'offline');
  await f.ingest(state({ state_seq: 3 }));
  assert.equal(f.service.device('esp32_01').connection, 'offline');
  await sendState(4, 6);
  assert.equal(f.service.device('esp32_01').connection, 'online');
});

test('HTTP idempotency and one pending command; accepted is not applied', async () => {
  const f = await fixture(); await f.ingest(state());
  const request = { command: 'START', command_id: 'start_1' };
  const command = await f.service.command('esp32_01', request);
  assert.equal((await f.service.command('esp32_01', request)).command_id, command.command_id);
  assert.equal(f.transport.sent.length, 1);
  await rejects(f.service.command('esp32_01', { ...request, mode: 'reference' }), 'COMMAND_CONFLICT');
  await rejects(f.service.command('esp32_01', { command: 'TEST_VIBRATION', duration_ms: 200 }), 'COMMAND_PENDING');
  await f.ingest(ack(command, { status: 'accepted', state: 'PREFLIGHT' }));
  assert.equal((await f.service.getSession(command.payload.session_id)).meta.status, 'pending');
  await f.ingest(ack(command));
  assert.equal((await f.service.getSession(command.payload.session_id)).meta.status, 'running');
  await rejects(f.service.command('esp32_01', { command: 'START' }), 'SESSION_CONFLICT');
});

test('one live MPU can start a diagnostic session without claiming mounting, geometry or reference', async () => {
  const f = await fixture();
  const config = { ...snapshot(), distances_mm: null, mounting_confirmed: false, diagnostic_only: true,
    reference_supported: false, vibration_supported: false };
  const angles = { pitch_deg: [7, null, null, null], relative_deg: [null, null, null],
    sensor_quality: ['OK', 'MISSING', 'MISSING', 'MISSING'] };
  await rejects(f.ingest(state({ config: { ...config, mounting_confirmed: true } })), 'INVALID_CONFIG');
  await f.ingest(state({ config, idle_sample: { ...angles, t_mono_us: 990000 } }));
  await rejects(f.service.command('esp32_01', { command: 'TEST_VIBRATION', duration_ms: 200 }), 'FEATURE_UNAVAILABLE');
  await rejects(f.service.command('esp32_01', { command: 'START', mode: 'reference' }), 'MOUNTING_NOT_CONFIRMED');
  const start = await f.service.command('esp32_01', { command: 'START', mode: 'measurement_only' });
  await f.ingest(ack(start));
  await rejects(f.ingest(data(start)), 'CONFIG_MISMATCH');
  await f.ingest(data(start, { ...angles, curve_valid: false, curve: null }));
  const device = f.service.device('esp32_01');
  assert.deepEqual(device.telemetry.pitch_deg, angles.pitch_deg);
  assert.equal(device.telemetry.measurement_valid, false);
  assert.equal((await f.service.sessionInfo(start.payload.session_id)).meta.diagnostic_only, true);
});

test('wrong boot/session ACK cannot mutate the pending command', async () => {
  const f = await fixture(); await f.ingest(state());
  const command = await f.service.command('esp32_01', { command: 'START' });
  await rejects(f.ingest(ack(command, { boot_id: 'other_boot' })), 'ACK_MISMATCH');
  await rejects(f.ingest(ack(command, { session_id: 'other_session' })), 'ACK_MISMATCH');
  assert.equal((await f.service.commandStatus(command.command_id)).status, 'pending');
});

test('unknown timeout keeps reservation and reconciles with identical expired envelope', async () => {
  const f = await fixture(); await f.ingest(state());
  const command = await f.service.command('esp32_01', { command: 'START', command_id: 'start_1' });
  const original = structuredClone(command.payload);
  f.advance(11000); await f.ingest(state({ state_seq: 2, t_mono_us: 12000000 })); await f.service.tick();
  assert.equal((await f.service.commandStatus(command.command_id)).status, 'unknown');
  assert.deepEqual(f.transport.sent.at(-1).payload, original);
  await rejects(f.service.command('esp32_01', { command: 'START' }), 'COMMAND_PENDING');
  await f.ingest(ack(command, { status: 'rejected', reason: 'COMMAND_EXPIRED', state: 'IDLE' }));
  assert.equal(f.service.device('esp32_01').pending_command_id, null);
  assert.equal((await f.service.getSession(command.payload.session_id)).meta.status, 'rejected');
});

test('maintenance retries other devices and reports a failed device read', async () => {
  const f = await fixture();
  await f.ingest(state());
  await f.ingest(state({ device_id: 'esp32_02' }));
  const command = await f.service.command('esp32_02', { command: 'START' });
  const get = f.store.get.bind(f.store);
  const failure = new Error('Device control unavailable');
  f.store.get = async key => {
    if (key === 'devices/esp32_01/control') throw failure;
    return get(key);
  };
  f.advance(2500);

  await assert.rejects(f.service.tick(), error => error === failure);
  assert.equal(f.transport.sent.length, 2);
  assert.deepEqual(f.transport.sent[1].payload, command.payload);
});

test('fresh running state recovers a lost START ACK without creating a new session', async () => {
  const f = await fixture(); await f.ingest(state());
  const command = await f.service.command('esp32_01', { command: 'START' });
  await f.ingest(state({ state_seq: 2, state: 'RUNNING', session_id: command.payload.session_id, t_mono_us: 5000000, started_at_mono_us: 2000000 }));
  assert.equal((await f.service.commandStatus(command.command_id)).status, 'applied');
  assert.equal((await f.service.sessions()).items.length, 1);
  assert.equal((await f.service.getSession(command.payload.session_id)).meta.started_at_mono_us, 2000000);
});

test('reference requires guidance and confirmed applied config; no-reference supports measurement only', async () => {
  const f = await fixture(); await f.ingest(state());
  await rejects(f.service.command('esp32_01', { command: 'START', mode: 'reference' }), 'REFERENCE_REQUIRED');
  await rejects(f.service.command('esp32_01', { command: 'SET_REFERENCE' }), 'GUIDANCE_REQUIRED');
  const command = await f.service.command('esp32_01', { command: 'SET_REFERENCE', guided_confirmation: true });
  assert.equal((await f.service.references('esp32_01')).items.length, 0);
  await rejects(f.ingest(ack(command)), 'ACK_MISMATCH');
  const config = snapshot(true); config.reference_rev = command.payload.reference_rev; config.reference.reference_rev = command.payload.reference_rev;
  await f.ingest(ack(command, { config }));
  assert.equal((await f.service.references('esp32_01')).items.length, 1);
  const start = await f.service.command('esp32_01', { command: 'START', mode: 'reference' }); await f.ingest(ack(start));
  await rejects(f.service.command('esp32_01', { command: 'SET_REFERENCE', guided_confirmation: true }), 'SESSION_LOCKED');
});

test('a mounted four-sensor device saves a reference and records threshold time without measured distances', async () => {
  const f = await fixture();
  const config = { ...snapshot(), distances_mm: null, diagnostic_only: false, mounting_confirmed: true, reference_supported: true };
  await rejects(f.ingest(state({ config: { ...config, mounting_confirmed: false } })), 'INVALID_CONFIG');
  await f.ingest(state({ config }));
  await rejects(f.service.command('esp32_01', { command: 'START', mode: 'reference' }), 'REFERENCE_REQUIRED');
  const capture = await f.service.command('esp32_01', { command: 'SET_REFERENCE', guided_confirmation: true, posture: 'seated' });
  const referenceRev = capture.payload.reference_rev;
  const applied = { ...config, reference_rev: referenceRev,
    reference: { ...snapshot(true).reference, reference_rev: referenceRev, posture: 'seated' } };
  await f.ingest(ack(capture, { config: applied }));
  const start = await f.service.command('esp32_01', { command: 'START', mode: 'reference' });
  await f.ingest(ack(start));
  await rejects(f.ingest(data(start, { reference_rev: referenceRev })), 'CONFIG_MISMATCH');
  const metric = 'upper_reference_deviation';
  await f.ingest(clusterData(start, { reference_rev: referenceRev, pitch_deg: [52, 22, 12, 5], relative_deg: [30, 10, 7],
    curve_valid: false, curve: null, metric_valid: true, deviation: { metric, value_deg: 20 } }));
  assert.equal(f.service.device('esp32_01').telemetry.deviation.value_deg, 20);

  const stats = { metric, threshold_deg: 15, reference_rev: referenceRev, above_threshold_ms: 1000, posture_event_count: 1 };
  await f.ingest(summary(start, { valid_metric_ms: 2000, histogram_ms: [1000, 0, 0, 0, 1000, 0], deviation_stats: stats, is_final: true }));
  const detail = await f.service.sessionInfo(start.payload.session_id);
  assert.equal(detail.config_snapshot.distances_mm, null);
  assert.deepEqual(detail.final.deviation_stats, stats);
});

test('personal START with full-precision reference and email fits the receive and retry command buffers', async () => {
  const f=await fixture();
  const deviceId='esp32_'+'x'.repeat(58);
  const config={...snapshot(),personal_reference_supported:true,email_events_supported:true};
  await f.ingest(state({device_id:deviceId,config}));
  f.service.alerts={deviceSettings:()=>({threshold_deg:15,hold_seconds:180})};
  const pitch_deg=[1.234567,-20.123456,30.654321,-179.99999];
  const personalReference={reference_rev:'personal_'+'a'.repeat(32),device_id:deviceId,posture:'seated',pitch_deg,
    relative_deg:relativeAngles(pitch_deg),calibration_rev:config.calibration_rev,geometry_rev:config.geometry_rev};
  const command=await f.service.command(deviceId,{command:'START',mode:'reference'},{personalReference});
  const bytes=Buffer.byteLength(JSON.stringify(command.payload));
  assert.ok(bytes>640,`expected regression payload to exceed old 640-byte limit, got ${bytes}`);
  assert.ok(bytes<1024,`expected payload to fit the shared 1024-byte limit, got ${bytes}`);
  assert.deepEqual(command.payload.email_alert,{threshold_deg:15,hold_seconds:180});
});

test('RMS summary with an applied personal revision validates and receives receipts mid-session and at final', async () => {
  const f=await fixture();
  const deviceConfig={...snapshot(),personal_reference_supported:true};
  await f.ingest(state({config:deviceConfig}));
  const pitch_deg=[1.234567,-20.123456,30.654321,-179.99999];
  const personalReference={reference_rev:'personal_'+'b'.repeat(32),device_id:'esp32_01',posture:'seated',pitch_deg,
    relative_deg:relativeAngles(pitch_deg),calibration_rev:deviceConfig.calibration_rev,geometry_rev:deviceConfig.geometry_rev};
  const command=await f.service.command('esp32_01',{command:'START',mode:'reference'},{personalReference});
  await f.ingest(ack(command));
  const metric='rms_reference_deviation',referenceRev=personalReference.reference_rev;
  const stats={metric,metric_version:1,reference_rev:referenceRev,threshold_deg:15,above_threshold_ms:500,posture_event_count:1};
  const first=summary(command,{metric,metric_version:1,valid_metric_ms:1000,histogram_ms:[1000,0,0,0,0,0],deviation_stats:stats});
  await f.ingest(first);
  const finalStats={...stats,above_threshold_ms:1000,posture_event_count:2};
  await f.ingest(summary(command,{message_id:'summary_final',summary_seq:2,elapsed_ms:3000,valid_measurement_ms:3000,
    valid_metric_ms:2000,histogram_ms:[2000,0,0,0,0,0],metric,metric_version:1,deviation_stats:finalStats,is_final:true}));
  assert.equal(f.transport.sent.filter(item=>item.topic.endsWith('/receipt')).length,2);
  const saved=await f.service.sessionInfo(command.payload.session_id);
  assert.equal(saved.latest_summary.deviation_stats.reference_rev,referenceRev);
  assert.equal(saved.final.metric,metric);
  assert.equal(saved.final.deviation_stats.metric_version,1);
});

test('reminder configuration is validated, applied from ACK and idempotent by command ID', async () => {
  const f = await fixture();
  const reminderConfig = { enabled: true, trigger_deg: 0.1, release_deg: 0.005, hold_ms: 0, cooldown_ms: 2000, pulse_ms: 2000 };
  await f.ingest(state({ config: snapshot(true), reminder_enabled: true, reminder_config: reminderConfig }));
  assert.equal(f.service.device('esp32_01').connection, 'online');
  assert.throws(() => validateMessage('posture/esp32_01/state', state({
    config: snapshot(true), reminder_enabled: true,
    reminder_config: { ...reminderConfig, cooldown_ms: 2001, pulse_ms: 5001 }
  })), { code: 'INVALID_MESSAGE' });
  const request = { command: 'SET_REMINDER', command_id: 'reminder_config_1', enabled: true,
    trigger_deg: 0.1, release_deg: 0.005, hold_ms: 0, cooldown_ms: 2000, pulse_ms: 2000 };
  const command = await f.service.command('esp32_01', request);
  assert.deepEqual({
    enabled: command.payload.enabled, trigger_deg: command.payload.trigger_deg, release_deg: command.payload.release_deg,
    hold_ms: command.payload.hold_ms, cooldown_ms: command.payload.cooldown_ms, pulse_ms: command.payload.pulse_ms
  }, reminderConfig);
  assert.equal((await f.service.command('esp32_01', request)).command_id, command.command_id);
  assert.equal(f.transport.sent.filter(item => item.topic.endsWith('/cmd')).length, 1);
  await f.ingest(ack(command, { reminder_config: reminderConfig }));
  assert.deepEqual(f.service.device('esp32_01').state.reminder_config, reminderConfig);
  await rejects(f.service.command('esp32_01', { command: 'SET_REMINDER', enabled: true,
    trigger_deg: 10, release_deg: 15, hold_ms: 30000, cooldown_ms: 1000, pulse_ms: 200 }), 'INVALID_COMMAND');
});

test('hardware reminder defaults trigger above five degrees with a thirty-second repeat interval', async () => {
  assert.deepEqual(DEFAULT_REMINDER_CONFIG, {
    enabled: true, trigger_deg: 5, release_deg: 4, hold_ms: 0, cooldown_ms: 25000, pulse_ms: 5000
  });
  const f = await fixture();
  await f.ingest(state({ config: snapshot(true) }));
  const defaults = await f.service.command('esp32_01', { command: 'SET_REMINDER', enabled: true });
  assert.deepEqual({
    enabled: defaults.payload.enabled, trigger_deg: defaults.payload.trigger_deg,
    release_deg: defaults.payload.release_deg, hold_ms: defaults.payload.hold_ms,
    cooldown_ms: defaults.payload.cooldown_ms, pulse_ms: defaults.payload.pulse_ms
  }, { ...DEFAULT_REMINDER_CONFIG, enabled: true });
  await f.ingest(ack(defaults, { reminder_config: { ...DEFAULT_REMINDER_CONFIG, enabled: true } }));

  const noCooldown = { enabled: true, trigger_deg: 5, release_deg: 4, hold_ms: 0, cooldown_ms: 0, pulse_ms: 200 };
  const command = await f.service.command('esp32_01', { command: 'SET_REMINDER', ...noCooldown });
  assert.deepEqual(Object.fromEntries(Object.keys(noCooldown).map(field => [field, command.payload[field]])), noCooldown);
});

test('STOP targets exact session; final saved differs from STOP applied', async () => {
  const f = await running();
  await rejects(f.service.command('esp32_01', { command: 'STOP', session_id: 'old_session' }), 'SESSION_MISMATCH');
  const stop = await f.service.command('esp32_01', { command: 'STOP', session_id: f.command.payload.session_id });
  await f.ingest(ack(stop));
  let session = await f.service.getSession(stop.payload.session_id);
  assert.equal(session.meta.status, 'stopped'); assert.equal(session.meta.storage_status, 'awaiting_final');
  await f.ingest(summary(f.command, { is_final: true })); session = await f.service.getSession(stop.payload.session_id);
  assert.equal(session.meta.storage_status, 'saved'); assert.equal(session.meta.cloud_status, 'not_configured');
});

test('a final stored ahead of STOP ACK does not confirm the command', async () => {
  const f = await running();
  const sessionId = f.command.payload.session_id;
  const stop = await f.service.command('esp32_01', { command: 'STOP', session_id: sessionId });
  await f.ingest(summary(f.command, { is_final: true }));
  const stored = await f.service.sessionInfo(sessionId);
  assert.equal(stored.meta.storage_status, 'saved');
  assert.equal(stored.meta.status, 'running');
  assert.equal((await f.service.commandStatus(stop.command_id)).status, 'pending');
  await f.ingest(ack(stop));
  assert.equal((await f.service.sessionInfo(sessionId)).meta.status, 'stopped');
});

test('a STOP retry sends identical MQTT JSON after storage reorders the payload keys', async () => {
  const f = await running();
  const stop = await f.service.command('esp32_01', { command: 'STOP', session_id: f.command.payload.session_id });
  const firstWirePayload = JSON.stringify(f.transport.sent.at(-1).payload);
  const reordered = Object.fromEntries(Object.entries(stop.payload).reverse());
  await f.store.update({ [`commands/${stop.command_id}/payload`]: reordered });

  f.advance(2500);
  await f.service.tick();
  const stopPublishes = f.transport.sent.filter(item => item.payload.command_id === stop.command_id);
  assert.equal(stopPublishes.length, 2);
  assert.equal(JSON.stringify(stopPublishes[1].payload), firstWirePayload);
});

test('summary deduplication, cumulative totals, regression and histogram validation', async () => {
  const f = await running(); const one = summary(f.command);
  await f.ingest(one); await f.ingest(one);
  assert.equal(Object.keys((await f.service.getSession(one.session_id)).summaries).length, 1);
  assert.equal(f.transport.sent.filter(p => p.topic.endsWith('/receipt')).length, 2);
  await rejects(f.ingest({ ...one, message_id: 'different_id' }), 'MESSAGE_CONFLICT');
  await rejects(f.ingest({ ...one, summary_seq: 2, message_id: 'summary_2', elapsed_ms: 1000, valid_measurement_ms: 1000 }), 'SUMMARY_REGRESSION');
  await rejects(f.ingest({ ...one, histogram_ms: [1, 0, 0, 0, 0, 0] }), 'INVALID_SUMMARY');
  const final = summary(f.command, { summary_seq: 3, message_id: 'final_3', elapsed_ms: 3000, valid_measurement_ms: 3000, is_final: true });
  await f.ingest(final); await f.ingest(final);
  assert.equal((await f.service.getSession(one.session_id)).final.elapsed_ms, 3000);
  await rejects(f.ingest(summary(f.command, { summary_seq: 4, message_id: 'after_final' })), 'SESSION_CLOSED');
});

test('storage failure issues no receipt and retry can succeed', async () => {
  const f = await running(); const original = f.store.update.bind(f.store);
  const count = f.transport.sent.length;
  f.store.update = async () => { throw new Error('disk full'); };
  await rejects(f.ingest(summary(f.command)), 'STORAGE_UNAVAILABLE');
  assert.equal(f.transport.sent.length, count);
  f.store.update = original; await f.ingest(summary(f.command));
  assert.ok(f.transport.sent.at(-1).topic.endsWith('/receipt'));
});

test('event deduplication and out-of-order updates cannot overwrite newer revision', async () => {
  const f = await running(); const one = event(f.command); const two = event(f.command, { event_seq: 2, message_id: 'event_message_2', duration_ms: 2500, notification_requested: true });
  await f.ingest(two); await f.ingest(one); await f.ingest(two);
  const session = await f.service.getSession(one.session_id);
  assert.equal(session.events.event_1.event_seq, 2);
  assert.equal(Object.keys(session.notification_requests).length, 1);
  await rejects(f.ingest({ ...two, peak_deg: 40 }), 'MESSAGE_CONFLICT');
});

test('automatic reminder event stores confirmed motor timing before receipt', async () => {
  const f = await fixture();
  await f.ingest(state({ config: snapshot(true) }));
  const command = await f.service.command('esp32_01', { command: 'START', command_id: 'start_reference', mode: 'reference' });
  await f.ingest(ack(command));
  const reminder = event(command, {
    type: 'reminder', event_id: 'reminder_1', message_id: 'reminder_message_1',
    ended_at_mono_us: 2700000, duration_ms: 200, peak_deg: 22, vibrated: true,
    origin: 'automatic', vibrated_at_mono_us: 2500000, reference_rev: 'r_1', threshold_deg: 15
  });
  const originalUpdate = f.store.update.bind(f.store);
  const receiptCount = f.transport.sent.length;
  f.store.update = async () => { throw new Error('disk full'); };
  await rejects(f.ingest(reminder), 'STORAGE_UNAVAILABLE');
  assert.equal(f.transport.sent.length, receiptCount);
  f.store.update = originalUpdate;
  await f.ingest(reminder);
  assert.equal((await f.service.getSession(command.payload.session_id)).events.reminder_1.origin, 'automatic');
  assert.equal(f.transport.sent.at(-1).topic, 'posture/esp32_01/receipt');
});

test('frame validity, relative sign and frozen revision are enforced; missing data stays null', async () => {
  const f = await running();
  await f.ingest(data(f.command));
  await rejects(f.ingest(data(f.command, { relative_deg: [-10, -10, -7] })), 'ANGLE_CONVENTION_MISMATCH');
  await rejects(f.ingest(data(f.command, { config_rev: 'new_config' })), 'CONFIG_MISMATCH');
  const partial = data(f.command, { telemetry_seq: 2, sample_seq: 11, pitch_deg: [32, null, 12, 5], relative_deg: [null, null, 7],
    sensor_quality: ['OK', 'MISSING', 'OK', 'OK'], curve_valid: false, curve: null });
  await f.ingest(partial);
  assert.equal(f.service.device('esp32_01').telemetry.curve, null);
  await rejects(f.ingest({ ...partial, curve_valid: true }), 'INVALID_MESSAGE');
});

test('cluster telemetry is persisted before receipt and deduplicated by immutable message ID', async () => {
  const f = await running();
  const cluster = clusterData(f.command);
  await f.ingest(cluster);
  const records = (await f.store.get(`sessions/${cluster.session_id}/keyframes`)) || {};
  assert.equal(Object.keys(records).length, 1);
  assert.equal((await f.store.get(`sessions/${cluster.session_id}/data_messages/${cluster.message_id}`)).length, 64);
  assert.equal(f.transport.sent.filter(item => item.topic.endsWith('/receipt')).length, 1);

  await f.ingest(cluster);
  assert.equal(f.transport.sent.filter(item => item.topic.endsWith('/receipt')).length, 2);
  await rejects(f.ingest({ ...cluster, telemetry_seq: 2 }), 'MESSAGE_CONFLICT');
  await rejects(f.ingest(clusterData(f.command, { message_id: 'cluster_bad', sensor_valid_count: [4, 5, 5, 5] })), 'INVALID_MESSAGE');
});

test('a telemetry batch commits all clusters together before a single receipt and safely retries', async () => {
  const diagnostics = [];
  const f = await running(await fixture({ logTelemetry: entry => diagnostics.push(entry) }));
  const first = clusterData(f.command);
  const second = clusterData(f.command, { message_id: 'cluster_2', telemetry_seq: 2, sample_seq_first: 15, sample_seq: 19,
    t_mono_us: 3100000, cluster_start_mono_us: 3020000, cluster_end_mono_us: 3100000 });
  const { schema_version, device_id, boot_id, session_id } = first;
  const batch = { schema_version, device_id, boot_id, session_id, message_id: 'batch_1', t_mono_us: 3100000, frames: [first, second] };
  const ingest = message => f.service.ingest(`posture/${device_id}/data`, message);
  await rejects(ingest({ ...batch, frames: [second, first] }), 'INVALID_MESSAGE');

  const save = f.store.update.bind(f.store);
  const receipts = () => f.transport.sent.filter(item => item.topic.endsWith('/receipt'));
  let commits = 0;
  f.store.update = async updates => {
    if (Object.keys(updates).some(key => key.includes('/data_messages/'))) throw new Error('storage unavailable');
    return save(updates);
  };
  await rejects(ingest(batch), 'STORAGE_UNAVAILABLE');
  assert.equal(receipts().length, 0);
  assert.equal(await f.store.get(`sessions/${session_id}/keyframes`), null);
  assert.equal(diagnostics[0].storage_write_ms >= 0, true);
  assert.equal(diagnostics[0].receipt_publish_ms, undefined);

  f.store.update = async updates => {
    if (Object.keys(updates).some(key => key.includes('/data_messages/'))) {
      assert.equal(Object.keys(updates).filter(key => key.includes('/keyframes/')).length, 2);
      commits++;
    }
    return save(updates);
  };
  const publish = f.transport.publish.bind(f.transport);
  f.transport.publish = async () => { throw new Error('broker unavailable'); };
  await ingest(batch);
  assert.equal(receipts().length, 0);
  f.transport.publish = publish;
  await ingest(batch);
  await ingest(batch);
  assert.equal(commits, 1);
  assert.deepEqual(receipts().map(item => item.payload.message_id), ['batch_1', 'batch_1']);
  assert.equal(f.service.device(device_id).telemetry.telemetry_seq, 2);
  await rejects(ingest({ ...batch, t_mono_us: 3100001 }), 'MESSAGE_CONFLICT');
  assert.deepEqual(diagnostics.map(({ message_id, outcome, clusters_written }) => [message_id, outcome, clusters_written]), [
    ['batch_1', 'STORAGE_UNAVAILABLE', 0], ['batch_1', 'RECEIPT_PUBLISH_FAILED', 2], ['batch_1', 'ALREADY_STORED', 0],
    ['batch_1', 'ALREADY_STORED', 0], ['batch_1', 'MESSAGE_CONFLICT', 0]
  ]);
  assert.equal(diagnostics[1].dedupe_reads, 3);
  assert.ok(Number.isFinite(diagnostics[1].stored_at_ms));
  for (const field of ['queue_wait_ms', 'session_lookup_ms', 'dedupe_read_ms', 'storage_write_ms', 'receipt_publish_ms', 'post_receipt_ms', 'queue_work_ms']) {
    assert.ok(diagnostics[1][field] >= 0, field);
  }
  assert.equal(diagnostics[2].storage_write_ms, undefined);
});

test('offline clusters are stored and receipted without replacing live telemetry', async () => {
  const f = await running();
  const live = clusterData(f.command, { delivery_mode: 'live', captured_at_mono_us: 3000000 });
  await f.ingest(live);
  const cached = clusterData(f.command, { message_id: 'cluster_cached', delivery_mode: 'offline_cache',
    captured_at_mono_us: 3100000, telemetry_seq: 2, sample_seq_first: 15, sample_seq: 19,
    t_mono_us: 3100000, cluster_start_mono_us: 3020000, cluster_end_mono_us: 3100000 });
  await f.ingest(cached);
  await f.ingest(cached);
  const stored = await f.store.get(`sessions/${cached.session_id}/keyframes/${cached.boot_id}_${String(cached.sample_seq).padStart(12, '0')}`);
  assert.equal(stored.delivery_mode, 'offline_cache');
  assert.equal(stored.captured_at_mono_us, cached.t_mono_us);
  assert.ok(Number.isFinite(stored.received_at_ms));
  assert.equal(f.service.device('esp32_01').telemetry.sample_seq, live.sample_seq);
  assert.equal(f.transport.sent.filter(x => x.topic.endsWith('/receipt') && x.payload.message_id === cached.message_id).length, 2);
  await rejects(f.ingest({ ...cached, delivery_mode: 'live' }), 'MESSAGE_CONFLICT');
  await rejects(f.ingest({ ...cached, message_id: 'bad_cache', cache_hit: false }), 'INVALID_MESSAGE');
  await rejects(f.ingest({ ...cached, message_id: 'bad_time', captured_at_mono_us: 1 }), 'INVALID_MESSAGE');
  const next = clusterData(f.command, { message_id: 'cluster_live_2', delivery_mode: 'live',
    captured_at_mono_us: 3200000, telemetry_seq: 3, sample_seq_first: 20, sample_seq: 24,
    t_mono_us: 3200000, cluster_start_mono_us: 3120000, cluster_end_mono_us: 3200000 });
  await f.ingest(next);
  assert.equal(f.service.device('esp32_01').telemetry.sample_seq, next.sample_seq);
});

test('mixed cached and live clusters in one retried batch retain individual labels', async () => {
  const f = await running();
  const old = clusterData(f.command, { delivery_mode: 'offline_cache', captured_at_mono_us: 3000000 });
  const fresh = clusterData(f.command, { message_id: 'cluster_fresh', delivery_mode: 'live', captured_at_mono_us: 3100000,
    telemetry_seq: 2, sample_seq_first: 15, sample_seq: 19, t_mono_us: 3100000,
    cluster_start_mono_us: 3020000, cluster_end_mono_us: 3100000 });
  const batch = { schema_version: 2, device_id: old.device_id, boot_id: old.boot_id, session_id: old.session_id,
    message_id: 'mixed_batch', t_mono_us: 3100000, frames: [old, fresh] };
  const ingest = () => f.service.ingest(`posture/${old.device_id}/data`, batch);
  await ingest();
  await ingest();
  const stored = await f.store.get(`sessions/${old.session_id}/keyframes`);
  assert.deepEqual(Object.values(stored).map(x => x.delivery_mode).sort(), ['live', 'offline_cache']);
  assert.equal(f.service.device(old.device_id).telemetry.sample_seq, fresh.sample_seq);
  assert.equal(f.transport.sent.filter(x => x.topic.endsWith('/receipt') && x.payload.message_id === batch.message_id).length, 2);
});

test('live cluster telemetry starts at the first sequence of each session on the same boot', async () => {
  const f = await running();
  const first = clusterData(f.command, { telemetry_seq: 548 });
  await f.ingest(first);
  assert.equal(f.service.device('esp32_01').telemetry.telemetry_seq, first.telemetry_seq);

  const stop = await f.service.command('esp32_01', { command: 'STOP', session_id: first.session_id });
  await f.ingest(ack(stop, { t_mono_us: 4000000 }));
  const next = await f.service.command('esp32_01', { command: 'START', command_id: 'start_2' });
  await f.ingest(ack(next, { t_mono_us: 5000000 }));
  const initial = clusterData(next, { message_id: 'cluster_2', sample_seq: 19, sample_seq_first: 15, t_mono_us: 6000000,
    cluster_start_mono_us: 5900000, cluster_end_mono_us: 6000000 });
  await f.ingest(initial);

  const device = f.service.device('esp32_01');
  assert.equal(device.telemetry.session_id, next.payload.session_id);
  assert.equal(device.telemetry.telemetry_seq, 1);
  assert.deepEqual(device.telemetry.sensor_quality, ['OK', 'OK', 'OK', 'OK']);
  assert.equal(device.telemetry_stale, false);
});

test('cluster storage failure issues no receipt and retry stores the same message', async () => {
  const f = await running();
  const cluster = clusterData(f.command);
  const original = f.store.update.bind(f.store);
  f.store.update = async () => { throw new Error('disk full'); };
  await rejects(f.ingest(cluster), 'STORAGE_UNAVAILABLE');
  assert.equal(f.transport.sent.filter(item => item.topic.endsWith('/receipt')).length, 0);

  f.store.update = original;
  await f.ingest(cluster);
  assert.equal(f.transport.sent.filter(item => item.topic.endsWith('/receipt')).length, 1);
  assert.equal(Object.keys(await f.store.get(`sessions/${cluster.session_id}/keyframes`)).length, 1);
});

test('cluster backpressure issues no receipt and the same immutable message can be retried', async () => {
  const diagnostics = [];
  const f = await running(await fixture({ logTelemetry: entry => diagnostics.push(entry) }));
  const cluster = clusterData(f.command);
  f.service.queueDepth.set(cluster.device_id, 4);
  assert.equal((await f.ingest(cluster)).ignored, 'TELEMETRY_BACKPRESSURE');
  assert.equal(f.service.stats.telemetry_backpressure, 1);
  assert.deepEqual(diagnostics.map(({ message_id, outcome, queue_depth }) => [message_id, outcome, queue_depth]), [
    [cluster.message_id, 'TELEMETRY_BACKPRESSURE', 4]
  ]);
  assert.equal(f.transport.sent.filter(item => item.topic.endsWith('/receipt')).length, 0);
  f.service.queueDepth.delete(cluster.device_id);
  await f.ingest(cluster);
  assert.equal(f.service.stats.telemetry_backpressure, 1);
  assert.equal(f.transport.sent.filter(item => item.topic.endsWith('/receipt')).length, 1);
  assert.ok(await f.store.get(`sessions/${cluster.session_id}/data_messages/${cluster.message_id}`));
});

test('reboot interrupts running and pending sessions, old data does not become live', async () => {
  const f = await running(); await f.ingest(data(f.command));
  await f.ingest(state({ boot_id: 'boot_2', state_seq: 1 }));
  assert.equal((await f.service.getSession(f.command.payload.session_id)).meta.status, 'interrupted');
  assert.equal(f.service.device('esp32_01').telemetry, null);
  await f.ingest(data(f.command, { telemetry_seq: 2 })); assert.equal(f.service.device('esp32_01').telemetry, null);
  const pending = await f.service.command('esp32_01', { command: 'START' });
  await f.ingest(state({ boot_id: 'boot_3', state_seq: 1 }));
  assert.equal((await f.service.commandStatus(pending.command_id)).status, 'cancelled');
  assert.equal((await f.service.getSession(pending.payload.session_id)).meta.status, 'interrupted');
});

test('durable file reload keeps pending command without automatic replay until fresh state', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-store-'));
  t.after(() => removeTestDir(directory));
  const file = path.join(directory, 'state.json'); const store = await new FileStore(file).init();
  const first = await fixture({ store }); await first.ingest(state());
  const command = await first.service.command('esp32_01', { command: 'START' }); await first.service.close();
  const second = await fixture({ store: await new FileStore(file).init() });
  await second.service.tick(); assert.equal(second.transport.sent.length, 0);
  assert.equal(second.service.device('esp32_01').connection, 'offline');
  await second.ingest(state({ state_seq: 2, state: 'RUNNING', session_id: command.payload.session_id }));
  assert.equal((await second.service.commandStatus(command.command_id)).status, 'applied');
});

test('backend restart cancels pending commands from an older persisted device boot', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-store-'));
  t.after(() => removeTestDir(directory));
  const file = path.join(directory, 'state.json'); const store = await new FileStore(file).init();
  const first = await fixture({ store }); await first.ingest(state());
  const start = await first.service.command('esp32_01', { command: 'START', command_id: 'start_before_reboot' });
  await first.ingest(ack(start));
  const stop = await first.service.command('esp32_01', {
    command: 'STOP', session_id: start.payload.session_id, command_id: 'stop_before_reboot'
  });
  await first.service.close();

  await store.update({ 'devices/esp32_01/state': state({ boot_id: 'boot_2', state_seq: 1 }) });
  const second = await fixture({ store: await new FileStore(file).init() });
  await second.service.tick();

  assert.equal((await second.service.commandStatus(stop.command_id)).status, 'cancelled');
  assert.equal((await second.service.commandStatus(stop.command_id)).result.reason, 'DEVICE_REBOOT');
  assert.equal(second.service.device('esp32_01').pending_command_id, null);
});

test('history pagination and report use one cumulative snapshot per session and start-day timezone', async () => {
  const f = await running(); await f.ingest(summary(f.command));
  await f.ingest(summary(f.command, { summary_seq: 2, message_id: 'summary_2', elapsed_ms: 3000, valid_measurement_ms: 3000 }));
  const report = await f.service.reports({ from: localDay(1794405601000), to: localDay(1794405601000) });
  assert.equal(report.days[0].valid_measurement_ms, 3000); assert.equal(report.days[0].incomplete_count, 1);
  const page = await f.service.history(f.command.payload.session_id, 'summaries', { limit: 1 });
  assert.equal(page.items[0].summary_seq, 2); assert.ok(page.next_cursor);
  assert.equal((await f.service.history(f.command.payload.session_id, 'summaries', { limit: 1, before: page.next_cursor })).items[0].summary_seq, 1);
  await rejects(f.service.reports({ to: 'garbage' }), 'INVALID_QUERY');
});

test('unsupported firmware, topic mismatch, unsafe ID and oversized message are rejected', () => {
  assert.throws(() => validateMessage('posture/esp32_01/data', { device_id: 'esp32_01', pitch: [1, 2, 3, 4] }), { code: 'SCHEMA_UNSUPPORTED' });
  assert.throws(() => validateMessage('posture/other/state', state()), { code: 'DEVICE_MISMATCH' });
  assert.throws(() => validateMessage('posture/esp32_01/state', state({ boot_id: '../boot' })), { code: 'INVALID_MESSAGE' });
  assert.throws(() => validateMessage('posture/esp32_01/state', Buffer.alloc(17000)), { code: 'PAYLOAD_TOO_LARGE' });
});

test('protocol examples conform to the live device-message validator', async () => {
  const directory = path.resolve(__dirname, '../../backend/integrations/mqtt/examples');
  for (const type of ['state', 'ack', 'data', 'summary', 'event']) {
    const body = JSON.parse(await fs.readFile(path.join(directory, `${type}.json`), 'utf8'));
    assert.equal(validateMessage(`posture/esp32_01/${type}`, body).type, type);
  }
});

test('nullable Firebase records round-trip without leaking storage markers to the API', () => {
  const value = { reference_rev: null, reference: null, values: [null, 0, null], empty: [], object: {} };
  assert.deepEqual(decode(encode(value)), value);
  assert.throws(() => encode({ __spt_type__: 'null' }), /Reserved persistence key/);
});

test('closed events cannot reopen and telemetry cannot replace the live view after final', async () => {
  const f = await running();
  await f.ingest(event(f.command, { ended_at_mono_us: 4000000 }));
  await rejects(f.ingest(event(f.command, { message_id: 'event_reopen', event_seq: 2 })), 'EVENT_REGRESSION');
  await f.ingest(data(f.command)); const previous = f.service.device('esp32_01').telemetry;
  await f.ingest(summary(f.command, { is_final: true }));
  await f.ingest(data(f.command, { telemetry_seq: 2, sample_seq: 20 }));
  assert.deepEqual(f.service.device('esp32_01').telemetry, previous);
});

test('queued work is bounded and telemetry may be dropped under backpressure', async () => {
  const f = await fixture(); let release;
  const pending = new Promise(resolve => { release = resolve; });
  const works = Array.from({ length: 128 }, () => f.service.serial('esp32_01', () => pending));
  await rejects(f.service.serial('esp32_01', () => true), 'DEVICE_BUSY');
  const sample = data({ device_id: 'esp32_01', payload: { target_boot_id: 'boot_1', session_id: 'ses_backpressure' } });
  assert.equal((await f.service.ingest('posture/esp32_01/data', sample)).ignored, 'TELEMETRY_BACKPRESSURE');
  release(); await Promise.all(works); assert.equal(f.service.queueDepth.size, 0);
});

test('telemetry never reads the complete history tree and caches immutable session context', async () => {
  const f = await running(); const reads = []; const get = f.store.get.bind(f.store);
  f.store.get = async key => { reads.push(key); return get(key); };
  await f.ingest(data(f.command)); reads.length = 0;
  await f.ingest(data(f.command, { sample_seq: 11, telemetry_seq: 2 }));
  reads.length = 0;
  await f.ingest(data(f.command, { sample_seq: 12, telemetry_seq: 3 }));
  assert.equal(reads.length, 0);
  const cfg = snapshot(); cfg.geometry_rev = 'changed_geometry';
  await rejects(f.ingest(state({ state_seq: 2, state: 'RUNNING', session_id: f.command.payload.session_id, config: cfg })), 'CONFIG_MISMATCH');
});

test('a slow session read cannot repopulate the cache after final is saved', async () => {
  const active = await running();
  const f = await fixture({ store: active.store });
  const sessionId = active.command.payload.session_id;
  const finalPath = `sessions/${sessionId}/final`;
  const get = f.store.get.bind(f.store);
  let started, release;
  const reading = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  f.store.get = async key => {
    const value = await get(key);
    if (key === finalPath && value === null) { started(); await blocked; }
    return value;
  };

  const oldRead = f.service.sessionInfo(sessionId);
  await reading;
  const final = summary(active.command, { is_final: true });
  try {
    await f.service.persist({ [finalPath]: final, [`sessions/${sessionId}/meta/storage_status`]: 'saved' });
  } finally { release(); await oldRead; }

  const saved = await f.service.sessionInfo(sessionId);
  assert.equal(saved.meta.storage_status, 'saved');
  assert.deepEqual(saved.final, final);
});

test('dictionary keys do not resolve inherited JavaScript properties', async () => {
  const store = await new FileStore().init();
  assert.equal(await store.get('devices/toString'), null);
  await store.update({ 'devices/toString/state': { online: true } });
  assert.deepEqual(await store.get('devices/toString/state'), { online: true });
  await assert.rejects(store.update({ 'devices/__proto__/polluted': true }), /Invalid storage path/);
  assert.equal({}.polluted, undefined);
  assert.throws(() => validateMessage('posture/constructor/state', state({ device_id: 'constructor' })), { code: 'INVALID_MESSAGE' });
});

test('late storage commit preserves command reservation and final retry refreshes cached status', async () => {
  const f = await fixture(); await f.ingest(state()); const update = f.store.update.bind(f.store);
  let failOnce = true;
  f.store.update = async updates => { await update(updates); if (failOnce) { failOnce = false; throw new Error('Committed after caller timeout'); } };
  await rejects(f.service.command('esp32_01', { command: 'START', command_id: 'uncertain_start' }), 'STORAGE_UNAVAILABLE');
  await rejects(f.service.command('esp32_01', { command: 'START' }), 'COMMAND_PENDING');
  f.advance(2500); await f.service.tick();
  const command = await f.service.commandStatus('uncertain_start'); assert.equal(f.transport.sent.at(-1).payload.command_id, command.command_id);
  await f.ingest(ack(command)); await f.service.sessionInfo(command.payload.session_id);
  failOnce = true;
  const final = summary(command, { is_final: true });
  await rejects(f.ingest(final), 'STORAGE_UNAVAILABLE');
  await f.ingest(final);
  assert.equal((await f.service.sessionInfo(command.payload.session_id)).meta.storage_status, 'saved');
});

test('file-backed running heartbeats avoid rewriting history but preserve state transitions', async () => {
  const f = await running();
  const current = structuredClone(f.service.devices.get('esp32_01').state);
  let writes = 0;
  const update = f.store.update.bind(f.store);
  f.store.update = async changes => { writes++; return update(changes); };
  await f.service.onState({ ...current, state: 'RUNNING', state_seq: current.state_seq + 1,
    t_mono_us: current.t_mono_us + 1000000, cluster_overflows: 3 }, false, Date.now());
  assert.equal(writes, 0);
  assert.equal(f.service.devices.get('esp32_01').state.cluster_overflows, 3);
  await f.service.onState({ ...current, state: 'STOPPING', state_seq: current.state_seq + 2,
    t_mono_us: current.t_mono_us + 2000000 }, false, Date.now());
  assert.equal(writes, 1);
  assert.equal((await f.store.get('devices/esp32_01/state')).state, 'STOPPING');
});
