'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FileStore } = require('../../backend/integrations/firebase/store');
const { AccountRuntime } = require('../../backend/logic/account-runtime');
const { PostureCalibration } = require('../../backend/logic/posture-calibration');
const { accountRoute } = require('../../backend/node-red/api');
const { config, state, snapshot, ack, data } = require('./helpers');
const { relativeAngles } = require('../../backend/logic/reference');

async function fixture() {
  const store = await new FileStore().init();
  await store.update({ 'device_owners/esp32_01': { uid: 'alice', linked_at_ms: 1 } });
  let now = 1000000, sequence = 0, mono = 1000000;
  const published = [];
  const runtime = await new AccountRuntime({ store, config, now: () => now,
    accounts: { authenticate: async req => ({ uid: req.uid }), auth: {} },
    transport: { connected: true, publish: async (_topic, payload) => published.push(payload), async close() {} } }).init();
  const { service, calibration } = await runtime.forUser('alice');
  const feed = async (pitch = [12, 8, -6, 2], options = {}) => {
    now += options.gap || 1000; mono += (options.gap || 1000) * 1000;
    const diagnostic = { ...snapshot(), diagnostic_only: true, reference_supported: false,
      mounting_confirmed: false, distances_mm: null };
    const quality = options.quality || ['OK', 'OK', 'OK', 'OK'];
    const message = state({ state_seq: ++sequence, t_mono_us: mono, config: options.config || diagnostic,
      idle_sample: { t_mono_us: mono, pitch_deg: pitch, relative_deg: relativeAngles(pitch), sensor_quality: quality },
      ...(options.wire || {}) });
    await runtime.ingest('posture/esp32_01/state', message, { retained: options.retained === true });
    return message;
  };
  const request = (uid, path = '/devices/esp32_01/calibration', method = 'GET', body) => accountRoute(runtime,
    { uid, url: '/api/v1' + path, method, headers: {}, body }, { status() { return this; } }, new Set());
  return { store, runtime, calibration, service, published, feed, request, advance: ms => { now += ms; } };
}

test('account role is read from server-owned data for each authenticated user', async () => {
  const f = await fixture();
  await f.store.update({ 'account_roles/alice': { admin: true } });
  assert.equal((await f.request('alice', '/account/me')).role, 'admin');
  assert.equal((await f.request('bob', '/account/me')).role, 'user');
  await f.runtime.close();
});

test('saved setup completion belongs to the authenticated account and preserves calibration requirements', async () => {
  const f = await fixture();
  await f.store.update({ 'account_setup/alice/completed': true });
  assert.equal((await f.request('alice', '/account/me')).setup_complete, true);
  assert.equal((await f.request('bob', '/account/me')).setup_complete, false);
  await f.feed();
  await assert.rejects(f.request('alice', '/devices/esp32_01/commands', 'POST', { command: 'START', personal_calibration: true }), { code: 'PERSONAL_REFERENCE_REQUIRED' });
  await f.runtime.close();
});

