'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseArgs, summarizeExperiment, summarizeGeometry, straightReferenceNodes, waitForCommand,
  loggerConfig, makeApi, collectData, reconcileStart
} = require('../../backend/scripts/experiment-logger');

test('experiment options validate duration and device ID', () => {
  assert.deepEqual(parseArgs(['--device', 'esp32_02', '--seconds', '30']), {
    device: 'esp32_02', seconds: 30, output: null
  });
  assert.throws(() => parseArgs(['--seconds', '2']), /from 5 to 3600/);
  assert.throws(() => parseArgs(['--device', '../bad']), /Invalid --device/);
});

test('experiment summary calculates acquisition rate, valid coverage and zero-degree errors', () => {
  const live = [
    { sample_seq: 10, t_mono_us: 1000000 },
    { sample_seq: 12, t_mono_us: 1040000 }
  ];
  const data = [
    {
      message_id: 'a', sample_seq_first: 10, sample_seq: 14, t_mono_us: 1080000,
      sample_count: 5, sensor_valid_count: [5, 5, 5, 5], sensor_quality: ['OK', 'OK', 'OK', 'OK'],
      pitch_deg: [1, -2, 0, -1], measurement_valid: true, sample_gap_before: false,
      curve_valid: true,
      curve: { nodes_mm: [[0, 0], [3, 70], [0, 140], [0, 210]] }
    },
    {
      message_id: 'b', sample_seq_first: 15, sample_seq: 19, t_mono_us: 1180000,
      sample_count: 5, sensor_valid_count: [5, 0, 5, 5], sensor_quality: ['OK', 'MISSING', 'OK', 'OK'],
      pitch_deg: [3, null, 0, 1], measurement_valid: false, sample_gap_before: true
    },
    {
      message_id: 'b', sample_seq_first: 15, sample_seq: 19, t_mono_us: 1180000,
      sample_count: 5, sensor_valid_count: [5, 0, 5, 5], sensor_quality: ['OK', 'MISSING', 'OK', 'OK'],
      pitch_deg: [3, null, 0, 1], measurement_valid: false, sample_gap_before: true
    }
  ];
  const summary = summarizeExperiment({
    live, data,
    finalSummary: { is_final: true, elapsed_ms: 1000, valid_measurement_ms: 800, invalid_ms: 200 },
    expectedDurationMs: 1200,
    geometryDistancesMm: [70, 70, 70]
  });

  assert.equal(summary.live_report_rate_hz, 25);
  assert.equal(summary.estimated_sensor_sample_rate_hz, 50);
  assert.equal(summary.unique_data_clusters, 2);
  assert.equal(summary.valid_clusters, 1);
  assert.equal(summary.valid_cluster_percent, 50);
  assert.equal(summary.valid_sensor_sample_percent, 87.5);
  assert.equal(summary.gap_clusters, 1);
  assert.equal(summary.elapsed_ms, 1000);
  assert.equal(summary.duration_difference_ms, -200);
  assert.equal(summary.valid_duration_percent, 80);
  assert.equal(summary.zero_degree_error_by_sensor[0].mae_deg, 2);
  assert.equal(summary.zero_degree_error_by_sensor[0].rmse_deg, Math.sqrt(5));
  assert.equal(summary.zero_degree_error_by_sensor[3].mae_deg, 1);
  assert.equal(summary.zero_degree_error_by_sensor[3].rmse_deg, 1);
  assert.deepEqual(straightReferenceNodes([70, 70, 70]), [[0, 0], [0, 70], [0, 140], [0, 210]]);
  assert.equal(summary.geometry_error_vs_straight_zero_pitch.mae_mm, 0.75);
  assert.equal(summary.geometry_error_vs_straight_zero_pitch.rmse_mm, 1.5);
  assert.equal(summary.geometry_error_vs_straight_zero_pitch.max_error_mm, 3);
  assert.equal(summarizeGeometry([], null).reason, 'device_geometry_distances_unavailable');
  assert.equal(summarizeGeometry([], [70, 70, 70]).reason, 'no_valid_curve_samples');
  assert.equal(summary.final_summary_received, true);
});

