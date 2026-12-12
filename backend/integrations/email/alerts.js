'use strict';
const { createHash } = require('node:crypto');
const { assert } = require('../../logic/errors');
const { METRIC, LEGACY_P1_METRIC, MAX_SAMPLE_GAP_US, referenceMatches } = require('../../logic/reference');

const DEFAULT_PREFERENCES = Object.freeze({ enabled: false, threshold_deg: 15, hold_seconds: 180 });
const DELIVERY_LEASE_MS = 300000;
const RETRY_DELAYS_MS = [15000, 60000];

function deliveryFailure(error, attempts) {
  const code = error.responseCode;
  const beforeMessage = /^(?:GREETING|EHLO|HELO|STARTTLS|AUTH(?: |$)|MAIL FROM|RCPT TO)/.test(error.command || '');
  // Nodemailer also labels socket errors during DATA as CONN. Only retry known connection setup failures.
  const failedToConnect = error.code === 'EDNS' ||
    ['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'].includes(error.timeoutType) ||
    (error.command === 'CONN' && (error.originalCode ?? error.code) === 'ECONNREFUSED');
  const temporary = (code >= 400 && code < 500) || code === 503 || failedToConnect ||
    (beforeMessage && ['ECONNECTION', 'ESOCKET', 'ETIMEDOUT'].includes(error.code));
  if (temporary && attempts <= RETRY_DELAYS_MS.length) {
    return { status: 'pending', delay: RETRY_DELAYS_MS[attempts - 1] };
  }
  if (temporary || (code >= 500 && code < 600) || beforeMessage) return { status: 'failed' };
  return { status: 'unknown' };
}

function alertPreferences(input) {
  const { enabled, threshold_deg, hold_seconds } = input || {};
  assert(typeof enabled === 'boolean' && Number.isInteger(threshold_deg) && threshold_deg >= 1 && threshold_deg <= 90 &&
    Number.isInteger(hold_seconds) && hold_seconds >= 30 && hold_seconds <= 3600,
  'INVALID_ALERT_PREFERENCES', 'Ngưỡng phải từ 1 đến 90° và thời gian từ 30 đến 3600 giây.');
  return { enabled, threshold_deg, hold_seconds };
}

function createSmtpTransport(config) {
  return require('nodemailer').createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: config.port !== 465,
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000, dnsTimeout: 10000
  });
}

function createRegistrationSender(config) {
  if (!config) return null;
  const transport = createSmtpTransport(config);
  return async (email, code) => {
    const result = await transport.sendMail({
      from: config.from, to: { address: email, name: '' },
      subject: 'Smart Posture Tracker · Mã xác nhận đăng ký',
      text: `Mã xác nhận của bạn là ${code}.\n\nNhập mã vào màn hình đăng ký Smart Posture Tracker. Mã hết hạn sau 10 phút và chỉ dùng được một lần. Nếu bạn không yêu cầu đăng ký, hãy bỏ qua email này.`
    });
    if (!result.accepted.length) throw new Error('SMTP rejected the registration email');
  };
}

function createMailSender(config) {
  if (!config) return null;
  const transport = createSmtpTransport(config);
  return async (email, alert) => {
    const result = await transport.sendMail({ from: config.from, to: { address: email, name: '' },
      messageId: `<${alert.alert_id}@smart-posture-tracker.local>`,
      subject: 'Smart Posture Tracker · Nhắc điều chỉnh tư thế',
      text: `Thiết bị ${alert.device_id} ghi nhận góc lưng trên lệch ít nhất ${alert.threshold_deg}° so với tư thế mẫu trong ${alert.duration_seconds} giây. Bạn có thể điều chỉnh lại cách ngồi và mở Dashboard để xem phiên đo. Đây là lời nhắc tư thế, không phải thông báo cấp cứu.`
    });
    if (!result.accepted.length) throw Object.assign(new Error('SMTP rejected the recipient'), { responseCode: 550 });
  };
}

class EmailAlerts {
  constructor({ store, uid, lookupUser, send, now = Date.now }) {
    Object.assign(this, { store, uid, lookupUser, send, now });
    this.episodes = new Map();
    this.lastSweep = -Infinity;
  }

  async init() {
    this.preferences = await this.store.get('alert_preferences') || DEFAULT_PREFERENCES;
    return this;
  }

  async configure(input) {
    const preferences = alertPreferences(input);
    assert(!preferences.enabled || this.send, 'MAIL_NOT_CONFIGURED', 'Máy chủ chưa cấu hình gửi email.', 503);
    await this.store.update({ alert_preferences: preferences });
    this.preferences = preferences;
    this.episodes.clear();
    return preferences;
  }

  reset(deviceId) { this.episodes.delete(deviceId); }

  deviceSettings() {
    const { enabled, threshold_deg, hold_seconds } = this.preferences;
    return this.send && enabled ? { threshold_deg, hold_seconds } : null;
  }

  pendingAlert(source, identity, threshold, duration) {
    const alertId = createHash('sha256')
      .update(`${source.device_id}/${source.session_id}/${source.boot_id}/${identity}`).digest('hex');
    return {
      alert_id: alertId, device_id: source.device_id, session_id: source.session_id, threshold_deg: threshold,
      duration_seconds: duration, status: 'pending', created_at_ms: this.now(), attempts: 0
    };
  }