test('a new account starts without a baseline, captures actual MPU angles and freezes them for measurement-only sessions', async () => {
  const f = await fixture();
  await f.feed();
  assert.equal((await f.request('alice')).reference, null);
  await assert.rejects(f.request('bob'), { code: 'DEVICE_NOT_FOUND' });
  await assert.rejects(f.request('alice', undefined, 'POST', { guided_confirmation: false }), { code: 'GUIDANCE_REQUIRED' });
  await assert.rejects(f.request('alice', '/devices/esp32_01/commands', 'POST', { command: 'START', personal_calibration: true }), { code: 'PERSONAL_REFERENCE_REQUIRED' });
  await f.request('alice', undefined, 'POST', { guided_confirmation: true, pitch_deg: [0, 0, 0, 0], tolerance_deg: 8 });
  assert.equal((await f.request('alice')).capture.stable_ms, 0);
  // Re-reading a cached heartbeat cannot advance calibration.
  await f.calibration.observe('esp32_01');
  assert.equal((await f.request('alice')).capture.stable_ms, 0);
  for (let index = 0; index < 6; index++) await f.feed();
  const result = await f.request('alice');
  assert.equal(result.capture.status, 'saved');
  assert.equal(result.ready, true);
  result.reference.pitch_deg.forEach((angle, index) => assert.ok(Math.abs(angle - [12, 8, -6, 2][index]) < 1e-9));
  assert.equal(result.reference.sample_count, 6);
  assert.equal(result.reference.tolerance_deg, 8);
  assert.deepEqual(await f.store.get('users/alice/posture_calibrations/esp32_01/current'), result.reference);
  assert.equal(await f.store.get('users/bob/posture_calibrations'), null);
  assert.deepEqual(f.published, [], 'Capturing a reference sends no command to the board or motor');
  const reloaded = new PostureCalibration({ store: f.service.store, service: f.service });
  assert.deepEqual((await reloaded.view('esp32_01')).reference, result.reference);
  const command = await f.request('alice', '/devices/esp32_01/commands', 'POST',
    { command: 'START', command_id: 'personal_start', personal_calibration: true, mode: 'reference' });
  assert.equal(command.payload.mode, 'measurement_only');
  assert.equal(command.payload.email_alert, undefined);
  assert.deepEqual((await f.service.sessionInfo(command.payload.session_id)).personal_reference, result.reference);
  assert.ok(f.published.every(item => !['SET_REMINDER', 'TEST_VIBRATION', 'SET_REFERENCE'].includes(item.command)));
  await f.runtime.close();
});

test('personal-capable firmware gets the Firebase baseline frozen into START and evaluates all four MPU angles', async () => {
  const f = await fixture();
  const capable = { ...snapshot(), diagnostic_only:true, mounting_confirmed:false, distances_mm:null,
    reference_supported:false, personal_reference_supported:true };
  await f.feed(undefined,{config:capable});
  await f.request('alice',undefined,'POST',{guided_confirmation:true});
  for(let index=0;index<6;index++)await f.feed(undefined,{config:capable});
  const baseline=(await f.request('alice')).reference;
  assert.deepEqual(f.published,[],'Setup still does not send motor or reference commands');
  const command=await f.request('alice','/devices/esp32_01/commands','POST',{
    command:'START',command_id:'start_personal_rms',personal_calibration:true,
    personal_reference:{pitch_deg:[0,0,0,0]},mode:'measurement_only'
  });
  assert.equal(command.payload.mode,'reference');
  assert.equal(f.service.device('esp32_01').state.config.reference_rev,null,'Preparing START must not replace the device-global reference');
  assert.deepEqual(command.payload.personal_reference.pitch_deg,baseline.pitch_deg,'The browser cannot choose the reference angles');
  const session=await f.service.sessionInfo(command.payload.session_id);
  assert.deepEqual(session.personal_reference,baseline);
  assert.equal(session.config_snapshot.reference_rev,baseline.reference_rev);
  assert.equal(session.config_snapshot.mounting_confirmed,false,'An angle reference does not invent physical geometry');
  assert.equal(session.config_snapshot.distances_mm,null);
  await f.runtime.ingest('posture/esp32_01/ack',ack(command,{config:session.config_snapshot}),{});
  await f.feed(undefined,{config:session.config_snapshot,wire:{state:'RUNNING',session_id:command.payload.session_id,idle_sample:null}});
  const pitch=baseline.pitch_deg.map((angle,index)=>angle+(index===2?20:0));
  const frame=data(command,{t_mono_us:10000000,curve_valid:false,curve:null,reference_rev:baseline.reference_rev,
    pitch_deg:pitch,relative_deg:relativeAngles(pitch),metric_valid:true,
    deviation:{metric:'rms_reference_deviation',metric_version:1,value_deg:10}});
  await f.runtime.ingest('posture/esp32_01/data',frame,{});
  assert.equal(f.service.device('esp32_01').telemetry.deviation.value_deg,10);
  await assert.rejects(f.runtime.ingest('posture/esp32_01/data',{
    ...frame,telemetry_seq:2,sample_seq:11,reference_rev:'old_wearer_reference'
  },{}),{code:'CONFIG_MISMATCH'});
  await f.runtime.close();
});

