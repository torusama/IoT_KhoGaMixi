'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mqtt = require('mqtt');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function parseArgs(args) {
  const options = { device: process.env.DEVICE_ID || 'esp32_01', seconds: 60, output: null };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') return { ...options, help: true };
    if (!['--device', '--seconds', '--output'].includes(arg)) throw new Error(`Unknown option: ${arg}`);
    const value = args[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    if (arg === '--device') options.device = value;
    if (arg === '--seconds') options.seconds = Number(value);
    if (arg === '--output') options.output = value;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(options.device)) throw new Error('Invalid --device');
  if (!Number.isSafeInteger(options.seconds) || options.seconds < 5 || options.seconds > 3600) {
    throw new Error('--seconds must be an integer from 5 to 3600');
  }
  return options;
}

function wrapDegrees(value) {
  return ((value + 180) % 360 + 360) % 360 - 180;
}

function straightReferenceNodes(distancesMm) {
  if (!Array.isArray(distancesMm) || distancesMm.length !== 3 ||
      distancesMm.some(distance => !Number.isFinite(distance) || distance <= 0)) return null;
  const [d12, d23, d34] = distancesMm;
  return [[0, 0], [0, d34], [0, d34 + d23], [0, d34 + d23 + d12]];
}

function summarizeGeometry(frames, distancesMm) {
  const referenceNodes = straightReferenceNodes(distancesMm);
  if (!referenceNodes) {
    return {
      available: false,
      reason: 'device_geometry_distances_unavailable',
      distances_mm: distancesMm ?? null,
      reference_nodes_mm: null,
      curve_samples: 0,
      point_samples: 0,
      mae_mm: null,
      rmse_mm: null,
      max_error_mm: null,
      by_node: null
    };
  }
  const errorsByNode = Array.from({ length: 4 }, () => []);
  for (const frame of frames) {
    const nodes = frame.curve?.nodes_mm;
    if (frame.curve_valid !== true || !Array.isArray(nodes) || nodes.length !== 4 ||
        nodes.some(point => !Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isFinite(value)))) continue;
    for (let index = 0; index < 4; index++) {
      const dx = nodes[index][0] - referenceNodes[index][0];
      const dy = nodes[index][1] - referenceNodes[index][1];
      errorsByNode[index].push(Math.hypot(dx, dy));
    }
  }
  const allErrors = errorsByNode.flat();
  const byNode = errorsByNode.map((errors, index) => ({
    node: ['P4', 'P3', 'P2', 'P1'][index],
    samples: errors.length,
    mae_mm: errors.length ? errors.reduce((sum, error) => sum + error, 0) / errors.length : null,
    rmse_mm: errors.length ? Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length) : null,
    max_error_mm: errors.length ? errors.reduce((maximum, error) => Math.max(maximum, error), 0) : null
  }));
  return {
    available: allErrors.length > 0,
    ...(allErrors.length ? {} : { reason: 'no_valid_curve_samples' }),
    reference: 'straight zero-pitch line; P4=(0,0), +Y upward',
    node_order: ['P4', 'P3', 'P2', 'P1'],
    distances_mm: distancesMm,
    reference_nodes_mm: referenceNodes,
    curve_samples: allErrors.length ? errorsByNode[0].length : 0,
    point_samples: allErrors.length,
    mae_mm: allErrors.length ? allErrors.reduce((sum, error) => sum + error, 0) / allErrors.length : null,
    rmse_mm: allErrors.length ? Math.sqrt(allErrors.reduce((sum, error) => sum + error * error, 0) / allErrors.length) : null,
    max_error_mm: allErrors.length ? allErrors.reduce((maximum, error) => Math.max(maximum, error), 0) : null,
    by_node: byNode
  };
}

