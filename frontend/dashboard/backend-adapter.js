'use strict';
const { randomUUID } = require('node:crypto');

const COMMANDS = {
  START_SESSION: ['START', (payload, state) => state.personalCalibration ? { mode: 'measurement_only', personal_calibration: true }
    : { mode: payload.mode ?? (state.referenceReady ? 'reference' : 'measurement_only') }],
  STOP_SESSION: ['STOP', (_payload, state) => ({ session_id: state.sessionId })],
  SAVE_REFERENCE: ['SET_REFERENCE', payload => ({ guided_confirmation: payload.guided_confirmation === true, posture: payload.posture })],
  SET_REMINDER: ['SET_REMINDER', payload => ({ enabled: payload.enabled })],
  TEST_VIBRATION: ['TEST_VIBRATION', () => ({ duration_ms: 200 })]
};
const LABELS = { pending: 'Đang chờ xác nhận', running: 'Đang đo', stopped: 'Đã kết thúc', rejected: 'Bị từ chối', interrupted: 'Bị gián đoạn' };
const REASONS = {
  REFERENCE_UNSTABLE: 'Chưa đủ thời gian ổn định. Giữ yên tư thế rồi thử lại.',
  SENSOR_INVALID: 'Chưa nhận đủ dữ liệu hợp lệ từ bốn cảm biến.',
  FEATURE_UNAVAILABLE: 'Chức năng này chưa được thiết bị hỗ trợ.',
  REFERENCE_REQUIRED: 'Hãy lưu tư thế ngồi trước.',
  REFERENCE_STALE: 'Cấu hình hiệu chuẩn đã đổi. Hãy lưu lại tư thế ngồi.',
  REFERENCE_STORAGE_FAILED: 'Thiết bị chưa lưu được tư thế. Hãy thử lại.',
  GUIDANCE_REQUIRED: 'Xác nhận đã chỉnh cách ngồi theo hướng dẫn rồi lưu tư thế mục tiêu.',
  MOUNTING_NOT_CONFIRMED: 'Hãy xác nhận cách lắp cảm biến trước khi lưu tư thế.',
  DEVICE_OFFLINE: 'Thiết bị chưa kết nối.',
  COMMAND_PENDING: 'Thiết bị đang xử lý một lệnh khác.',
  DEVICE_REBOOT: 'Thiết bị đã khởi động lại.'
};
function referenceView(reference, deviceId) {
  return reference && {
    ...reference, deviceId, pitch: reference.pitch_deg, relative: reference.relative_deg,
    timestamp: reference.captured_at_unix_ms ?? reference.received_at_ms
  };
}

function sessionView(meta, summary) {
  const metric = summary?.deviation_stats?.metric ?? summary?.metric ??
    (summary?.valid_metric_ms > 0 ? 'upper_reference_deviation' : null);
  const metricVersion = summary?.deviation_stats?.metric_version ?? summary?.metric_version ?? null;
  const metricLabel = metric === 'rms_reference_deviation' && metricVersion === 1
    ? 'RMS bốn cảm biến' : metric === 'upper_reference_deviation' && metricVersion === null
      ? 'P1-only (lịch sử cũ)' : null;
  return {
    id: meta.session_id, started: meta.started_at_ms ?? meta.created_at_ms, ended: meta.ended_at_ms,
    elapsedMs: summary?.elapsed_ms, validMs: summary?.valid_measurement_ms, invalidMs: summary?.invalid_ms,
    histogram: summary?.histogram_ms, angleStats: summary?.angle_stats, deviationStats: summary?.deviation_stats,
    metric, metricVersion, metricLabel,
    validMetricMs: summary?.valid_metric_ms, events: summary?.deviation_stats?.posture_event_count,
    status: LABELS[meta.status] || meta.status, saved: meta.storage_status === 'saved', diagnosticOnly: meta.diagnostic_only === true,
    simulated: meta.simulated === true || summary?.simulated === true
  };
}
function eventMetricLabel(event) {
  const typeLabel = { posture: 'Vượt ngưỡng', reminder: 'Nhắc rung', prolonged: 'Lệch kéo dài' }[event.type] || event.type;
  if (event.type === 'data_gap') return 'Mất dữ liệu';
  if (event.metric === 'upper_reference_deviation') return `${typeLabel} · P1-only (lịch sử cũ)`;
  if (event.metric === 'rms_reference_deviation' && event.metric_version === 1) return `${typeLabel} · RMS bốn cảm biến`;
  return typeLabel;
}