  eventAlert(event, session) {
    const settings = session.meta.email_alert;
    const snapshot = session.config_snapshot;
    if (!settings || snapshot.email_events_supported !== true || !this.preferences.enabled || session.meta.simulated || event.simulated ||
        session.meta.mode !== 'reference' || !['running', 'stopped', 'interrupted'].includes(session.meta.status) ||
        !event.notification_requested || event.type !== 'prolonged' || ![METRIC, LEGACY_P1_METRIC].includes(event.metric) ||
        !referenceMatches(snapshot) || event.reference_rev !== snapshot.reference_rev ||
        event.threshold_deg !== settings.threshold_deg || event.peak_deg < settings.threshold_deg ||
        !Number.isSafeInteger(session.meta.started_at_mono_us) || event.started_at_mono_us < session.meta.started_at_mono_us ||
        event.ended_at_mono_us === null) return null;
    const durationMs = Math.floor((event.ended_at_mono_us - event.started_at_mono_us) / 1000);
    if (durationMs !== event.duration_ms || durationMs < settings.hold_seconds * 1000) return null;
    return { ...this.pendingAlert(event, event.event_id, settings.threshold_deg, Math.floor(durationMs / 1000)),
      event_id: event.event_id };
  }

  async observe(frame, session) {
    const device = frame.device_id;
    const settings = this.preferences;
    if (session.config_snapshot?.email_events_supported === true) return;
    if (!settings.enabled || !this.send || session.meta.simulated || frame.simulated || session.meta.mode !== 'reference' ||
        !frame.metric_valid || !(frame.deviation?.value_deg >= settings.threshold_deg)) {
      this.reset(device);
      return;
    }
    const previous = this.episodes.get(device);
    const firstUs = frame.cluster_start_mono_us ?? frame.t_mono_us;
    const gap = firstUs - previous?.time;
    const nextSample = frame.sample_seq_first === undefined ? frame.telemetry_seq === previous?.telemetry + 1 :
      frame.sample_seq_first === previous?.sample + 1;
    const continuous = previous && previous.session === frame.session_id && previous.boot === frame.boot_id &&
      !frame.sample_gap_before && nextSample && gap > 0 && gap <= MAX_SAMPLE_GAP_US;
    const episode = continuous ? previous : { session: frame.session_id, boot: frame.boot_id, start: firstUs, queued: false };
    const duration = Math.floor((frame.t_mono_us - episode.start) / 1000000);
    if (!episode.queued && duration >= settings.hold_seconds) {
      const alert = this.pendingAlert(frame, episode.start, settings.threshold_deg, duration);
      await this.store.transaction(`email_alerts/${alert.alert_id}`, old => old ? undefined : alert);
      episode.queued = true;
    }
    Object.assign(episode, { time: frame.t_mono_us, sample: frame.sample_seq, telemetry: frame.telemetry_seq });
    if (settings === this.preferences) this.episodes.set(device, episode);
  }

  async sweep() {
    const interrupted = await this.store.list('email_alerts', { orderBy: 'status', equalTo: 'sending', limit: 20 });
    for (const [id, alert] of Object.entries(interrupted)) {
      if (this.now() - alert.attempted_at_ms < DELIVERY_LEASE_MS) continue;
      await this.store.transaction(`email_alerts/${id}`, current => current?.status === 'sending' &&
        current.attempted_at_ms === alert.attempted_at_ms ? { ...current, status: 'unknown', finished_at_ms: this.now() } : undefined);
    }
    if (!this.send) return;
    const pending = await this.store.list('email_alerts', { orderBy: 'status', equalTo: 'pending', limit: 20 });
    const due = Object.entries(pending).filter(([, alert]) => (alert.retry_at_ms ?? 0) <= this.now()).slice(0, 5);
    for (const [id] of due) await this.deliver(id);
  }

  async deliver(id) {
    const key = `email_alerts/${id}`;
    let user;
    try { user = await this.lookupUser(this.uid); }
    catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
    const claim = await this.store.transaction(key, alert => alert?.status === 'pending' && (alert.retry_at_ms ?? 0) <= this.now() ? {
      ...alert, status: 'sending', attempted_at_ms: this.now(), attempts: (alert.attempts ?? 0) + 1
    } : undefined);
    if (!claim.committed) return;
    let outcome = { status: 'skipped' };
    if (this.preferences.enabled && user?.emailVerified && user.email && !user.disabled) {
      try { await this.send(user.email, claim.value); outcome = { status: 'accepted' }; }
      catch (error) { outcome = deliveryFailure(error, claim.value.attempts); }
    }
    await this.store.transaction(key, current => {
      if (current?.status !== 'sending' || current.attempts !== claim.value.attempts) return undefined;
      const { retry_at_ms, ...record } = current;
      return outcome.delay ? { ...record, status: 'pending', retry_at_ms: this.now() + outcome.delay } :
        { ...record, status: outcome.status, finished_at_ms: this.now() };
    });
  }

  maintain(reportError) {
    if (this.send && !this.active && this.now() - this.lastSweep >= 5000) {
      this.lastSweep = this.now();
      this.active = this.sweep().catch(reportError).finally(() => { this.active = null; });
    }
  }
}

module.exports = { DEFAULT_PREFERENCES, EmailAlerts, createMailSender, createRegistrationSender };