function summarizeExperiment({ live, data, finalSummary, expectedDurationMs, geometryDistancesMm }) {
  const orderedLive = [...live].sort((a, b) => a.t_mono_us - b.t_mono_us);
  const orderedData = [...data].sort((a, b) => a.sample_seq - b.sample_seq);
  const liveSpanUs = orderedLive.length > 1
    ? orderedLive.at(-1).t_mono_us - orderedLive[0].t_mono_us
    : 0;
  const dataSpanUs = orderedData.length > 1
    ? orderedData.at(-1).t_mono_us - orderedData[0].t_mono_us
    : 0;
  const liveReportRateHz = liveSpanUs > 0 ? (orderedLive.length - 1) * 1e6 / liveSpanUs : null;
  const liveEstimatedSensorRateHz = liveSpanUs > 0
    ? (orderedLive.at(-1).sample_seq - orderedLive[0].sample_seq) * 1e6 / liveSpanUs
    : null;
  const dataEstimatedSensorRateHz = dataSpanUs > 0
    ? (orderedData.at(-1).sample_seq - orderedData[0].sample_seq) * 1e6 / dataSpanUs
    : null;

  const uniqueData = new Map();
  for (const frame of orderedData) uniqueData.set(frame.message_id || `${frame.boot_id}:${frame.sample_seq}`, frame);
  const frames = [...uniqueData.values()].sort((a, b) => a.sample_seq - b.sample_seq);
  const validFrames = frames.filter(frame => frame.measurement_valid === true);
  const totalSampleSlots = frames.reduce((total, frame) => total + (frame.sample_count || 0) * 4, 0);
  const validSensorSamples = frames.reduce((total, frame) =>
    total + (Array.isArray(frame.sensor_valid_count) ? frame.sensor_valid_count.reduce((sum, count) => sum + count, 0) : 0), 0);
  const gaps = frames.filter(frame => frame.sample_gap_before === true).length;
  let missingSampleSequences = 0;
  for (let index = 1; index < frames.length; index++) {
    const previous = frames[index - 1];
    missingSampleSequences += Math.max(0, (frames[index].sample_seq_first ?? frames[index].sample_seq) - previous.sample_seq - 1);
  }
  const zeroDegreeErrors = Array.from({ length: 4 }, (_, sensorIndex) => {
    const values = frames
      .filter(frame => frame.sensor_quality?.[sensorIndex] === 'OK' && Number.isFinite(frame.pitch_deg?.[sensorIndex]))
      .map(frame => wrapDegrees(frame.pitch_deg[sensorIndex]));
    if (!values.length) return { samples: 0, mae_deg: null, rmse_deg: null };
    return {
      samples: values.length,
      mae_deg: values.reduce((sum, value) => sum + Math.abs(value), 0) / values.length,
      rmse_deg: Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length)
    };
  });
  const geometryError = summarizeGeometry(frames, geometryDistancesMm);

  const elapsedMs = finalSummary?.elapsed_ms ?? null;
  const validMeasurementMs = finalSummary?.valid_measurement_ms ?? null;
  const invalidMs = finalSummary?.invalid_ms ?? null;
  return {
    unique_live_messages: orderedLive.length,
    live_report_rate_hz: liveReportRateHz,
    estimated_sensor_sample_rate_hz: dataEstimatedSensorRateHz ?? liveEstimatedSensorRateHz,
    sample_rate_source: dataEstimatedSensorRateHz !== null ? 'session_data' : 'live_sequence_estimate',
    unique_data_clusters: frames.length,
    valid_clusters: validFrames.length,
    valid_cluster_percent: frames.length ? 100 * validFrames.length / frames.length : null,
    valid_sensor_samples: validSensorSamples,
    total_sensor_sample_slots: totalSampleSlots,
    valid_sensor_sample_percent: totalSampleSlots ? 100 * validSensorSamples / totalSampleSlots : null,
    gap_clusters: gaps,
    missing_sample_sequences: missingSampleSequences,
    elapsed_ms: elapsedMs,
    requested_duration_ms: expectedDurationMs ?? null,
    duration_difference_ms: Number.isFinite(elapsedMs) && Number.isFinite(expectedDurationMs)
      ? elapsedMs - expectedDurationMs : null,
    valid_measurement_ms: validMeasurementMs,
    invalid_ms: invalidMs,
    valid_duration_percent: Number.isFinite(elapsedMs) && elapsedMs > 0 && Number.isFinite(validMeasurementMs)
      ? 100 * validMeasurementMs / elapsedMs : null,
    zero_degree_reference: 'flat-table assumption; compare valid P1-P4 readings to 0 degrees',
    zero_degree_error_by_sensor: zeroDegreeErrors,
    geometry_error_vs_straight_zero_pitch: geometryError,
    final_summary_received: finalSummary?.is_final === true
  };
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_COLUMNS = [
  'topic_type', 'received_at', 'device_id', 'boot_id', 'session_id', 'message_id',
  't_mono_us', 'sample_seq_first', 'sample_seq', 'telemetry_seq', 'sample_count',
  'sample_gap_before', 'measurement_valid', 'pitch_p1_deg', 'pitch_p2_deg',
  'pitch_p3_deg', 'pitch_p4_deg', 'quality_p1', 'quality_p2', 'quality_p3',
  'quality_p4', 'sensor_valid_count', 'curve_valid', 'curve_nodes_mm',
  'elapsed_ms', 'valid_measurement_ms', 'invalid_ms', 'is_final'
];