test('a personal session cannot use a baseline for another sensor configuration', async () => {
  const f=await fixture();
  await f.feed(undefined,{config:{...snapshot(),personal_reference_supported:true}});
  await assert.rejects(f.service.command('esp32_01',{command:'START',mode:'reference'},{personalReference:{
    device_id:'esp32_01',reference_rev:'personal_stale',calibration_rev:'old_calibration',geometry_rev:'g_1',pitch_deg:[0,0,0,0]
  }}),{code:'REFERENCE_STALE'});
  await f.runtime.close();
});

test('movement, missing sensors, stale samples and data gaps restart the stable window', async () => {
  const f = await fixture();
  await f.feed();
  await f.request('alice', undefined, 'POST', { guided_confirmation: true });
  await f.feed(); await f.feed();
  await f.feed([20, 8, -6, 2]);
  assert.equal((await f.request('alice')).capture.status, 'unstable');
  await f.feed([20, 8, -6, null], { quality: ['OK', 'OK', 'OK', 'MISSING'] });
  assert.equal((await f.request('alice')).capture.status, 'invalid');
  await f.feed(); await f.feed();
  await f.feed(undefined, { gap: 2000 });
  assert.equal((await f.request('alice')).capture.stable_ms, 0);
  for (let index = 0; index < 4; index++) await f.feed();
  assert.equal((await f.request('alice')).reference, null);
  await f.feed();
  assert.equal((await f.request('alice')).capture.status, 'saved');
  await f.runtime.close();
});

test('recalibration keeps the old reference on storage failure and ignores a device-global reference', async () => {
  const f = await fixture();
  await f.feed(undefined, { config: snapshot(true) });
  assert.equal((await f.request('alice')).reference, null, 'Firmware reference from a previous wearer is not the personal baseline');
  await f.request('alice', undefined, 'POST', { guided_confirmation: true });
  for (let index = 0; index < 6; index++) await f.feed();
  const original = (await f.request('alice')).reference;
  assert.ok(original);
  await f.request('alice', undefined, 'POST', { guided_confirmation: true });
  const update = f.service.store.update;
  f.service.store.update = async updates => {
    if (Object.keys(updates).some(key => key.startsWith('posture_calibrations/'))) throw new Error('Database unavailable');
    return update(updates);
  };
  for (let index = 0; index < 6; index++) await f.feed([20, 12, -5, 4]);
  const failed = await f.request('alice');
  assert.equal(failed.capture.status, 'error');
  assert.deepEqual(failed.reference, original);
  f.service.store.update = update;
  await f.request('alice', undefined, 'POST', { guided_confirmation: true });
  for (let index = 0; index < 6; index++) await f.feed([20, 12, -5, 4]);
  assert.notEqual((await f.request('alice')).reference.reference_rev, original.reference_rev);
  await f.runtime.close();
});

test('capture rejects partial data, retained heartbeats, reboot and disconnect', async () => {
  const f = await fixture();
  await f.feed([12, 8, -6, null], { quality: ['OK', 'OK', 'OK', 'MISSING'] });
  await assert.rejects(f.request('alice', undefined, 'POST', { guided_confirmation: true }), { code: 'SENSOR_INVALID' });
  f.advance(16000);
  await f.feed(undefined, { retained: true });
  await assert.rejects(f.request('alice', undefined, 'POST', { guided_confirmation: true }), { code: 'DEVICE_OFFLINE' });
  await f.feed();
  await f.request('alice', undefined, 'POST', { guided_confirmation: true });
  await f.feed(undefined, { wire: { boot_id: 'boot_2' } });
  assert.equal((await f.request('alice')).capture.status, 'error');
  await f.request('alice', undefined, 'POST', { guided_confirmation: true });
  f.advance(16000);
  assert.equal((await f.request('alice')).capture.status, 'error');
  assert.equal((await f.request('alice')).reference, null);
  await f.runtime.close();
});