function deliveryMode(frame) {
  const mode = frame.delivery_mode === 'offline_cache' || frame.delivery_mode === 'live' ? frame.delivery_mode : null;
  const flag = typeof frame.cache_hit === 'boolean' ? (frame.cache_hit ? 'offline_cache' : 'live') : null;
  return mode && flag && mode !== flag ? null : mode || flag;
}
function keyframe(frame, started, startUs) {
  const capturedAt = Number.isFinite(frame.captured_at_unix_ms) ? frame.captured_at_unix_ms
    : Number.isFinite(frame.ts_unix_ms) ? frame.ts_unix_ms : null;
  const estimatedAt = Number.isFinite(started) && Number.isFinite(startUs) && Number.isFinite(frame.t_mono_us)
    ? started + (frame.t_mono_us - startUs) / 1000 : null;
  return {
    seq: frame.sample_seq, firstSeq: frame.sample_seq_first, mono: frame.t_mono_us,
    t: capturedAt ?? estimatedAt, capturedAt, capturedEstimated: capturedAt === null && estimatedAt !== null,
    receivedAt: Number.isFinite(frame.received_at_ms) ? frame.received_at_ms : null,
    deliveryMode: deliveryMode(frame), cacheSeq: Number.isSafeInteger(frame.cache_seq) ? frame.cache_seq : null,
    pitch: frame.pitch_deg, relative: frame.relative_deg, gapBefore: frame.sample_gap_before === true
  };
}

function reportedAngleStats(report) {
  if (!report?.angles?.some(angle => angle?.weightMs > 0)) return undefined;
  const stat = index => {
    const angle = report.angles[index];
    return angle?.weightMs > 0 ? { mean_deg: angle.mean, min_deg: angle.min, max_deg: angle.max } : null;
  };
  return { pitch: [0, 1, 2, 3].map(stat), relative: [4, 5, 6].map(stat) };
}