function csvRow(type, receivedAt, message) {
  return [
    type, receivedAt, message.device_id, message.boot_id, message.session_id, message.message_id,
    message.t_mono_us, message.sample_seq_first, message.sample_seq, message.telemetry_seq,
    message.sample_count, message.sample_gap_before, message.measurement_valid,
    ...(message.pitch_deg || [null, null, null, null]),
    ...(message.sensor_quality || [null, null, null, null]),
    message.sensor_valid_count, message.curve_valid, message.curve?.nodes_mm,
    message.elapsed_ms, message.valid_measurement_ms, message.invalid_ms, message.is_final
  ].map(csvCell).join(',');
}

function collectData(message, { active, fromUs, toUs }, data, rows, receivedAt = new Date().toISOString()) {
  const timedWindow = Number.isSafeInteger(fromUs) && Number.isSafeInteger(toUs);
  if (!active && !timedWindow) return;
  for (const frame of message.frames ?? [message]) {
    if (!Number.isSafeInteger(frame.sample_seq) || !Number.isSafeInteger(frame.t_mono_us)) continue;
    const firstUs = frame.cluster_start_mono_us ?? frame.t_mono_us;
    if (timedWindow && (firstUs < fromUs || frame.t_mono_us >= toUs)) continue;
    const id = frame.message_id || `${frame.boot_id}:${frame.sample_seq}`;
    if (data.has(id)) continue;
    data.set(id, frame);
    rows.push(csvRow('data', receivedAt, frame));
  }
}

function helpText() {
  return [
    'Usage: npm run experiment -- [--device esp32_01] [--seconds 60] [--output path.csv]',
    'Starts a measurement_only session, records MQTT live/data/summary messages, then stops it.',
    'Requires a running backend and broker, an online ESP32, API_TOKEN and MQTT credentials.',
    'With ACCOUNT_ENABLED=true, also set EXPERIMENT_EMAIL and EXPERIMENT_PASSWORD for the device owner.',
    'MAE/RMSE use a 0-degree flat-table reference; this is a baseline check, not a multi-angle accuracy test.'
  ].join('\n');
}

function loggerConfig(env = process.env) {
  const accountEnabled = env.ACCOUNT_ENABLED === 'true';
  if (env.ACCOUNT_ENABLED !== undefined && !['true', 'false'].includes(env.ACCOUNT_ENABLED))
    throw new Error('ACCOUNT_ENABLED must be true or false');
  const token = env.API_TOKEN || '';
  const mqttUsername = env.MQTT_USERNAME || '';
  const mqttPassword = env.MQTT_PASSWORD || '';
  if (token.length < 24) throw new Error('API_TOKEN is missing or shorter than 24 characters in backend/.env');
  if (!mqttUsername || !mqttPassword) throw new Error('MQTT_USERNAME and MQTT_PASSWORD are required in backend/.env');
  if (accountEnabled && (!env.EXPERIMENT_EMAIL || !env.EXPERIMENT_PASSWORD))
    throw new Error('ACCOUNT_ENABLED=true requires EXPERIMENT_EMAIL and EXPERIMENT_PASSWORD for the device owner');
  return { token, mqttUsername, mqttPassword, accountEnabled,
    email: env.EXPERIMENT_EMAIL, password: env.EXPERIMENT_PASSWORD };
}

