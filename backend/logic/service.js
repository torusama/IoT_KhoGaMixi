'use strict';
const { EventEmitter } = require('node:events');
const { randomUUID, createHash } = require('node:crypto');
const { assert, AppError } = require('./errors');
const { id, angle, integer, configSnapshot, validateReminderConfig, DEFAULT_REMINDER_CONFIG, validateMessage } = require('../integrations/mqtt/protocol');
const { POSTURES, relativeAngles, referenceMatches, evaluateFrame, evaluateLegacyP1Frame, LEGACY_P1_METRIC } = require('./reference');
const { AnalyticsRecorder } = require('../analytics/recorder');
const { HistoryDataService } = require('../analytics/history-service');
const { LivePose } = require('./live-pose');
const clone = value => structuredClone(value);
const terminal = status => ['applied', 'rejected', 'cancelled'].includes(status);
const key = prefix => `${prefix}_${Date.now()}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const localDay = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);

function timeTelemetry(trace, field, action) {
  if (!trace) return action();
  const started = performance.now();
  return action().finally(() => { trace[field] = performance.now() - started; });
}

class PostureService extends EventEmitter {
  constructor({ store, transport, config, clock = Date.now, alerts, logTelemetry }) {
    super(); this.store = store; this.transport = transport; this.config = config; this.now = clock;
    this.alerts = alerts; this.logTelemetry = logTelemetry;
    this.livePose = new LivePose(clock);
    this.devices = new Map(); this.heartbeats = new Map(); this.queues = new Map(); this.queueDepth = new Map(); this.liveSequence = 0;
    this.sessionCache = new Map(); this.reconciledClosedSessions = new Set();
    this.analyticsRecorder = new AnalyticsRecorder(store,updates=>this.persist(updates));
    this.analytics = new HistoryDataService(this);
    this.epoch = randomUUID(); this.stats = { received: 0, invalid: 0, telemetry_backpressure: 0 }; this.lastStorageError = null;
  }
  async init() {
    const records = await this.store.get('devices') || {};
    for (const [deviceId, record] of Object.entries(records)) this.devices.set(deviceId, { ...record, fresh: false, telemetry: null, connection: 'offline' });
    return this;
  }
  serial(deviceId, action) {
    const depth = this.queueDepth.get(deviceId) || 0;
    if (depth >= 128) return Promise.reject(new AppError('DEVICE_BUSY', 'Device processing queue is full; retry same immutable message', 503));
    this.queueDepth.set(deviceId, depth + 1);
    const previous = this.queues.get(deviceId) || Promise.resolve();
    const work = previous.then(action);
    const settled = work.catch(() => {});
    this.queues.set(deviceId, settled);
    settled.then(() => {
      const remaining = (this.queueDepth.get(deviceId) || 1) - 1;
      if (remaining) this.queueDepth.set(deviceId, remaining); else this.queueDepth.delete(deviceId);
      if (this.queues.get(deviceId) === settled) this.queues.delete(deviceId);
    });
    return work;
  }
  emitLive(type, deviceId, data) { this.emit('realtime', { id: `${this.epoch}_${++this.liveSequence}`, type, device_id: deviceId, received_at_ms: this.now(), data: clone(data) }); }
  connection(deviceId) {
    const heartbeat = this.heartbeats.get(deviceId);
    if (!this.transport.connected || !heartbeat?.online || heartbeat.connectionGeneration !== this.transport.connectionGeneration) return 'offline';
    const age = this.now() - heartbeat.receivedAt;
    return age > this.config.offlineMs ? 'offline' : age > this.config.staleMs ? 'stale' : 'online';
  }
  observeHeartbeat(message, receivedAt, connectionGeneration) {
    const deviceId = message.device_id;
    const heartbeat = this.heartbeats.get(deviceId);
    const record = this.devices.get(deviceId);
    const previous = heartbeat?.state ?? record?.state;
    const before = this.connection(deviceId);
    if (message.online === false) {
      if (heartbeat?.state.boot_id !== message.boot_id) return;
      heartbeat.online = false;
    } else {
      if (previous?.boot_id === message.boot_id &&
        (message.state_seq < previous.state_seq || (heartbeat && message.state_seq === previous.state_seq))) return;
      this.heartbeats.set(deviceId, { state: message, receivedAt, online: true, connectionGeneration });
    }
    const connection = this.connection(deviceId);
    if (record) record.connection = connection;
    if (connection !== before) this.emitLive('connection', deviceId, { connection });
  }
  hasDevice(deviceId) { return this.devices.has(deviceId) || this.heartbeats.has(deviceId); }
  device(deviceId) {
    id(deviceId, 'device_id');
    const record = this.devices.get(deviceId);
    const heartbeat = this.heartbeats.get(deviceId);
    assert(record || heartbeat, 'DEVICE_NOT_FOUND', 'Device has not announced protocol v2 state', 404);
    const live = heartbeat?.state;
    const current = !live || record?.state?.boot_id === live.boot_id ? record : null;
    let state = current?.state ?? null;
    if (state?.state === 'IDLE' && live?.state === 'IDLE' && live.state_seq > state.state_seq) {
      state = { ...state, state_seq: live.state_seq, t_mono_us: live.t_mono_us, idle_sample: live.idle_sample };
    }
    const lastSeen = heartbeat?.receivedAt ?? record?.last_state_at_ms ?? null;
    const age = lastSeen === null ? null : Math.max(0, this.now() - lastSeen);
    const telemetry = current?.telemetry ?? null;
    return { device_id: deviceId, connection: this.connection(deviceId), last_state_at_ms: lastSeen,
      state_age_ms: age, state, pending_command_id: current?.control?.pending_command_id || null,
      telemetry, telemetry_stale: !telemetry || this.now() - telemetry.received_at_ms > this.config.staleMs };
  }
  synchronizedDevice(deviceId) {
    const device = this.device(deviceId);
    assert(device.state, 'DEVICE_SYNCING', 'Thiết bị đang đồng bộ trạng thái. Vui lòng thử lại sau.', 409);
    return device;
  }
  listDevices() { return [...new Set([...this.devices.keys(), ...this.heartbeats.keys()])].map(deviceId => this.device(deviceId)); }
  async persist(updates) {
    try {
      await this.store.update(updates); this.lastStorageError = null;
      for (const path of Object.keys(updates)) {
        const match = /^sessions\/([^/]+)(?:\/(meta|config_snapshot|latest_summary|final|personal_reference)(?:\/|$)|$)/.exec(path);
        if (match) this.sessionCache.delete(match[1]);
      }
    }
    catch (error) { this.lastStorageError = 'STORAGE_UNAVAILABLE'; throw new AppError('STORAGE_UNAVAILABLE', 'Durable storage failed; no storage receipt issued', 503); }
  }
  async getSession(sessionId) {
    id(sessionId, 'session_id'); const session = await this.store.get(`sessions/${sessionId}`);
    assert(session, 'SESSION_NOT_FOUND', 'Unknown session', 404); return session;
  }
  async sessionInfo(sessionId) {
    id(sessionId, 'session_id');
    let read = this.sessionCache.get(sessionId);
    if (!read) {
      read = (async () => {
        const meta = await this.store.get(`sessions/${sessionId}/meta`);
        assert(meta, 'SESSION_NOT_FOUND', 'Unknown session', 404);
        const fields = ['config_snapshot', 'latest_summary', 'final', 'personal_reference'];
        const [config_snapshot, latest_summary, final, personal_reference] = await Promise.all(fields.map(field => this.store.get(`sessions/${sessionId}/${field}`)));
        return { meta, config_snapshot, latest_summary, final, personal_reference };
      })();
      if (this.sessionCache.size >= 256) this.sessionCache.delete(this.sessionCache.keys().next().value);
      // Cache the pending read so a write can evict it before it completes.
      this.sessionCache.set(sessionId, read);
    }
    try { return clone(await read); }
    catch (error) {
      if (this.sessionCache.get(sessionId) === read) this.sessionCache.delete(sessionId);
      throw error;
    }
  }
  async ownedSession(message) {
    const session = await this.sessionInfo(message.session_id);
    assert(session.meta.device_id === message.device_id && session.meta.boot_id === message.boot_id, 'SESSION_MISMATCH', 'Session belongs to another device or boot');
    return session;
  }
  async referenceUpdates(deviceId, snapshot, time, simulated) {
    if (snapshot.reference_rev === null) return {};
    const path = `references/${deviceId}/${snapshot.reference_rev}`;
    if (await this.store.get(path)) return {};
    const reference = snapshot.reference;
    return { [path]: {
      ...clone(reference), relative_deg: reference.relative_deg ?? relativeAngles(reference.pitch_deg),
      calibration_rev: reference.calibration_rev ?? snapshot.calibration_rev, geometry_rev: reference.geometry_rev ?? snapshot.geometry_rev,
      algorithm_version: snapshot.algorithm_version, sensor_map: snapshot.sensor_map, distances_mm: snapshot.distances_mm,
      device_id: deviceId, config_rev: snapshot.config_rev, received_at_ms: time, simulated: simulated === true
    } };
  }
  async ingest(topic, raw, { retained = false, connectionGeneration = this.transport.connectionGeneration } = {}) {
    const live = /^posture\/([A-Za-z0-9_-]+)\/live$/.exec(topic);
    if (live) return this.livePose.accept(topic, raw, retained, this.devices.get(live[1]));
    this.stats.received++;
    let parsed;
    try { parsed = validateMessage(topic, raw); }
    catch (error) { this.stats.invalid++; throw error; }
    const { type, message } = parsed;
    const receivedAt = this.now();
    if (type === 'state') {
      // A live MQTT packet proves reachability before any ordered storage work completes.
      if (!retained && connectionGeneration === this.transport.connectionGeneration) this.observeHeartbeat(message, receivedAt, connectionGeneration);
      if (message.online === false) return { type, device_id: message.device_id };
    }
    const deviceId = message.device_id;
    const depth = this.queueDepth.get(deviceId) || 0;
    const backpressure = type === 'data' && depth >= 4;
    const trace = this.logTelemetry && type === 'data' && (message.message_id !== undefined || backpressure) ? {
      received_at_ms: receivedAt, storage: this.store.kind, device_id: deviceId, boot_id: message.boot_id,
      session_id: message.session_id, message_id: message.message_id ?? null,
      queue_depth: depth, frame_count: message.frames?.length ?? 1, clusters_written: 0
    } : null;
    if (backpressure) {
      this.stats.telemetry_backpressure++;
      if (trace) this.reportTelemetry({ ...trace, outcome: 'TELEMETRY_BACKPRESSURE' });
      return { type, device_id: deviceId, ignored: 'TELEMETRY_BACKPRESSURE' };
    }
    const queuedAt = trace ? performance.now() : 0;
    return this.serial(deviceId, async () => {
      if (retained && type !== 'state') throw new AppError('RETAINED_FORBIDDEN', 'Only state may be retained');
      if (type === 'state') await this.onState(message, retained, receivedAt);
      else if (type === 'ack') await this.onAck(message);
      else if (type === 'data') {
        if (trace) trace.queue_wait_ms = performance.now() - queuedAt;
        try {
          await timeTelemetry(trace, 'queue_work_ms', () => this.onData(message, trace));
        } catch (error) {
          if (trace) trace.outcome = error.code || 'INTERNAL_ERROR';
          throw error;
        } finally {
          if (trace) this.reportTelemetry({ outcome: 'IGNORED', ...trace });
        }
      } else if (type === 'summary') await this.onSummary(message);
      else await this.onEvent(message);
      return { type, device_id: deviceId };
    });
  }
  reportTelemetry(trace) {
    try { this.logTelemetry(trace); }
    catch { /* A diagnostic sink must not interrupt ingestion. */ }
  }
  async onState(message, retained, time) {
    const deviceId = message.device_id;
    const record = this.devices.get(deviceId) || { state: null, fresh: false, control: {}, telemetry: null };
    const previous = record.state;
    if (retained && (record.fresh || this.heartbeats.has(deviceId))) return;
    if (previous?.boot_id === message.boot_id && (message.state_seq < previous.state_seq || (record.fresh && message.state_seq === previous.state_seq))) return;
    if (message.state === 'RUNNING' && !retained) {
      const meta = await this.store.get(`sessions/${message.session_id}/meta`);
      if (meta) {
        const session = await this.ownedSession(message);
        for (const rev of ['config_rev', 'geometry_rev', 'calibration_rev', 'reference_rev', 'algorithm_version']) {
          assert(message.config[rev] === session.config_snapshot[rev], 'CONFIG_MISMATCH', 'RUNNING state changed a frozen session revision');
        }
      }
    }
    if (!retained && previous && previous.boot_id !== message.boot_id) {
      const sessionId = previous.session_id;
      if (sessionId) {
        const session = await this.store.get(`sessions/${sessionId}`);
        if (session && !['stopped', 'rejected'].includes(session.meta.status)) {
          session.meta.status = 'interrupted'; session.meta.interruption_reason = 'DEVICE_REBOOT';
          await this.persist({ [`sessions/${sessionId}/meta`]: session.meta });
          this.emitLive('session', deviceId, session.meta);
        }
      }
      record.telemetry = null;
      if (record.control?.pending_command_id) {
        const command = await this.store.get(`commands/${record.control.pending_command_id}`);
        if (command && !terminal(command.status)) {
          const updates = {};
          if (command.payload.command === 'START') {
            updates[`sessions/${command.payload.session_id}/meta/status`] = 'interrupted';
            updates[`sessions/${command.payload.session_id}/meta/interruption_reason`] = 'DEVICE_REBOOT';
          }
          await this.finishCommand(record, command, 'cancelled', { reason: 'DEVICE_REBOOT' }, updates);
        }
      }
    }
    const next = { ...record, state: clone(message), last_state_at_ms: time, fresh: !retained };
    const updates = { [`devices/${deviceId}/state`]: message, [`devices/${deviceId}/last_state_at_ms`]: time };
    if (!previous || previous.config.reference_rev !== message.config.reference_rev) {
      Object.assign(updates, await this.referenceUpdates(deviceId, message.config, time, message.simulated));
    }
    // Do not rewrite the entire local history for unchanged running heartbeats.
    const stableState = value => {
      if (!value) return null;
      const { state_seq, t_mono_us, ts_unix_ms, sensor_queue_drops,
        cluster_overflows, cluster_gaps, partial_cluster_drops, idle_sample, ...stable } = value;
      return stable;
    };
    const unchangedLocalHeartbeat = this.store.kind === 'file' && previous?.state === 'RUNNING' &&
      message.state === 'RUNNING' && canonical(stableState(previous)) === canonical(stableState(message));
    if (!unchangedLocalHeartbeat) await this.persist(updates);
    next.connection = this.connection(deviceId);
    this.devices.set(deviceId, next);
    // The device's closed-session marker can recover a STOP ACK lost during retries.
    // A final summary alone is deliberately not evidence that STOP was applied.
    if (!retained && message.state === 'IDLE' && message.last_closed_session_id)
      await this.reconcileClosedSession(deviceId, message.boot_id, message.last_closed_session_id, time);
    if (!retained) {
      const pendingId = next.control?.pending_command_id;
      const command = pendingId ? await this.store.get(`commands/${pendingId}`) : null;
      if (command && command.payload.target_boot_id === message.boot_id && !terminal(command.status)) {
        const kind = command.payload.command;
        const startApplied = kind === 'START' && message.state === 'RUNNING' && message.session_id === command.payload.session_id;
        const stopApplied = kind === 'STOP' && message.state === 'IDLE' && (message.last_command_id === command.command_id || message.last_closed_session_id === command.payload.session_id);
        const referenceApplied = kind === 'SET_REFERENCE' && message.last_command_id === command.command_id && message.config.reference_rev === command.payload.reference_rev;
        if (startApplied || stopApplied || referenceApplied) await this.applyCommand(next, command, { ...message, command_id: command.command_id, session_id: command.payload.session_id ?? null, status: 'applied' });
      }
    }
    this.emitLive('state', deviceId, this.device(deviceId));
  }
  async reconcileClosedSession(deviceId, bootId, sessionId, time) {
    const key = JSON.stringify([bootId, sessionId]);
    if (this.reconciledClosedSessions.has(key)) return;
    const path = `sessions/${sessionId}/meta`;
    const meta = await this.store.get(path);
    if (meta?.device_id !== deviceId || meta.boot_id !== bootId) return;
    if (meta.status !== 'running') {
      this.rememberClosedSession(key);
      return;
    }
    const final = await this.store.get(`sessions/${sessionId}/final`);
    const end = final?.coverage_end_mono_us;
    const endedAt = Number.isFinite(end) && Number.isFinite(meta.started_at_mono_us)
      ? meta.started_at_ms + (end - meta.started_at_mono_us) / 1000 : time;
    await this.persist({ [path]: { ...meta, status: 'stopped', ended_at_ms: endedAt } });
    this.rememberClosedSession(key);
  }
  rememberClosedSession(key) {
    if (this.reconciledClosedSessions.size >= 256)
      this.reconciledClosedSessions.delete(this.reconciledClosedSessions.values().next().value);
    this.reconciledClosedSessions.add(key);
  }
  async command(deviceId, request, { personalReference } = {}) {
    id(deviceId, 'device_id');
    return this.serial(deviceId, async () => {
      assert(request && typeof request === 'object', 'INVALID_COMMAND', 'Expected command object');
      const commandId = request.command_id ? id(request.command_id, 'command_id') : key('cmd');
      const requestHash = hash({ ...request, command_id: commandId });
      const existing = await this.store.get(`commands/${commandId}`);
      if (existing) {
        assert(existing.device_id === deviceId && existing.request_hash === requestHash, 'COMMAND_CONFLICT', 'Command ID already used with different content', 409);
        const cached = this.devices.get(deviceId);
        if (cached) cached.control = await this.store.get(`devices/${deviceId}/control`) || {};
        return existing;
      }
      const record = this.devices.get(deviceId);
      assert(record?.fresh && this.connection(deviceId) === 'online' && this.heartbeats.get(deviceId).state.boot_id === record.state.boot_id,
        'DEVICE_OFFLINE', 'A fresh non-retained heartbeat for the reconciled boot is required', 409);
      record.control = await this.store.get(`devices/${deviceId}/control`) || {};
      assert(!record.control?.pending_command_id, 'COMMAND_PENDING', 'Resolve the pending command before sending another', 409);
      const state = record.state; const snapshot = clone(configSnapshot(state.config)); const time = this.now();
      const payload = { schema_version: 2, device_id: deviceId, command_id: commandId, command: request.command,
        target_boot_id: state.boot_id, expected_config_rev: snapshot.config_rev,
        not_after_mono_us: state.t_mono_us + Math.max(0, time - record.last_state_at_ms) * 1000 + this.config.commandTimeoutMs * 1000 };
      const updates = {};
      if (request.command === 'START') {
        assert(state.state === 'IDLE', 'SESSION_CONFLICT', 'Device is not IDLE', 409);
        const mode = request.mode ?? 'measurement_only';
        assert(['measurement_only', 'reference'].includes(mode), 'INVALID_COMMAND', 'Invalid mode');
        const personalMode = mode === 'reference' && personalReference && snapshot.personal_reference_supported === true;
        if (personalMode) {
          assert(personalReference.device_id === deviceId && personalReference.calibration_rev === snapshot.calibration_rev &&
            personalReference.geometry_rev === snapshot.geometry_rev, 'REFERENCE_STALE', 'Personal baseline differs from the device configuration', 409);
          const reference = Object.fromEntries(['reference_rev','calibration_rev','geometry_rev','posture','pitch_deg','relative_deg'].map(name=>[name,clone(personalReference[name])]));
          reference.source = 'personal_calibration';
          snapshot.reference_rev = reference.reference_rev;
          snapshot.reference = reference;
          configSnapshot(snapshot);
          payload.personal_reference = clone(reference);
        }
        assert(personalMode || snapshot.mounting_confirmed || (snapshot.diagnostic_only && mode === 'measurement_only'),
          'MOUNTING_NOT_CONFIRMED', 'Confirm mounting on the device before START', 409);
        assert(mode !== 'reference' || snapshot.reference_rev !== null, 'REFERENCE_REQUIRED', 'Set a guided reference first', 409);
        assert(mode !== 'reference' || referenceMatches(snapshot), 'REFERENCE_STALE', 'Capture a reference for the current calibration and geometry', 409);
        const sessionId = key('ses');
        Object.assign(payload, { session_id: sessionId, mode, preflight_timeout_ms: 5000 });
        const meta = { session_id: sessionId, device_id: deviceId, boot_id: state.boot_id, status: 'pending', mode: payload.mode,
          diagnostic_only: snapshot.diagnostic_only === true,
          command_id: commandId, created_at_ms: time, started_at_ms: null, ended_at_ms: null, simulated: state.simulated === true,
          storage_driver: this.store.kind, storage_status: 'awaiting_final', cloud_status: this.store.kind === 'firebase' ? 'awaiting_final' : 'not_configured' };
        if (mode === 'reference' && !meta.simulated && snapshot.email_events_supported === true) {
          const settings = this.alerts?.deviceSettings();
          if (settings) {
            meta.email_alert = settings;
            payload.email_alert = settings;
          }
        }
        updates[`sessions/${sessionId}/meta`] = meta;
        updates[`sessions/${sessionId}/config_snapshot`] = clone(snapshot);
        if (personalReference) updates[`sessions/${sessionId}/personal_reference`] = clone(personalReference);
        updates[`session_index/${sessionId}`] = true;
        updates[`device_sessions/${deviceId}/${sessionId}`] = true;
      } else if (request.command === 'STOP') {
        id(request.session_id, 'session_id');
        assert(state.state === 'RUNNING' && state.session_id === request.session_id, 'SESSION_MISMATCH', 'STOP must target the running session', 409);
        payload.session_id = request.session_id;
      } else if (request.command === 'SET_REFERENCE') {
        assert(state.state === 'IDLE', 'SESSION_LOCKED', 'Reference can only change in IDLE', 409);
        assert(snapshot.reference_supported !== false, 'FEATURE_UNAVAILABLE', 'Reference capture is unavailable on this device', 409);
        assert(snapshot.mounting_confirmed, 'MOUNTING_NOT_CONFIRMED', 'Confirm mounting before capturing a reference', 409);
        assert(request.guided_confirmation === true, 'GUIDANCE_REQUIRED', 'Confirm the guided reference procedure');
        const posture = request.posture ?? 'seated';
        assert(POSTURES.includes(posture), 'INVALID_COMMAND', 'Use seated or standing for reference posture');
        Object.assign(payload, { reference_rev: key('ref'), capture: 'current_stable', posture });
      } else if (request.command === 'SET_REMINDER') {
        assert(typeof request.enabled === 'boolean', 'INVALID_COMMAND', 'enabled must be boolean');
        assert(!request.enabled || snapshot.vibration_supported !== false, 'FEATURE_UNAVAILABLE', 'Vibration is unavailable on this device', 409);
        assert(!request.enabled || snapshot.reference_rev !== null, 'REFERENCE_REQUIRED', 'Reminder requires a reference', 409);
        const current = record.state.reminder_config || DEFAULT_REMINDER_CONFIG;
        const reminder = {
          enabled: request.enabled,
          trigger_deg: request.trigger_deg ?? current.trigger_deg ?? DEFAULT_REMINDER_CONFIG.trigger_deg,
          release_deg: request.release_deg ?? current.release_deg ?? DEFAULT_REMINDER_CONFIG.release_deg,
          hold_ms: request.hold_ms ?? current.hold_ms ?? DEFAULT_REMINDER_CONFIG.hold_ms,
          cooldown_ms: request.cooldown_ms ?? current.cooldown_ms ?? DEFAULT_REMINDER_CONFIG.cooldown_ms,
          pulse_ms: request.pulse_ms ?? current.pulse_ms ?? DEFAULT_REMINDER_CONFIG.pulse_ms
        };
        validateReminderConfig(reminder, 'INVALID_COMMAND');
        Object.assign(payload, reminder);
      } else if (request.command === 'TEST_VIBRATION') {
        assert(snapshot.vibration_supported !== false, 'FEATURE_UNAVAILABLE', 'Vibration is unavailable on this device', 409);
        integer(request.duration_ms, 'duration_ms', 20);
        assert(request.duration_ms <= 2000, 'INVALID_COMMAND', 'Test duration must be 20–2000 ms');
        payload.duration_ms = request.duration_ms;
      } else if (request.command === 'CONFIG') {
        integer(request.publish_interval_ms, 'publish_interval_ms', 50);
        assert(request.publish_interval_ms <= 5000, 'INVALID_COMMAND', 'Publish interval must be 50–5000 ms');
        payload.publish_interval_ms = request.publish_interval_ms;
      } else throw new AppError('UNKNOWN_COMMAND', 'Unsupported command');
      const command = { command_id: commandId, device_id: deviceId, request_hash: requestHash, payload,
        status: 'pending', created_at_ms: time, expires_at_ms: time + this.config.commandTimeoutMs, attempts: 0, last_attempt_at_ms: null };
      const control = { pending_command_id: commandId };
      Object.assign(updates, { [`commands/${commandId}`]: command, [`devices/${deviceId}/control`]: control });
      await this.persist(updates);
      record.control = control;
      await this.sendCommand(command);
      this.emitLive('command', deviceId, command);
      return command;
    });
  }
  async sendCommand(command) {
    command.attempts++; command.last_attempt_at_ms = this.now();
    await this.persist({ [`commands/${command.command_id}`]: command });
    if (this.connection(command.device_id) !== 'online' || this.heartbeats.get(command.device_id).state.boot_id !== command.payload.target_boot_id) return;
    // RTDB may reorder object keys on read. Firmware caches the wire JSON, so
    // the first send and every retry must use the same deterministic ordering.
    try { await this.transport.publish(`posture/${command.device_id}/cmd`, JSON.parse(canonical(command.payload))); }
    catch { /* Durable pending remains; maintenance retries the same ID, never a new session. */ }
  }
  async finishCommand(record, command, status, result, updates = {}) {
    const next = { ...command, status, result, resolved_at_ms: this.now() };
    const control = { pending_command_id: null };
    await this.persist({ ...updates, [`commands/${command.command_id}`]: next, [`devices/${command.device_id}/control`]: control });
    record.control = control; this.emitLive('command', command.device_id, next);
    return next;
  }
  async onAck(message) {
    const command = await this.store.get(`commands/${message.command_id}`);
    assert(command && command.device_id === message.device_id && command.payload.target_boot_id === message.boot_id, 'ACK_MISMATCH', 'Unknown command or wrong boot');
    const record = this.devices.get(message.device_id);
    assert(record && record.state.boot_id === message.boot_id, 'BOOT_MISMATCH', 'ACK does not match current boot');
    if (terminal(command.status)) return;
    assert(record.control?.pending_command_id === command.command_id, 'ACK_MISMATCH', 'ACK is not for the pending command');
    if (command.payload.session_id) assert(command.payload.session_id === message.session_id, 'ACK_MISMATCH', 'ACK session differs from command');
    if (message.status === 'accepted') {
      command.status = 'accepted'; command.ack = message;
      await this.persist({ [`commands/${command.command_id}`]: command });
      this.emitLive('command', message.device_id, command);
    } else if (message.status === 'rejected') {
      if (command.payload.command === 'START') await this.persist({ [`sessions/${command.payload.session_id}/meta/status`]: 'rejected', [`sessions/${command.payload.session_id}/meta/rejection_reason`]: message.reason });
      await this.finishCommand(record, command, 'rejected', message);
    } else await this.applyCommand(record, command, message);
  }
  async applyCommand(record, command, message) {
    const payload = command.payload; const updates = {}; const time = this.now();
    if (payload.command === 'START') {
      assert(message.state === 'RUNNING', 'ACK_MISMATCH', 'START applied must report RUNNING');
      const session = await this.ownedSession({ ...message, session_id: payload.session_id });
      const startMono = message.started_at_mono_us ?? message.t_mono_us;
      const started = message.started_at_unix_ms ?? (message.ts_unix_ms == null ? time : message.ts_unix_ms - (message.t_mono_us - startMono) / 1000);
      session.meta = { ...session.meta, status: session.meta.status === 'stopped' ? 'stopped' : 'running', started_at_ms: started, started_at_mono_us: startMono,
        report_day: localDay(started), time_quality: message.ts_unix_ms == null ? 'received_estimate' : 'device_utc' };
      updates[`sessions/${payload.session_id}/meta`] = session.meta;
      updates[`session_days/${session.meta.report_day}/${payload.session_id}`] = true;
    } else if (payload.command === 'STOP') {
      assert(message.state === 'IDLE', 'ACK_MISMATCH', 'STOP applied must report IDLE');
      const session = await this.ownedSession({ ...message, session_id: payload.session_id });
      session.meta.status = 'stopped';
      session.meta.ended_at_ms = session.final && Number.isFinite(session.meta.started_at_ms)
        ? session.meta.started_at_ms + session.final.elapsed_ms : message.ts_unix_ms ?? time;
      updates[`sessions/${payload.session_id}/meta`] = session.meta;
    } else if (payload.command === 'SET_REFERENCE') {
      assert(message.state === 'IDLE' && message.config && message.config.reference_rev === payload.reference_rev, 'ACK_MISMATCH', 'SET_REFERENCE requires confirmed IDLE config with requested reference revision');
      configSnapshot(message.config);
      assert((message.config.reference.posture == null || message.config.reference.posture === payload.posture) &&
        referenceMatches(message.config), 'ACK_MISMATCH', 'Reference does not match the requested posture or current calibration');
      Object.assign(updates, await this.referenceUpdates(message.device_id, message.config, time, message.simulated ?? record.state.simulated));
    } else if (payload.command === 'SET_REMINDER') {
      const expected = {
        enabled: payload.enabled, trigger_deg: payload.trigger_deg, release_deg: payload.release_deg,
        hold_ms: payload.hold_ms, cooldown_ms: payload.cooldown_ms, pulse_ms: payload.pulse_ms
      };
      validateReminderConfig(message.reminder_config);
      assert(canonical(message.reminder_config) === canonical(expected), 'ACK_MISMATCH', 'SET_REMINDER applied config differs from the requested config');
    }
    const nextState = { ...record.state, last_command_id: command.command_id };
    if (payload.command === 'START') Object.assign(nextState, { state: 'RUNNING', session_id: payload.session_id });
    if (payload.command === 'STOP') Object.assign(nextState, { state: 'IDLE', session_id: null, last_closed_session_id: payload.session_id });
    if (payload.command === 'SET_REFERENCE') Object.assign(nextState, { config: clone(message.config), reference_capture: null });
    if (payload.command === 'SET_REMINDER') Object.assign(nextState, {
      reminder_config: clone(message.reminder_config), reminder_enabled: message.reminder_config.enabled
    });
    updates[`devices/${message.device_id}/state`] = nextState;
    await this.finishCommand(record, command, 'applied', message, updates);
    record.state = nextState;
    if (payload.session_id) this.emitLive('session', command.device_id, (await this.sessionInfo(payload.session_id)).meta);
  }
  frameValues(message, session) {
    const snapshot = session.config_snapshot;
    for (const rev of ['config_rev', 'geometry_rev', 'calibration_rev', 'reference_rev', 'algorithm_version']) {
      assert(message[rev] === snapshot[rev], 'CONFIG_MISMATCH', `Frame ${rev} differs from frozen session snapshot`);
    }
    assert(!message.curve_valid || (!snapshot.diagnostic_only && snapshot.distances_mm !== null),
      'CONFIG_MISMATCH', 'A frame needs measured distances to claim geometry in millimetres');
    assert(!message.metric_valid || session.meta.mode === 'reference', 'METRIC_MODE_MISMATCH', 'Measurement-only session cannot claim a reference metric');
    const values = message.deviation?.metric === LEGACY_P1_METRIC
      ? evaluateLegacyP1Frame(message, snapshot, session.meta.mode)
      : evaluateFrame(message, snapshot, session.meta.mode);
    assert(!message.metric_valid || values.metric_valid, 'METRIC_MODE_MISMATCH', 'Reference metric requires the frozen calibration and geometry');
    if (message.deviation) assert(Math.abs(message.deviation.value_deg - values.deviation.value_deg) < 0.05, 'METRIC_MISMATCH', 'Deviation differs from the frozen reference');
    return values;
  }
  async onData(message, trace) {
    if (trace) trace.session_cache_hit = this.sessionCache.has(message.session_id);
    const session = await timeTelemetry(trace, 'session_lookup_ms', () => this.ownedSession(message));
    const record = this.devices.get(message.device_id);
    if ((record && record.state.boot_id !== message.boot_id) || ['rejected', 'pending'].includes(session.meta.status)) return;
    if (message.message_id !== undefined) return this.storeClusters(message, session, record, trace);
    const values = this.frameValues(message, session);
    if (message.delivery_mode === 'offline_cache' || message.cache_hit === true) return;
    if (!record || ['rejected', 'pending'].includes(session.meta.status) || session.final) return;
    if (record.telemetry?.session_id === message.session_id && message.telemetry_seq <= record.telemetry.telemetry_seq) return;
    // Late frames may belong to an old session, but must never replace the current live view.
    if (record.state.session_id !== message.session_id || record.state.state !== 'RUNNING') return;
    const time = this.now(); const frame = { ...message, received_at_ms: time, measurement_valid: values.measurement_valid, deviation: message.metric_valid ? values.deviation : null };
    if (record.last_keyframe_session_id !== message.session_id || record.last_keyframe_at_ms == null ||
      frame.sample_gap_before || frame.measurement_valid !== record.telemetry?.measurement_valid ||
      time - record.last_keyframe_at_ms >= this.config.keyframeIntervalMs) {
      const frameKey = `${message.boot_id}_${String(message.sample_seq).padStart(12, '0')}`;
      await this.persist({ [`sessions/${message.session_id}/keyframes/${frameKey}`]: frame });
      record.last_keyframe_at_ms = time;
      record.last_keyframe_session_id = message.session_id;
    }
    record.telemetry = frame;
    this.emitLive('telemetry', message.device_id, frame);
    await this.recordAlert(frame, session);
    await this.recordAnalytics(() => this.analyticsRecorder.record(session,frame));
  }
  async storeClusters(message, session, record, trace) {
    const root = `sessions/${message.session_id}`;
    const batchPath = message.frames ? `${root}/data_batches/${message.message_id}` : null;
    const time = this.now();
    const candidates = (message.frames ?? [message]).map(cluster => {
      const values = this.frameValues(cluster, session);
      const digest = hash(cluster);
      return { path: `${root}/data_messages/${cluster.message_id}`, digest, frame: {
        ...cluster, received_at_ms: time, measurement_valid: values.measurement_valid,
        deviation: cluster.metric_valid ? values.deviation : null, payload_hash: digest
      } };
    });
    if (trace) trace.dedupe_reads = candidates.length + Number(batchPath !== null);
    const [knownBatch, ...known] = await timeTelemetry(trace, 'dedupe_read_ms', () => Promise.all([
      batchPath ? this.store.get(batchPath) : null, ...candidates.map(candidate => this.store.get(candidate.path))
    ]));
    const updates = {};
    if (batchPath) {
      const digest = hash(message);
      assert(!knownBatch || knownBatch === digest, 'MESSAGE_CONFLICT', 'Telemetry batch ID reused with different content');
      if (!knownBatch) updates[batchPath] = digest;
    }
    const accepted = [];
    for (const [index, { path, digest, frame }] of candidates.entries()) {
      assert(!known[index] || known[index] === digest, 'MESSAGE_CONFLICT', 'Telemetry message ID reused with different content');
      if (known[index]) continue;
      if (session.final) assert(frame.sample_seq <= session.final.last_sample_seq, 'SESSION_CLOSED', 'Cluster exceeds final cutoff');
      const frameKey = `${frame.boot_id}_${String(frame.sample_seq).padStart(12, '0')}`;
      updates[`${root}/keyframes/${frameKey}`] = frame;
      updates[path] = digest;
      accepted.push(frame);
    }
    if (Object.keys(updates).length) {
      await timeTelemetry(trace, 'storage_write_ms', () => this.persist(updates));
      if (trace) {
        trace.stored_at_ms = this.now();
        trace.clusters_written = accepted.length;
      }
    }
    const published = await timeTelemetry(trace, 'receipt_publish_ms', () => this.receipt(message));
    if (trace) trace.outcome = published ? (accepted.length ? 'STORED' : 'ALREADY_STORED') : 'RECEIPT_PUBLISH_FAILED';
    if (session.final || record?.state.session_id !== message.session_id || !['RUNNING', 'STOPPING'].includes(record.state.state)) return;
    const followupsStarted = trace ? performance.now() : 0;
    try {
      for (const frame of accepted) {
        const replayed = frame.delivery_mode === 'offline_cache' || frame.cache_hit === true;
        if (!replayed) {
          if (record.telemetry?.session_id === frame.session_id && frame.telemetry_seq <= record.telemetry.telemetry_seq) continue;
          record.telemetry = frame;
          this.emitLive('telemetry', frame.device_id, frame);
          if (record.state.state === 'RUNNING') await this.recordAlert(frame, session);
        }
        await this.recordAnalytics(() => this.analyticsRecorder.record(session, frame));
      }
    } finally {
      if (trace) trace.post_receipt_ms = performance.now() - followupsStarted;
    }
  }
  async recordAlert(frame, session) {
    try { await this.alerts?.observe(frame, session); }
    catch { this.stats.alert_write_failures = (this.stats.alert_write_failures || 0) + 1; }
  }
  async receipt(message) {
    try {
      await this.transport.publish(`posture/${message.device_id}/receipt`, {
        schema_version: 2, device_id: message.device_id, boot_id: message.boot_id,
        session_id: message.session_id, message_id: message.message_id, status: 'stored', stored_at_ms: this.now()
      });
      return true;
    } catch {
      // Device must retry an unreceipted immutable message.
      return false;
    }
  }
  async onSummary(message) {
    const session = await this.ownedSession(message);
    assert(session.meta.status !== 'rejected', 'SESSION_CLOSED', 'Session was rejected');
    assert(message.valid_metric_ms === 0 || (session.meta.mode === 'reference' && session.config_snapshot.reference_rev !== null), 'METRIC_MODE_MISMATCH', 'Reference time requires reference session mode');
    if (message.deviation_stats) assert(session.meta.mode === 'reference' &&
      message.deviation_stats.reference_rev === session.config_snapshot.reference_rev, 'METRIC_MODE_MISMATCH', 'Summary reference differs from session');
    if (message.deviation_stats && message.metric !== undefined) assert(
      message.deviation_stats.metric === message.metric &&
      message.deviation_stats.metric_version === message.metric_version,
    'METRIC_MISMATCH', 'Summary metric metadata disagrees');
    const digest = hash(message);
    const summaryKey = `${message.boot_id}_${String(message.summary_seq).padStart(12, '0')}`;
    const old = await this.store.get(`sessions/${message.session_id}/summaries/${summaryKey}`);
    if (old) {
      assert(old.payload_hash === digest, 'MESSAGE_CONFLICT', 'Summary sequence was reused with different content');
      // A prior SDK operation may have committed after its local timeout.
      this.sessionCache.delete(message.session_id);
      await this.receipt(message); return;
    }
    const used = await this.store.get(`sessions/${message.session_id}/summary_messages/${message.message_id}`);
    assert(!used || used === digest, 'MESSAGE_CONFLICT', 'Message ID reused');
    const latest = session.latest_summary;
    const advances = !latest || message.summary_seq > latest.summary_seq;
    if (session.final) assert(message.summary_seq <= session.final.summary_seq, 'SESSION_CLOSED', 'Summary exceeds final cutoff');
    if (advances && latest) {
      assert(message.metric === latest.metric && message.metric_version === latest.metric_version,
        'SUMMARY_METRIC_CHANGED', 'Metric identifier or version changed within a session');
      for (const field of ['elapsed_ms', 'valid_measurement_ms', 'valid_metric_ms', 'invalid_ms', 'last_sample_seq']) {
        assert(message[field] >= latest[field], 'SUMMARY_REGRESSION', `${field} regressed`);
      }
      assert(message.histogram_ms.every((v, i) => v >= latest.histogram_ms[i]), 'SUMMARY_REGRESSION', 'Histogram regressed');
      if (latest.deviation_stats && message.deviation_stats) {
        const before = latest.deviation_stats, after = message.deviation_stats;
        assert(after.threshold_deg === before.threshold_deg && after.above_threshold_ms >= before.above_threshold_ms &&
          after.posture_event_count >= before.posture_event_count, 'SUMMARY_REGRESSION', 'Deviation stats regressed or changed threshold');
      }
    }
    assert(!message.is_final || advances, 'INVALID_SUMMARY', 'Final must be the newest cumulative snapshot');
    const saved = { ...message, received_at_ms: this.now(), payload_hash: digest };
    const updates = { [`sessions/${message.session_id}/summaries/${summaryKey}`]: saved,
      [`sessions/${message.session_id}/summary_messages/${message.message_id}`]: digest };
    if (advances) updates[`sessions/${message.session_id}/latest_summary`] = saved;
    if (message.is_final) {
      session.meta.storage_status = 'saved'; session.meta.cloud_status = this.store.kind === 'firebase' ? 'saved' : 'not_configured';
      if (session.meta.status === 'stopped' && Number.isFinite(session.meta.started_at_ms)) session.meta.ended_at_ms = session.meta.started_at_ms + message.elapsed_ms;
      updates[`sessions/${message.session_id}/final`] = saved;
      updates[`sessions/${message.session_id}/meta`] = session.meta;
    }
    await this.persist(updates);
    await this.receipt(message);
    if (advances) await this.recordAnalytics(() => this.analyticsRecorder.summary(session,message));
    this.emitLive('summary', message.device_id, saved);
    if (message.is_final) this.emitLive('session', message.device_id, session.meta);
  }
  async onEvent(message) {
    const session = await this.ownedSession(message); const digest = hash(message);
    assert(session.meta.status !== 'rejected', 'SESSION_CLOSED', 'Session was rejected');
    assert(!this.alerts || !session.meta.email_alert || !message.notification_requested || session.meta.status !== 'pending',
      'SESSION_NOT_STARTED', 'Wait for confirmation of the session before storing its email request');
    if (message.reference_rev !== undefined) assert(message.reference_rev === session.config_snapshot.reference_rev,
      'METRIC_MODE_MISMATCH', 'Event reference differs from session');
    const known = await this.store.get(`sessions/${message.session_id}/event_messages/${message.message_id}`);
    if (known) {
      assert(known === digest, 'MESSAGE_CONFLICT', 'Event message ID reused with different content');
      await this.receipt(message); return;
    }
    const previous = await this.store.get(`sessions/${message.session_id}/events/${message.event_id}`);
    if (previous?.event_seq === message.event_seq) assert(previous.payload_hash === digest, 'MESSAGE_CONFLICT', 'Event revision reused');
    const updates = { [`sessions/${message.session_id}/event_messages/${message.message_id}`]: digest };
    const newer = !previous || message.event_seq > previous.event_seq;
    if (newer) {
      if (previous) {
        assert(message.started_at_mono_us === previous.started_at_mono_us && message.duration_ms >= previous.duration_ms && message.peak_deg >= previous.peak_deg, 'EVENT_REGRESSION', 'Event identity/duration/peak changed');
        for (const field of ['type', 'metric', 'threshold_deg', 'reference_rev']) {
          assert(message[field] === previous[field], 'EVENT_REGRESSION', `Event changed ${field}`);
        }
        assert(previous.ended_at_mono_us === null || (message.ended_at_mono_us !== null && message.ended_at_mono_us >= previous.ended_at_mono_us), 'EVENT_REGRESSION', 'Closed event cannot reopen');
      }
      updates[`sessions/${message.session_id}/events/${message.event_id}`] = { ...message, payload_hash: digest, received_at_ms: this.now() };
      const alert = this.alerts?.eventAlert(message, session);
      if (alert && !await this.store.get(`email_alerts/${alert.alert_id}`)) {
        updates[`email_alerts/${alert.alert_id}`] = alert;
      } else if (!this.alerts && message.notification_requested && !await this.store.get(`sessions/${message.session_id}/notification_requests/${message.event_id}`)) {
        updates[`sessions/${message.session_id}/notification_requests/${message.event_id}`] = { event_id: message.event_id, status: 'pending', created_at_ms: this.now() };
      }
    }
    await this.persist(updates); await this.receipt(message);
    if (newer) {
      this.emitLive('event', message.device_id, message);
      await this.recordAnalytics(() => this.analyticsRecorder.event(session,message));
    }
  }
  async detachDevice(deviceId) {
    return this.serial(deviceId, async () => {
      const record = this.devices.get(deviceId);
      if (!this.hasDevice(deviceId)) return;

      const devicePath = `devices/${deviceId}`;
      const control = await this.store.get(`${devicePath}/control`);
      const pending = control?.pending_command_id ? await this.store.get(`commands/${control.pending_command_id}`) : null;
      const updates = { [devicePath]: null };
      if (pending && !terminal(pending.status)) {
        updates[`commands/${pending.command_id}`] = {
          ...pending, status: 'cancelled', result: { reason: 'USB_DISCONNECTED' }, resolved_at_ms: this.now()
        };
      }
      const sessions = new Set([record?.state?.session_id, pending?.payload.session_id]);
      for (const sessionId of sessions) {
        if (!sessionId) continue;
        const meta = await this.store.get(`sessions/${sessionId}/meta`);
        if (meta?.device_id === deviceId && ['pending', 'running'].includes(meta.status)) {
          updates[`sessions/${sessionId}/meta`] = { ...meta, status: 'interrupted', interruption_reason: 'USB_DISCONNECTED' };
        }
      }
      await this.persist(updates);
      this.devices.delete(deviceId);
      this.heartbeats.delete(deviceId);
      this.emitLive('connection', deviceId, { connection: 'offline' });
    });
  }

  async tick() {
    const results = await Promise.allSettled([...this.devices.keys()].map(deviceId => this.serial(deviceId, async () => {
      const record = this.devices.get(deviceId);
      if (!record) return;
      const connection = this.connection(deviceId);
      if (record.connection !== connection) { record.connection = connection; this.emitLive('connection', deviceId, { connection }); }
      record.control = await this.store.get(`devices/${deviceId}/control`) || {};
      const pendingId = record.control?.pending_command_id;
      if (!pendingId) return;
      const command = await this.store.get(`commands/${pendingId}`);
      if (!command) {
        // Crash recovery for a corrupt/incomplete reservation; never invent or republish a command.
        await this.persist({ [`devices/${deviceId}/control`]: { pending_command_id: null } });
        record.control = { pending_command_id: null }; return;
      }
      if (terminal(command.status)) { record.control = { pending_command_id: null }; return; }
      const canRetry = () => record.fresh && this.connection(deviceId) === 'online' && this.heartbeats.get(deviceId).state.boot_id === command.payload.target_boot_id &&
        this.now() - (command.last_attempt_at_ms || 0) >= this.config.commandRetryMs;
      if (record.state?.boot_id && command.payload.target_boot_id !== record.state.boot_id) {
        const updates = {};
        if (command.payload.command === 'START') {
          updates[`sessions/${command.payload.session_id}/meta/status`] = 'interrupted';
          updates[`sessions/${command.payload.session_id}/meta/interruption_reason`] = 'DEVICE_REBOOT';
        }
        await this.finishCommand(record, command, 'cancelled', { reason: 'DEVICE_REBOOT' }, updates);
        return;
      }
      if (this.now() >= command.expires_at_ms) {
        if (command.status !== 'unknown') {
          command.status = 'unknown';
          await this.persist({ [`commands/${pendingId}`]: command });
          this.emitLive('command', deviceId, command);
        }
        // Same immutable expired envelope is a safe reconciliation query: the device must
        // return its cached result, or reject COMMAND_EXPIRED without executing it anew.
        if (canRetry()) await this.sendCommand(command);
        return;
      }
      if (canRetry()) await this.sendCommand(command);
    })));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
  async commandStatus(commandId) {
    id(commandId, 'command_id'); const value = await this.store.get(`commands/${commandId}`);
    assert(value, 'COMMAND_NOT_FOUND', 'Unknown command', 404); return value;
  }
  async page(path, { before, limit = 50 } = {}, hydrate) {
    if (before) id(before, 'before');
    limit = Number(limit);
    assert(Number.isInteger(limit) && limit >= 1 && limit <= 200, 'INVALID_QUERY', 'limit must be 1–200');
    const values = await this.store.list(path, { before, limit: limit + 1 });
    const sorted = Object.entries(values).sort(([a], [b]) => b.localeCompare(a));
    const more = sorted.length > limit; const items = sorted.slice(0, limit);
    return { items: hydrate ? await Promise.all(items.map(([itemId]) => hydrate(itemId))) : items.map(([, value]) => value),
      next_cursor: more ? items.at(-1)[0] : null };
  }
  async sessions(query = {}) {
    const path = query.device_id ? `device_sessions/${id(query.device_id)}` : 'session_index';
    return this.page(path, query, async sessionId => {
      const session = await this.sessionInfo(sessionId);
      return { ...session.meta, summary: session.final || session.latest_summary || null };
    });
  }
  async history(sessionId, type, query) {
    await this.sessionInfo(sessionId);
    assert(['keyframes', 'events', 'summaries'].includes(type), 'INVALID_QUERY', 'Unknown history collection');
    return this.page(`sessions/${sessionId}/${type}`, query);
  }
  async references(deviceId, query) { return this.page(`references/${id(deviceId)}`, query); }
  async reports({ from, to, device_id: deviceId } = {}) {
    const today = localDay(this.now());
    to ||= today;
    const validDay = day => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);
    assert(validDay(to), 'INVALID_QUERY', 'Use YYYY-MM-DD dates');
    from ||= new Date(Date.parse(`${to}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
    assert(validDay(from), 'INVALID_QUERY', 'Use YYYY-MM-DD dates');
    const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    assert(days > 0 && days <= 31, 'INVALID_QUERY', 'Report range must be 1–31 days');
    if (deviceId) id(deviceId);
    const result = [];
    for (let n = 0; n < days; n++) {
      const day = new Date(Date.parse(from) + n * 86400000).toISOString().slice(0, 10);
      const totals = { day, session_count: 0, incomplete_count: 0, estimated_time_count: 0,
        valid_measurement_ms: 0, valid_metric_ms: 0, histogram_ms: [0, 0, 0, 0, 0, 0] };
      let before;
      do {
        const batch = await this.store.list(`session_days/${day}`, { before, limit: 200 });
        const ids = Object.keys(batch).sort();
        for (const sessionId of ids) {
          const session = await this.sessionInfo(sessionId);
          if (deviceId && session.meta.device_id !== deviceId) continue;
          totals.session_count++; if (!session.final) totals.incomplete_count++;
          if (session.meta.time_quality !== 'device_utc') totals.estimated_time_count++;
          const summary = session.final || session.latest_summary;
          if (summary) {
            totals.valid_measurement_ms += summary.valid_measurement_ms; totals.valid_metric_ms += summary.valid_metric_ms;
            summary.histogram_ms.forEach((value, i) => { totals.histogram_ms[i] += value; });
          }
        }
        before = ids.length === 200 ? ids[0] : null;
      } while (before);
      result.push(totals);
    }
    return { timezone: 'Asia/Ho_Chi_Minh', grouping: 'session_start_day', days: result };
  }
  async recordAnalytics(action) {
    try { await action(); }
    catch { this.stats.analytics_write_failures = (this.stats.analytics_write_failures || 0) + 1; }
  }
  async close() { await Promise.all(this.queues.values()); await this.recordAnalytics(() => this.analyticsRecorder.close()); await this.transport.close(); await this.store.close(); this.removeAllListeners(); }
}

module.exports = { PostureService, canonical, hash, localDay };
