'use strict';
const { createHash } = require('node:crypto');
const { assert } = require('../../logic/errors');

const DEFAULT_PREFERENCES = Object.freeze({ enabled: false, threshold_deg: 15, hold_seconds: 180 });
const DELIVERY_LEASE_MS = 300000;
const MAX_SAMPLE_GAP_US = 250000;

function alertPreferences(input) {
  const { enabled, threshold_deg, hold_seconds } = input || {};
  assert(typeof enabled === 'boolean' && Number.isInteger(threshold_deg) && threshold_deg >= 1 && threshold_deg <= 90 &&
    Number.isInteger(hold_seconds) && hold_seconds >= 30 && hold_seconds <= 3600,
  'INVALID_ALERT_PREFERENCES', 'Ngưỡng phải từ 1 đến 90° và thời gian từ 30 đến 3600 giây.');
  return { enabled, threshold_deg, hold_seconds };
}

function createMailSender(config) {
  if (!config) return null;
  const transport = require('nodemailer').createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: config.port !== 465,
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000, dnsTimeout: 10000
  });
  return async (email, alert) => {
    const result = await transport.sendMail({ from: config.from, to: { address: email, name: '' },
      subject: 'Smart Posture Tracker · Nhắc điều chỉnh tư thế',
      text: `Thiết bị ${alert.device_id} ghi nhận góc lưng trên lệch ít nhất ${alert.threshold_deg}° so với tư thế mẫu trong ${alert.duration_seconds} giây. Bạn có thể điều chỉnh lại cách ngồi và mở Dashboard để xem phiên đo.`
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

  async observe(frame, session) {
    const device = frame.device_id;
    const settings = this.preferences;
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
      const alertId = createHash('sha256').update(`${device}/${episode.session}/${episode.boot}/${episode.start}`).digest('hex');
      await this.store.transaction(`email_alerts/${alertId}`, old => old ? undefined : {
        alert_id: alertId, device_id: device, session_id: episode.session, threshold_deg: settings.threshold_deg,
        duration_seconds: duration, status: 'pending', created_at_ms: this.now(), attempts: 0
      });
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
    const pending = await this.store.list('email_alerts', { orderBy: 'status', equalTo: 'pending', limit: 5 });
    for (const id of Object.keys(pending)) await this.deliver(id);
  }

  async deliver(id) {
    const key = `email_alerts/${id}`;
    let user;
    try { user = await this.lookupUser(this.uid); }
    catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
    const claim = await this.store.transaction(key, alert => alert?.status === 'pending' ? {
      ...alert, status: 'sending', attempted_at_ms: this.now(), attempts: alert.attempts + 1
    } : undefined);
    if (!claim.committed) return;
    let status = 'skipped';
    if (this.preferences.enabled && user?.emailVerified && user.email && !user.disabled) {
      try { await this.send(user.email, claim.value); status = 'accepted'; }
      catch (error) { status = error.responseCode >= 400 ? 'failed' : 'unknown'; }
    }
    await this.store.transaction(key, current => current?.status === 'sending' &&
      current.attempted_at_ms === claim.value.attempted_at_ms ? { ...current, status, finished_at_ms: this.now() } : undefined);
  }

  maintain(reportError) {
    if (this.send && !this.active && this.now() - this.lastSweep >= 5000) {
      this.lastSweep = this.now();
      this.active = this.sweep().catch(reportError).finally(() => { this.active = null; });
    }
  }
}

module.exports = { DEFAULT_PREFERENCES, EmailAlerts, createMailSender };