function makeApi({ baseUrl, token, fetchImpl = fetch }) {
  let sessionCookie = null;
  async function request(url, options = {}) {
    const { captureSessionCookie, ...requestOptions } = options;
    const headers = { Authorization: `Bearer ${token}`,
      ...(requestOptions.body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionCookie ? { Cookie: sessionCookie } : {}), ...requestOptions.headers };
    const response = await fetchImpl(new URL(url, baseUrl), {
      ...requestOptions,
      signal: requestOptions.signal ?? AbortSignal.timeout(5000),
      headers
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error?.message || `API request failed (${response.status})`), { status: response.status });
    if (captureSessionCookie) {
      const cookies = response.headers.getSetCookie?.() || [response.headers.get('set-cookie')].filter(Boolean);
      const value = cookies.map(cookie => /^spt_session=([^;]+)/.exec(cookie)?.[1]).find(Boolean);
      if (!value) throw new Error('Account login response did not include the owner session cookie');
      sessionCookie = `spt_session=${value}`;
    }
    return result;
  }
  return {
    login: (email, password) => request('/api/v1/account/login', {
      method: 'POST', body: JSON.stringify({ email, password }), captureSessionCookie: true
    }),
    command: (device, body) => request(`/api/v1/devices/${encodeURIComponent(device)}/commands`, {
      method: 'POST', body: JSON.stringify(body)
    }),
    commandStatus: id => request(`/api/v1/commands/${encodeURIComponent(id)}`),
    session: id => request(`/api/v1/sessions/${encodeURIComponent(id)}`)
  };
}

function retryableStatusError(error) {
  return !error.status || [404, 429].includes(error.status) || error.status >= 500;
}

async function waitForCommand(api, commandId, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let latestStatus = 'unknown';
  while (Date.now() < deadline) {
    const command = await api.commandStatus(commandId).catch(error => {
      if (!retryableStatusError(error)) throw error;
      return null;
    });
    if (command) {
      latestStatus = command.status;
      if (latestStatus === 'applied') return command;
      if (['rejected', 'cancelled'].includes(latestStatus)) {
        throw new Error(`Command ${commandId} ended with status ${latestStatus}${command.result?.reason ? `: ${command.result.reason}` : ''}`);
      }
    }
    const remaining = deadline - Date.now();
    if (remaining > 0) await sleep(Math.min(250, remaining));
  }
  throw new Error(`Timed out waiting for command ${commandId}; latest status is ${latestStatus}`);
}

async function reconcileStart(api, commandId, sessionId) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const command = await api.commandStatus(commandId).catch(() => null);
    sessionId ??= command?.payload?.session_id;
    if (['rejected', 'cancelled'].includes(command?.status)) return { sessionId, running: false };
    const session = sessionId ? await api.session(sessionId).catch(() => null) : null;
    const status = session?.meta?.status;
    if (status === 'running') return { sessionId, running: true };
    if (['stopped', 'interrupted', 'rejected'].includes(status)) return { sessionId, running: false };
    if (!status && command?.status === 'applied' && sessionId) return { sessionId, running: true };
    if (attempt === 0) await sleep(250);
  }
  return { sessionId, running: null };
}

async function waitForFinalSession(api, sessionId, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let session;
  while (Date.now() < deadline) {
    session = await api.session(sessionId);
    if (session.final?.is_final === true && session.meta?.storage_status === 'saved') return session;
    await sleep(300);
  }
  throw new Error(`Session ${sessionId} stopped but its final summary was not confirmed saved`);
}