test('command status unknown is reconciled instead of immediately treated as failure', async () => {
  const statuses = [503, 'unknown', 'applied'];
  const api = { commandStatus: async () => {
    const status = statuses.shift();
    if (status === 503) throw Object.assign(new Error('Temporarily unavailable'), { status });
    return { status };
  } };
  const command = await waitForCommand(api, 'stop_1', 2000);
  assert.equal(command.status, 'applied');
});

test('experiment records each in-window cluster once even if a batch flushes after capture', () => {
  const frame = (seq, from, to) => ({ message_id: `cluster_${seq}`, sample_seq: seq, cluster_start_mono_us: from,
    t_mono_us: to, sample_count: 5, pitch_deg: [1, 2, 3, 4], measurement_valid: true, sensor_valid_count: [5, 5, 5, 5] });
  const first = frame(5, 100, 180);
  const last = frame(10, 200, 280);
  const data = new Map(), rows = [];
  const window = { active: false, fromUs: 100, toUs: 300 };
  collectData({ frames: [frame(0, 40, 110), first, last, frame(15, 270, 350)] }, window, data, rows);
  collectData(first, window, data, rows);
  assert.deepEqual([...data.values()], [first, last]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].split(',').slice(13, 17), ['1', '2', '3', '4']);
  const summary = summarizeExperiment({ live: [], data: [...data.values()] });
  assert.equal(summary.unique_data_clusters, 2);
  assert.equal(summary.valid_sensor_samples, 40);
});

test('cleanup can identify a running session when START status requests fail', async () => {
  const api = {
    commandStatus: async () => { throw new Error('Temporary failure'); },
    session: async id => ({ meta: { status: id === 'ses_running' ? 'running' : 'stopped' } })
  };
  assert.deepEqual(await reconcileStart(api, 'exp_start_1', 'ses_running'), { running: true, sessionId: 'ses_running' });
  assert.deepEqual(await reconcileStart(api, 'exp_start_2', 'ses_stopped'), { running: false, sessionId: 'ses_stopped' });
  api.commandStatus = async () => ({ status: 'applied', payload: { session_id: 'ses_running' } });
  assert.deepEqual(await reconcileStart(api, 'exp_start_3'), { running: true, sessionId: 'ses_running' });
});

test('logger requires owner credentials in account mode and authenticates before protected API use', async () => {
  const base={API_TOKEN:'a'.repeat(24),MQTT_USERNAME:'logger',MQTT_PASSWORD:'mqtt-secret'};
  assert.equal(loggerConfig({...base,ACCOUNT_ENABLED:'false'}).accountEnabled,false);
  assert.throws(()=>loggerConfig({...base,ACCOUNT_ENABLED:'true'}),/EXPERIMENT_EMAIL and EXPERIMENT_PASSWORD/);
  const calls=[];
  const api=makeApi({baseUrl:'http://localhost:1880',token:base.API_TOKEN,fetchImpl:async(url,options)=>{
    calls.push({url:String(url),options});
    if(String(url).endsWith('/account/login'))return {ok:true,headers:new Headers({'set-cookie':'spt_session=firebase-session; Path=/; HttpOnly'}),json:async()=>({ok:true})};
    return {ok:true,headers:new Headers(),json:async()=>({command_id:'start_1'})};
  }});
  await api.login('owner@example.test','account-password');
  await api.command('esp32_01',{command:'START'});
  assert.equal(calls.length,2);
  assert.equal(calls[0].options.headers.Authorization,`Bearer ${base.API_TOKEN}`);
  assert.equal(calls[1].options.headers.Cookie,'spt_session=firebase-session');
  assert.equal(calls[1].options.headers.Authorization,`Bearer ${base.API_TOKEN}`);
});