class BackendDashboard {
  acceptLive(frame) {
    if (frame.delivery_mode === 'offline_cache' || frame.cache_hit === true) return null;
    if (frame.device_id!==this.state.deviceId || !Number.isSafeInteger(frame.sample_seq) ||
        !Array.isArray(frame.pitch_deg) || frame.pitch_deg.length!==4 || !Array.isArray(frame.sensor_quality) || frame.sensor_quality.length!==4) return null;
    if (this.liveFrame?.boot_id===frame.boot_id && this.liveFrame.sample_seq>=frame.sample_seq) return null;
    this.liveFrame=frame;this.liveReceived=Date.now();
    const patch=this.livePatch();
    if (patch) {
      // Preview charts also run while IDLE. Keep them separate from durable session samples.
      const context=[frame.boot_id,frame.config_rev,frame.geometry_rev,frame.calibration_rev].join('/');
      const samples=this.liveChartContext===context ? this.state.liveSamples : [];
      const previous=samples.at(-1), t=this.liveReceived;
      const entry={t,seq:frame.sample_seq,
        pitch:frame.pitch_deg.map((value,index)=>patch.sensorStatus[index]==='ok' && Number.isFinite(value) ? value : null),
        gapBefore:!!previous && (t-previous.t>800 || t<=previous.t)};
      entry.relative=[0,1,2].map(index=>Number.isFinite(entry.pitch[index]) && Number.isFinite(entry.pitch[index+1]) &&
        Number.isFinite(frame.relative_deg?.[index]) ? frame.relative_deg[index] : null);
      this.liveChartContext=context;
      patch.liveSamples=[...samples.filter(sample=>sample.t>=t-60000),entry].slice(-1500);
      Object.assign(this.state,patch);
    }
    return patch;
  }
  livePatch() {
    const f=this.liveFrame,s=this.state;
    if (!f || Date.now()-this.liveReceived>800 || f.boot_id!==s.bootId || f.config_rev!==s.configRev ||
        f.geometry_rev!==s.geometryRev || f.calibration_rev!==s.calibrationRev) return null;
    const quality=f.sensor_quality.map(q=>q.toLowerCase());
    return {pitch:f.pitch_deg,relative:f.relative_deg,sensorStatus:quality,
      valid:quality.every(q=>q==='ok')&&f.pitch_deg.every(Number.isFinite),
      diagnosticSensorReady:quality.some(q=>q==='ok'),updated:f.received_at_ms,livePreview:true,liveReceived:this.liveReceived,
      liveSamples:this.state.liveSamples};
  }
  constructor({ api, deviceId, personalCalibration = false, allHistory = false, archivedHistory = false }) {
    this.api = api;
    this.allHistory = allHistory;
    this.archivedHistory = archivedHistory;
    this.tail = Promise.resolve();
    this.state = { mode: 'connected', deviceId, personalCalibration, setupChecked: false, connection: 'offline', session: 'idle', samples: [], liveSamples: [], history: [],
      historyDetails: {}, references: [], distances: [], pending: null };
  }
  canReadHistory() {
    const state = this.state;
    return !state.personalCalibration || state.personalReferenceReady ||
      (this.allHistory && !state.deviceId && this.archivedHistory);
  }
  handle(input = {}) {
    if (input.kind === 'tick' && this.polling) return this.polling;
    if (input.kind === 'historyLatest' && this.historyPolling) return this.historyPolling;
    const work = this.tail.then(async () => {
      const state = this.state;
      try {
        if (input.kind === 'tick') await this.poll();
        if (input.kind === 'command' && (!state.personalCalibration || state.personalReferenceReady)) {
          await this.submit(input); await this.poll();
        }
        if (input.kind !== 'tick' && !this.canReadHistory()) return structuredClone(state);
        if (input.kind === 'historyRefresh') {
          await this.loadHistory(undefined, { keepOlder: true });
          if (state.history.some(session => session.id === input.id)) await this.loadDetail(input.id);
        }
        if (input.kind === 'historyLatest') {
          await this.loadHistory(undefined, { keepOlder: true }).then(() => {
            const detail = state.historyDetails[input.id];
            const latest = state.history.find(session => session.id === input.id);
            if (detail && latest && (detail.status !== latest.status || detail.saved !== latest.saved)) return this.loadDetail(input.id);
          }).catch(() => {});
        }
        if (input.kind === 'historyMore' && state.historyCursor) await this.loadHistory(state.historyCursor);
        if (input.kind === 'historyDetail' && typeof input.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(input.id)) {
          state.error = '';
          await this.loadDetail(input.id, input.more);
        }
        if (input.kind === 'referenceMore' && state.referenceCursor) await this.loadReferences(state.referenceCursor);
      } catch (error) {
        state.error = REASONS[error.code] || (error.status ? error.message : 'Không nhận được phản hồi từ backend.');
      }
      const live=this.livePatch();if(live)Object.assign(state,live);
      return structuredClone(state);
    });
    this.tail = work.catch(() => {});
    if (input.kind === 'tick') {
      this.polling = work;
      work.then(() => { this.polling = null; }, () => { this.polling = null; });
    }
    if (input.kind === 'historyLatest') {
      this.historyPolling = work;
      work.then(() => { this.historyPolling = null; }, () => { this.historyPolling = null; });
    }
    return work;
  }
  async submit(input) {
    const state = this.state;
    if (state.pending || state.connection !== 'online' || !Object.hasOwn(COMMANDS, input.command)) return;
    const [command, fields] = COMMANDS[input.command];
    const request = { id: randomUUID(), command, fields: fields(input.payload ?? {}, state) };
    this.request = request;
    Object.assign(state, { pending: { id: request.id, status: 'pending' }, error: '', notice: '' });
    try { await this.api.send(state.deviceId, request.command, request.fields, request.id); }
    catch (error) {
      if (error.status && error.status < 500) {
        this.request = null;
        state.pending = null;
        throw error;
      }
    }
  }
  async resolveCommand(id) {
    let command;
    try { command = await this.api.command(id); }
    catch (error) {
      if (error.status !== 404 || this.request?.id !== id) throw error;
      const { command: name, fields } = this.request;
      try { command = await this.api.send(this.state.deviceId, name, fields, id); }
      catch (retryError) {
        if (!retryError.status || retryError.status >= 500) throw retryError;
        command = { status: 'rejected', payload: { command: name }, result: { reason: retryError.code } };
      }
    }
    return command;
  }
  refreshLiveSession(id) {
    if (this.liveSession?.id !== id) this.liveSession = { id };
    const current = this.liveSession;
    if (!current.request) {
      current.request = Promise.resolve().then(() => this.api.session(id)).then(detail => {
        current.detail = detail;
        current.error = false;
      }, () => {
        current.error = true;
      }).finally(() => { current.request = null; });
    }
    return current;
  }
  async poll() {
    const state = this.state;
    if (!state.deviceId) {
      if (state.personalCalibration) state.setupChecked = true;
      if (this.canReadHistory() && !this.historyLoaded) await this.loadHistory();
      if (this.connectionError) state.error = '';
      this.connectionError = false;
      return;
    }
    const device = await this.api.device(state.deviceId).catch(error => {
      if (error.status === 404) return { connection: 'offline' };
      if (state.samples.at(-1)?.pitch) state.samples.push({ t: Date.now(), pitch: null, relative: null });
      Object.assign(state, { connection: 'offline', session: 'idle', started: null, valid: false,
        curveReady: false, pitch: null, relative: null, deviation: null, sensorStatus: [], sessionDetailError: false });
      this.connectionError = true;
      throw error;
    });
    if (this.connectionError) {
      state.error = '';
      this.connectionError = false;
    }
    const wire = device.state;
    const config = wire?.config;
    const remoteCommandId = this.request?.id ?? device.pending_command_id ?? state.pending?.id;
    state.pending = remoteCommandId ? { id: remoteCommandId, status: 'pending' } : null;
    if (remoteCommandId) {
      const command = await this.resolveCommand(remoteCommandId);
      if (['applied', 'rejected', 'cancelled'].includes(command.status)) {
        state.pending = null;
        this.request = null;
        if (command.status === 'applied' && command.payload?.command === 'TEST_VIBRATION') {
          state.notice = 'ESP32 đã xác nhận lệnh thử rung.';
        }
        state.error = command.status === 'applied' ? '' :
          command.result?.reason === 'SENSOR_INVALID' && state.diagnosticOnly ? 'Chưa nhận được mẫu hợp lệ từ MPU.' :
          REASONS[command.result?.reason] || command.result?.reason || 'Lệnh chưa thực hiện được.';
      } else {
        state.pending.status = command.status;
      }
    }
    const priorSessionId = state.sessionId;
    const priorStart = state.started;
    const bootChanged = state.bootId !== wire?.boot_id;
    const online = device.connection === 'online';
    const reportedRunning = wire?.state === 'RUNNING';
    let session = 'idle';
    if (online) {
      if (reportedRunning) session = 'active';
      else if (wire?.state === 'STOPPING') session = 'stopping';
      else if (wire?.state === 'PREFLIGHT') session = 'waiting';
    }
    let frame = null;
    if (online && session === 'idle' && wire?.idle_sample && wire.t_mono_us - wire.idle_sample.t_mono_us <= 250000) frame = wire.idle_sample;
    if ((session === 'stopping' || (session === 'active' && !device.telemetry_stale)) && device.telemetry?.session_id === wire.session_id) frame = device.telemetry;
    if (frame && (frame.delivery_mode === 'offline_cache' || frame.cache_hit === true)) frame = null;
    const reference = config?.reference;
    const personal = state.personalCalibration ? await this.api.request(`/devices/${encodeURIComponent(state.deviceId)}/calibration`) : null;
    const sensorStatus = frame?.sensor_quality.map(quality => quality.toLowerCase()) ?? [];
    Object.assign(state, {
      connection: device.connection, session, saving: online && wire?.state === 'STOPPING', sessionId: wire?.session_id ?? null, simulated: wire?.simulated === true,
      started: null,
      valid: sensorStatus.length === 4 && sensorStatus.every(quality => quality === 'ok'), sensorStatus,
      diagnosticOnly: config?.diagnostic_only === true,
      diagnosticSensorReady: sensorStatus.some(quality => quality === 'ok'),
      referenceSupported: config?.reference_supported !== false,
      vibrationSupported: config?.vibration_supported,
      curveReady: session === 'idle' ? !!frame && wire.simulated === true : frame?.curve_valid === true,
      pitch: frame?.pitch_deg ?? null, relative: frame?.relative_deg ?? null, deviation: frame?.metric_valid ? frame.deviation : null,
      updated: frame?.received_at_ms ?? device.last_state_at_ms, distances: config?.distances_mm ?? [],
      mountingConfirmed: config?.mounting_confirmed === true,
      geometryRev: config?.geometry_rev, calibrationRev: config?.calibration_rev,
      bootId:wire?.boot_id,configRev:config?.config_rev,livePreview:false,
      reference: referenceView(reference ?? null, state.deviceId), referenceCapture: online ? wire?.reference_capture : null,
      personalReference: referenceView(personal?.reference ?? null, state.deviceId), personalReferenceReady: personal?.ready === true,
      personalCapture: personal?.capture ?? null,
      setupChecked: state.personalCalibration ? true : state.setupChecked,
      referenceReady: !!reference && (reference.calibration_rev == null || reference.calibration_rev === config.calibration_rev) &&
        (reference.geometry_rev == null || reference.geometry_rev === config.geometry_rev),
      reminder: wire?.reminder_enabled === true
    });
    if (priorSessionId !== state.sessionId || bootChanged) {
      state.samples = [];
      state.validMs = 0;
      state.frameSeq = null;
      this.idleFrameTime = null;
      this.liveSession = null;
    }
    state.sessionDetailError = false;
    if (session === 'active') {
      const live = this.refreshLiveSession(state.sessionId);
      const detail = live.detail;
      const startUs = detail?.meta.started_at_mono_us ?? wire.started_at_mono_us;
      const startFromHeartbeat = Number.isFinite(device.last_state_at_ms) && Number.isFinite(wire.t_mono_us) && Number.isFinite(startUs)
        ? device.last_state_at_ms - (wire.t_mono_us - startUs) / 1000 : null;
      state.started = detail?.meta.started_at_ms ?? detail?.meta.created_at_ms ?? (priorSessionId === state.sessionId ? priorStart : null)
        ?? wire.started_at_unix_ms ?? startFromHeartbeat;
      state.validMs = detail?.summary?.valid_measurement_ms ?? state.validMs ?? 0;
      state.sessionDetailError = live.error === true;
      if (state.personalCalibration && detail?.personal_reference)
        state.personalReference = referenceView(detail.personal_reference, state.deviceId);
      if (frame && frame.sample_seq !== state.frameSeq) {
        const frameTime = frame.ts_unix_ms ?? (Number.isFinite(state.started) && Number.isFinite(startUs)
          ? state.started + (frame.t_mono_us - startUs) / 1000 : frame.received_at_ms);
        if (Number.isFinite(frameTime)) {
          const entry = keyframe(frame, state.started, startUs);
          if (entry.t === null) { entry.t = frameTime; entry.capturedEstimated = true; }
          if (entry.gapBefore) state.samples.push({ t: entry.t, pitch: null, relative: null });
          state.samples.push(entry);
          state.frameSeq = frame.sample_seq;
        }
      }
    } else if (online && priorSessionId && session === 'idle') {
      this.finishedSession = priorSessionId;
    }
    if (session === 'idle' && online && state.personalCalibration && frame && wire.state === 'IDLE' && frame.t_mono_us !== this.idleFrameTime) {
      this.idleFrameTime = frame.t_mono_us;
      const previous = state.samples.at(-1);
      const t = frame.received_at_ms ?? device.last_state_at_ms;
      if (Number.isFinite(t) && (!previous || t > previous.t)) {
        state.samples.push({ t, pitch: frame.pitch_deg, relative: frame.relative_deg, gapBefore: !!previous && t - previous.t > 2000 });
      }
    }
    if ((reportedRunning || state.personalCalibration && session === 'idle') && !frame && state.samples.at(-1)?.pitch) {
      state.samples.push({ t: Date.now(), pitch: null, relative: null });
    }
    state.samples = state.samples.slice(-120);
    if (this.finishedSession || !this.historyLoaded) {
      await this.loadHistory(undefined, { keepOlder: true });
      const finished = state.history.some(item => item.id === this.finishedSession);
      if (finished && state.historyDetails[this.finishedSession]) await this.loadDetail(this.finishedSession);
      if (state.history.some(item => item.id === this.finishedSession && (item.saved || ['Bị gián đoạn', 'Bị từ chối'].includes(item.status)))) this.finishedSession = null;
    }
    if (config && (!this.referencesLoaded || this.loadedReferenceRev !== config.reference_rev)) {
      await this.loadReferences();
      this.loadedReferenceRev = config.reference_rev;
    }
  }
  async loadHistory(before, { keepOlder = false } = {}) {
    const state = this.state;
    if (!this.canReadHistory()) return;
    const result = await this.api.sessions({ device_id: this.allHistory ? undefined : state.deviceId, before });
    const items = result.items.map(meta => sessionView(meta, meta.summary));
    const returned = new Set(items.map(session => session.id));
    const overlaps = keepOlder && result.next_cursor && state.history.some(session => returned.has(session.id));
    if (before || overlaps) {
      const known = state.history.filter(session => !returned.has(session.id));
      state.history = before ? [...known, ...items] : [...items, ...known];
    } else {
      state.history = items;
    }
    if (!overlaps) state.historyCursor = result.next_cursor;
    this.historyLoaded = true;
  }
  async loadReferences(before) {
    const state = this.state;
    if (!state.deviceId || state.personalCalibration && !state.personalReferenceReady) return;
    const result = await this.api.references(state.deviceId, { before });
    const items = result.items.map(reference => referenceView(reference, state.deviceId));
    state.references = before ? [...state.references, ...items] : items;
    state.referenceCursor = result.next_cursor;
    this.referencesLoaded = true;
  }
  async loadHistorySamples(id, before) {
    const first = await this.api.history(id, 'keyframes', { limit: 200, before });
    if (before || !first.next_cursor) return first;
    const older = await this.api.history(id, 'keyframes', { limit: 200, before: first.next_cursor }).catch(() => null);
    return older ? { ...older, items: [...first.items, ...older.items] } : first;
  }
  async loadDetail(id, more) {
    const details = this.state.historyDetails;
    const previous = details[id];
    if (more && (!previous || !['samples', 'events'].includes(more) || !previous.cursors[more])) return;
    const detailRequest = this.api.session(id).then(detail => {
      if (!this.allHistory && this.state.deviceId && detail.meta.device_id && detail.meta.device_id !== this.state.deviceId) throw Object.assign(new Error('Phiên không thuộc thiết bị đang xem.'),{status:404});
      return detail;
    });
    const [detail, samples, events, angleStats] = await Promise.all([
      detailRequest,
      !more || more === 'samples' ? this.loadHistorySamples(id, more ? previous.cursors.samples : undefined) : null,
      !more || more === 'events' ? this.api.history(id, 'events', { limit: 100, before: more ? previous.cursors.events : undefined }) : null,
      detailRequest.then(async detail => {
        if (detail.summary?.angle_stats) return detail.summary.angle_stats;
        if (more) return previous.angleStats;
        if (typeof this.api.trendSession !== 'function') return undefined;
        const report = await this.api.trendSession(id).catch(() => null);
        return reportedAngleStats(report);
      })
    ]);
    const view = sessionView(detail.meta, detail.summary);
    const startUs = detail.meta.started_at_mono_us ?? detail.summary?.coverage_start_mono_us ?? 0;
    const eventTime = mono => mono == null ? null : view.started + (mono - startUs) / 1000;
    const config = detail.config_snapshot;
    const eventLog = events ? events.items.map(event => ({
      id: event.event_id, type: event.type, start: eventTime(event.started_at_mono_us),
      end: eventTime(event.ended_at_mono_us), durationMs: event.duration_ms, peak: event.type === 'data_gap' ? null : event.peak_deg,
      metric: eventMetricLabel(event),
      vibrated: event.vibrated, startMono: event.started_at_mono_us, endMono: event.ended_at_mono_us
    })) : [];
    const allEvents = events ? [...(more ? previous.eventLog : []), ...eventLog].sort((a,b) => b.start - a.start) : previous.eventLog;
    const allSamples = samples ? [...(more ? previous.samples : []), ...samples.items.map(frame => keyframe(frame, view.started, startUs))]
      .sort((a,b) => a.mono - b.mono) : previous.samples;
    if (Object.keys(details).length >= 3 && !previous) delete details[Object.keys(details)[0]];
    details[id] = { ...view, angleStats, samples: allSamples, eventLog: allEvents, gaps: allEvents.filter(event => event.type === 'data_gap'),
      reference: referenceView(detail.personal_reference ?? config?.reference ?? null, detail.meta.device_id || this.state.deviceId),
      measurementMode: detail.meta.mode,
      sensorDistances: Array.isArray(config?.distances_mm) ? config.distances_mm : null,
      cursors: { samples: samples ? samples.next_cursor : previous.cursors.samples, events: events ? events.next_cursor : previous.cursors.events } };
  }
}

function createBackendDashboard({ baseUrl, token, deviceId }) {
  const ready = import('../assets/js/posture-api.js').then(({ PostureApi }) => new BackendDashboard({
    deviceId,
    api: new PostureApi({ baseUrl, token, fetchImpl: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(3000) }) })
  }));
  return { async handle(input) { return (await ready).handle(input); } };
}

module.exports = { BackendDashboard, createBackendDashboard, keyframe, deliveryMode };