function connectMqtt(config, topics) {
  const client = mqtt.connect(config.url, {
    username: config.username,
    password: config.password,
    clientId: `experiment_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
    reconnectPeriod: 1000
  });
  const connected = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out connecting experiment logger to MQTT')), 10000);
    client.once('connect', () => {
      clearTimeout(timer);
      client.subscribe(topics, error => error ? reject(error) : resolve());
    });
    client.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return { client, connected };
}

async function run(options) {
  const credentials = loggerConfig();
  const token = credentials.token;
  const mqttUrl = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';

  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 1880);
  const api = makeApi({ baseUrl: process.env.SPT_API_URL || `http://${host}:${port}`, token });
  if (credentials.accountEnabled) await api.login(credentials.email, credentials.password);
  const baseTopic = `posture/${options.device}`;
  const { client, connected } = connectMqtt({ url: mqttUrl, username: credentials.mqttUsername, password: credentials.mqttPassword },
    [`${baseTopic}/live`, `${baseTopic}/data`, `${baseTopic}/summary`]);
  const live = [];
  const data = new Map();
  const rows = [];
  const initialData = [];
  let sessionId = null;
  let captureActive = false;
  let captureFinished = false;
  let dataFromUs = null;
  let dataToUs = null;
  let captureStartedAtMs = null;
  let captureEndedAtMs = null;
  let finalSummary = null;
  let latestSummary = null;
  let fatalError = null;
  client.on('message', (topic, payload) => {
    try {
      const message = JSON.parse(payload.toString('utf8'));
      const type = topic.slice(baseTopic.length + 1);
      if (captureFinished || !sessionId || message.session_id !== sessionId) return;
      if (type === 'summary') {
        if (captureActive || message.is_final === true) {
          rows.push(csvRow(type, new Date().toISOString(), message));
          latestSummary = message;
          if (message.is_final === true) finalSummary = message;
        }
        return;
      }
      if (type === 'data') {
        if (captureStartedAtMs === null) {
          initialData.push({ message, receivedAt: new Date().toISOString() });
          return;
        }
        collectData(message, { active: captureActive, fromUs: dataFromUs, toUs: dataToUs }, data, rows);
        return;
      }
      if (!captureActive) return;
      rows.push(csvRow(type, new Date().toISOString(), message));
      if (type === 'live' && Number.isSafeInteger(message.sample_seq) && Number.isSafeInteger(message.t_mono_us)) live.push(message);
    } catch (error) {
      fatalError = new Error(`Could not parse MQTT message on ${topic}: ${error.message}`);
    }
  });
  client.on('error', error => { fatalError = error; });

  let startId = null;
  let startApplied = false;
  let startRejected = false;
  let stopAttempted = false;
  const stopCommandId = `exp_stop_${randomUUID().replace(/-/g, '')}`;
  const sendStop = () => api.command(options.device, { command: 'STOP', command_id: stopCommandId, session_id: sessionId });
  try {
    await connected;
    startId = `exp_start_${randomUUID().replace(/-/g, '')}`;
    const startedCommand = await api.command(options.device, {
      command: 'START', command_id: startId, mode: 'measurement_only'
    }).catch(error => {
      startRejected = !retryableStatusError(error);
      throw error;
    });
    sessionId = startedCommand.payload?.session_id;
    if (!sessionId) throw new Error('Backend response did not include the new session ID');
    const applied = await waitForCommand(api, startId);
    startApplied = true;
    dataFromUs = applied.result?.started_at_mono_us ?? applied.result?.t_mono_us;
    if (Number.isSafeInteger(dataFromUs)) dataToUs = dataFromUs + options.seconds * 1e6;
    captureActive = true;
    captureStartedAtMs = Date.now();
    for (const { message, receivedAt } of initialData.splice(0)) {
      collectData(message, { active: false, fromUs: dataFromUs, toUs: dataToUs }, data, rows, receivedAt);
    }
    console.log(`Session ${sessionId} started; collecting for ${options.seconds} seconds.`);

    const endAt = Date.now() + options.seconds * 1000;
    while (Date.now() < endAt) {
      if (fatalError) throw fatalError;
      await sleep(Math.min(250, endAt - Date.now()));
    }
    captureActive = false;
    captureEndedAtMs = Date.now();

    let outputPath = path.resolve(options.output || path.join(
      __dirname, '..', '.runtime', 'experiments',
      `experiment-${options.device}-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`
    ));
    if (!/\.csv$/i.test(outputPath)) outputPath += '.csv';

    let stopCommandStatus = 'not_sent';
    let stopFailure = null;
    let session = null;
    try {
      stopCommandStatus = 'submitting';
      stopAttempted = true;
      await sendStop();
      stopCommandStatus = 'pending';
      const stopCommand = await waitForCommand(api, stopCommandId);
      stopCommandStatus = stopCommand.status;
      session = await waitForFinalSession(api, sessionId);
      finalSummary = session.final;
    } catch (error) {
      stopFailure = error;
      try {
        stopCommandStatus = (await api.commandStatus(stopCommandId)).status;
      } catch {
        if (stopCommandStatus === 'submitting') stopCommandStatus = 'not_confirmed';
      }
      try {
        session = await api.session(sessionId);
        finalSummary = session.final ?? finalSummary;
        latestSummary = session.summary ?? latestSummary;
      } catch {
        session = null;
      }
    }

    captureFinished = true;
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, `${CSV_COLUMNS.join(',')}\n${rows.join('\n')}${rows.length ? '\n' : ''}`, 'utf8');
    const geometryDistancesMm = session?.config_snapshot?.distances_mm ?? null;
    const summary = summarizeExperiment({
      live, data: [...data.values()], finalSummary: finalSummary ?? latestSummary,
      expectedDurationMs: options.seconds * 1000, geometryDistancesMm
    });
    const summaryPath = `${outputPath.slice(0, -4)}.summary.json`;
    await fs.writeFile(summaryPath, `${JSON.stringify({
      device_id: options.device,
      session_id: sessionId,
      capture_seconds_requested: options.seconds,
      experiment_status: stopFailure ? 'incomplete' : 'complete',
      stop_command_id: stopCommandId,
      stop_command_status: stopCommandStatus,
      error: stopFailure?.message ?? null,
      capture_wall_duration_ms: captureStartedAtMs !== null && captureEndedAtMs !== null
        ? captureEndedAtMs - captureStartedAtMs : null,
      storage_driver: session?.meta?.storage_driver ?? null,
      storage_status: session?.meta?.storage_status ?? null,
      ...summary
    }, null, 2)}\n`, 'utf8');

    console.log(`CSV: ${outputPath}`);
    console.log(`Summary: ${summaryPath}`);
    console.log(JSON.stringify(summary, null, 2));
    if (stopFailure) {
      throw new Error(`${stopFailure.message}. Partial results were saved to ${summaryPath}`);
    }
  } finally {
    try {
      if (startId && !startRejected && !stopAttempted) {
        const result = startApplied ? { sessionId, running: true } : await reconcileStart(api, startId, sessionId);
        sessionId = result.sessionId;
        const ids = `device=${options.device} START=${startId} session=${sessionId ?? 'unknown'}`;
        if (result.running) {
          try {
            await sendStop();
            await waitForCommand(api, stopCommandId);
          } catch (error) {
            console.error(`Could not confirm cleanup STOP (${ids} STOP=${stopCommandId}): ${error.message}`);
          }
        } else if (result.running === null) {
          console.error(`Could not confirm START outcome (${ids})`);
        }
      }
    } finally {
      client.end(true);
    }
  }
}

if (require.main === module) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) console.log(helpText());
    else run(options).catch(error => {
      console.error(`Experiment failed: ${error.message}`);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error(error.message);
    console.error(helpText());
    process.exitCode = 1;
  }
}

module.exports = {
  parseArgs, summarizeExperiment, summarizeGeometry, straightReferenceNodes, csvRow, waitForCommand,
  loggerConfig, makeApi, collectData, reconcileStart
};
