'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  METRIC, METRIC_VERSION, LEGACY_P1_METRIC, LEGACY_P1_VERSION,
  evaluateFrame, relativeAngles
} = require('../../backend/logic/reference');
const { normalizeSession, intervalPieces } = require('../../backend/analytics/adapter');
const { emptyTotals, results } = require('../../backend/analytics/statistics');
const { comparison } = require('../../backend/analytics/insights');
const { validateMessage } = require('../../backend/integrations/mqtt/protocol');
const { data, snapshot } = require('./helpers');
const { record, frame } = require('./analytics-fixtures');

function frameAt(pitch, config = snapshot(true)) {
  return {
    t_mono_us: 1000000, pitch_deg: pitch, relative_deg: relativeAngles(pitch),
    sensor_quality: pitch.map(value => value === null ? 'MISSING' : 'OK')
  };
}

test('backend RMS matches the firmware vector cases and remains in degrees', () => {
  const config = snapshot(true);
  config.reference.pitch_deg = [0, 0, 0, 0];
  const cases = [
    [[0, 0, 0, 0], 0], [[5, 0, 0, 0], 2.5], [[0, 5, 0, 0], 2.5],
    [[5, 5, 0, 0], Math.sqrt(12.5)], [[5, 5, 5, 5], 5], [[5, -5, 5, -5], 5]
  ];
  for (const [pitch, expected] of cases) {
    const result = evaluateFrame(frameAt(pitch), config, 'reference');
    assert.equal(result.deviation.metric, METRIC);
    assert.equal(result.deviation.metric_version, METRIC_VERSION);
    assert.ok(Math.abs(result.deviation.value_deg - expected) < 0.001);
  }
});

test('RMS wraps both directions at 180 degrees and invalidates every incomplete input', () => {
  const config = snapshot(true);
  assert.equal(evaluateFrame(frameAt([179, 0, 0, 0]), {
    ...config, reference: { ...config.reference, pitch_deg: [-179, 0, 0, 0] }
  }, 'reference').deviation.value_deg, 1);
  assert.equal(evaluateFrame(frameAt([-179, 0, 0, 0]), {
    ...config, reference: { ...config.reference, pitch_deg: [179, 0, 0, 0] }
  }, 'reference').deviation.value_deg, 1);

  for (let sensor = 0; sensor < 4; sensor++) {
    const pitch = [1, 2, 3, 4], quality = ['OK', 'OK', 'OK', 'OK'];
    pitch[sensor] = null;
    quality[sensor] = 'MISSING';
    const result = evaluateFrame({ ...frameAt([1, 2, 3, 4]), pitch_deg: pitch, sensor_quality: quality }, config, 'reference');
    assert.equal(result.metric_valid, false);
    assert.equal(result.deviation, null);
  }
  assert.equal(evaluateFrame(frameAt([1, 2, 3, 4]), { ...config, reference: null }, 'reference').deviation, null);
  assert.equal(evaluateFrame({ ...frameAt([1, 2, 3, 4]), pitch_deg: undefined }, config, 'reference').deviation, null);
});

test('MQTT accepts explicit RMS v1 and legacy P1 payloads, but rejects unknown RMS versions', () => {
  const command = { device_id: 'esp32_01', payload: { target_boot_id: 'boot_1', session_id: 'session_1' } };
  const payload = data(command, {
    reference_rev: 'r_1', metric_valid: true,
    deviation: { metric: METRIC, metric_version: METRIC_VERSION, value_deg: 5 }
  });
  assert.equal(validateMessage('posture/esp32_01/data', payload).type, 'data');
  const legacy = { ...payload, deviation: { metric: LEGACY_P1_METRIC, value_deg: 5 } };
  assert.equal(validateMessage('posture/esp32_01/data', legacy).type, 'data');
  assert.throws(() => validateMessage('posture/esp32_01/data', {
    ...payload, deviation: { ...payload.deviation, metric_version: METRIC_VERSION + 1 }
  }), { code: 'INVALID_MESSAGE' });
});

test('historical P1 summaries remain identified as legacy and cannot compare with RMS v1', () => {
  const legacyRecord = record('legacy');
  const legacy = normalizeSession(legacyRecord);
  assert.equal(legacy.metric, LEGACY_P1_METRIC);
  assert.equal(legacy.metricVersion, LEGACY_P1_VERSION);

  const noMetricMetadata = structuredClone(legacyRecord);
  delete noMetricMetadata.final.deviation_stats.metric;
  delete noMetricMetadata.final.metric;
  assert.equal(normalizeSession(noMetricMetadata).metric, LEGACY_P1_METRIC);

  const legacyFrames = intervalPieces(frame(legacyRecord, 0, [52, 22, 12, 5]),
    frame(legacyRecord, 100, [52, 22, 12, 5]), legacy);
  assert.equal(legacyFrames[0].totals.deviationBinsMs[4], 100);
  assert.equal(legacyFrames[0].totals.deviationBinsMs[2], 0);

  const rmsRecord = structuredClone(legacyRecord);
  rmsRecord.final.deviation_stats.metric = METRIC;
  rmsRecord.final.deviation_stats.metric_version = METRIC_VERSION;
  const rms = normalizeSession(rmsRecord);
  assert.equal(rms.metric, METRIC);
  assert.equal(rms.metricVersion, METRIC_VERSION);
  assert.notDeepEqual(legacy.totals.groups, rms.totals.groups);
  assert.equal(comparison(
    { sessionCount: 1, groups: legacy.totals.groups, aboveRate: 10, eventRate: 1, validMs: 1000 },
    { sessionCount: 1, groups: rms.totals.groups, aboveRate: 10, eventRate: 1, validMs: 1000 }
  ).comparable, false);
});

test('reference-dependent event rate uses valid metric time', () => {
  const totals = emptyTotals();
  totals.validMs = 2 * 3600000;
  totals.metricMs = 3600000;
  totals.eventCount = 2;
  assert.equal(results(totals).eventRate, 2);
});
