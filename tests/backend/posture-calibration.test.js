'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FileStore } = require('../../backend/integrations/firebase/store');
const { AccountRuntime } = require('../../backend/logic/account-runtime');
const { PostureCalibration } = require('../../backend/logic/posture-calibration');
const { accountRoute } = require('../../backend/node-red/api');
const { config, state, snapshot } = require('./helpers');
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
