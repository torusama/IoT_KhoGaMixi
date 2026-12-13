'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { keyframe, deliveryMode, BackendDashboard } = require('./backend-adapter');

test('cache labels require explicit, consistent delivery metadata', () => {
  assert.equal(deliveryMode({}), null);
  assert.equal(deliveryMode({ delivery_mode: 'offline_cache' }), 'offline_cache');
  assert.equal(deliveryMode({ cache_hit: true }), 'offline_cache');
  assert.equal(deliveryMode({ cache_hit: false }), 'live');
  assert.equal(deliveryMode({ delivery_mode: 'live', cache_hit: true }), null);
  const sample = keyframe({ sample_seq: 8, t_mono_us: 2000000, delivery_mode: 'offline_cache',
    cache_seq: 7, received_at_ms: 9000, pitch_deg: [1,2,3,4] }, 1000, 1000000);
  assert.equal(sample.t, 2000);
  assert.equal(sample.capturedEstimated, true);
  assert.equal(sample.receivedAt, 9000);
  assert.equal(sample.cacheSeq, 7);
  assert.equal(sample.deliveryMode, 'offline_cache');
  assert.equal(keyframe({ captured_at_unix_ms: 42 }, null, null).capturedEstimated, false);
});

test('cached replay is not accepted as a current live reading', () => {
  const dashboard = new BackendDashboard({ deviceId: 'esp32_01', api: {} });
  const result = dashboard.acceptLive({ device_id: 'esp32_01', sample_seq: 1,
    sensor_quality: ['OK','OK','OK','OK'], pitch_deg: [1,2,3,4], delivery_mode: 'offline_cache' });
  assert.equal(result, null);
  assert.equal(dashboard.liveFrame, undefined);
  assert.equal(dashboard.acceptLive({ device_id: 'esp32_01', sample_seq: 2,
    sensor_quality: ['OK','OK','OK','OK'], pitch_deg: [1,2,3,4], delivery_mode: 'live', cache_hit: true }), null);
});