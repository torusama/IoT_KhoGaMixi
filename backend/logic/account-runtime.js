'use strict';
const { createHash, randomBytes } = require('node:crypto');
const { AppError, assert } = require('./errors');
const { id } = require('../integrations/mqtt/protocol');
const { scopedStore } = require('../integrations/firebase/store');
const { listUsbPorts, probeUsbDevice } = require('../integrations/usb/pair-device');
const { DEFAULT_PREFERENCES, EmailAlerts } = require('../integrations/email/alerts');
const { PostureService } = require('./service');
const { AccountNotifications, eventId } = require('./notifications');
const { PostureCalibration } = require('./posture-calibration');

const digest = code => createHash('sha256').update(code).digest('hex');
const usbCheckIntervalMs = 3000;

async function issuePairingCode(store, deviceId, now = Date.now()) {
  id(deviceId, 'device_id');
  const code = randomBytes(16).toString('base64url');
  const expiresAt = now + 15 * 60000;
  const result = await store.transaction(`device_owners/${deviceId}`, previous => previous?.uid ? undefined : {
    pairing_hash: digest(code), expires_at_ms: expiresAt
  });
  assert(result.committed, 'DEVICE_LINKED', 'Thiết bị đã được ghép với một tài khoản.', 409);
  return { code, expiresAt };
}

class AccountRuntime {
  constructor({ store, transport, config, accounts, send, onError, logTelemetry, openProfileStore, now = Date.now, probeUsb = probeUsbDevice, listUsb = listUsbPorts }) {
    Object.assign(this, { store, transport, config, accounts, send, onError, logTelemetry, openProfileStore, now, probeUsb, listUsb });
    this.usbDevice = config.accounts?.usbPairing;
    this.owners = new Map();
    this.users = new Map();
    this.usbProbeBusy = false;
    this.nextUsbProbeAt = 0;
    this.nextUsbCheckAt = 0;
    this.pendingPairNotifications = new Map();
    this.notificationWriteFailures = 0;
    this.usbAbsentSince = null;
    this.releasingUsb = false;
    this.closing = false;
  }

  async init() {
    const owners = await this.store.get('device_owners') || {};
    for (const [device, owner] of Object.entries(owners)) this.cacheOwner(device, owner);
    return this;
  }

  cacheOwner(deviceId, owner) {
    if (owner?.uid) this.owners.set(deviceId, owner.uid);
    else this.owners.delete(deviceId);
    if (deviceId === this.usbDevice?.deviceId) this.usbOwner = owner?.uid ? owner : null;
  }

  ownerOf(deviceId) {
    if (this.releasingUsb && deviceId === this.usbDevice.deviceId) return undefined;
    return this.owners.get(deviceId);
  }

  devices(uid) { return [...this.owners].filter(([, owner]) => owner === uid).map(([device]) => device).sort(); }

  profileStore() {
    if (!this.openProfileStore) return this.store;
    this.profileStorePending ??= this.openProfileStore().catch(error => {
      this.profileStorePending = null;
      throw error;
    });
    return this.profileStorePending;
  }

  async profile({ uid, email }) {
    const devices = this.devices(uid);
    try {
      const store = await this.profileStore();
      const [role, setup, preferences, sessionIndex] = await Promise.all([
        store.get(`account_roles/${uid}`), store.get(`account_setup/${uid}/completed`),
        store.get(`users/${uid}/alert_preferences`),
        devices.length === 0 ? store.list(`users/${uid}/session_index`, { limit: 1 }) : {}
      ]);
      return {
        uid, email, devices, preferences: preferences || DEFAULT_PREFERENCES, mail_configured: !!this.send,
        has_history: Object.keys(sessionIndex).length > 0, setup_complete: setup === true,
        role: role?.admin === true ? 'admin' : 'user',
        usb_pairing: !!this.usbDevice, usb_paired: devices.includes(this.usbDevice?.deviceId)
      };
    } catch (error) {
      const unavailable = new AppError('ACCOUNT_PROFILE_UNAVAILABLE', 'Tạm thời chưa tải được hồ sơ tài khoản. Vui lòng thử lại.', 503);
      unavailable.cause = error;
      throw unavailable;
    }
  }

  notifications(uid) { return new AccountNotifications(scopedStore(this.store, `users/${uid}`), this.now); }

  async listNotifications(uid) {
    const center = this.notifications(uid);
    const result = await center.list();
    const known = new Set(result.items.map(item => item.id));
    let added = false;
    // Include existing associations and recover a notification if its first write failed.
    for (const deviceId of this.devices(uid)) {
      const owner = await this.store.get(`device_owners/${deviceId}`);
      if (owner?.uid !== uid || known.has(eventId('device_paired', deviceId, owner.linked_at_ms))) continue;
      added = await this.ensurePairNotification(uid, deviceId, owner) || added;
    }
    return added ? center.list() : result;
  }

  async ensurePairNotification(uid, deviceId, owner) {
    let pending = this.pendingPairNotifications.get(uid);
    if (!pending) this.pendingPairNotifications.set(uid, pending = new Map());
    pending.set(deviceId, owner);
    try {
      await this.notifications(uid).deviceEvent('device_paired', deviceId, owner);
      pending.delete(deviceId);
      if (!pending.size) this.pendingPairNotifications.delete(uid);
      return true;
    } catch (error) {
      this.notificationWriteFailures++;
      this.onError?.(error);
      return false;
    }
  }

  async retryPairNotifications(uid) {
    for (const [deviceId, owner] of this.pendingPairNotifications.get(uid) || [])
      await this.ensurePairNotification(uid, deviceId, owner);
  }

  forUser(uid) {
    const loaded = this.users.get(uid);
    if (loaded) return loaded;
    const persistent = this.devices(uid).length > 0;
    const entry = this.loadUser(uid);
    if (persistent) {
      this.users.set(uid, entry);
      entry.catch(() => this.users.delete(uid));
    }
    return entry;
  }

  async loadUser(uid) {
    const store = scopedStore(this.store, `users/${uid}`);
    const alerts = await new EmailAlerts({ store, uid, lookupUser: key => this.accounts.auth.getUser(key), send: this.send, now: this.now }).init();
    const transport = this.transport;
    const service = await new PostureService({ store, config: this.config, clock: this.now, alerts, logTelemetry: this.logTelemetry, transport: {
      get connected() { return transport.connected; },
      get connectionGeneration() { return transport.connectionGeneration; },
      publish: (topic, payload, qos) => {
        assert(this.ownerOf(payload.device_id) === uid, 'DEVICE_NOT_FOUND', 'Thiết bị chưa thuộc tài khoản này.', 404);
        return transport.publish(topic, payload, qos);
      },
      async close() {}
    } }).init();
    const calibration = new PostureCalibration({ store, service, now: this.now });
    return { service, alerts, calibration };
  }

  async claim(uid, deviceId, code) {
    assert(typeof code === 'string' && /^[A-Za-z0-9_-]{22}$/.test(code), 'INVALID_PAIRING_CODE', 'Mã ghép nối không hợp lệ.');
    const hash = digest(code);
    const invalidCodeMessage = 'Mã ghép nối sai, đã dùng hoặc hết hạn.';
    if (deviceId === undefined) {
      const owners = await this.store.get('device_owners') || {};
      const matches = Object.keys(owners).filter(device => owners[device]?.pairing_hash === hash);
      assert(matches.length === 1, 'INVALID_PAIRING_CODE', invalidCodeMessage, 409);
      [deviceId] = matches;
    }
    id(deviceId, 'device_id');
    const linked = await this.linkDevice(uid, deviceId, current => current?.expires_at_ms > this.now() && current.pairing_hash === hash);
    assert(linked, 'INVALID_PAIRING_CODE', invalidCodeMessage, 409);
    return { device_id: deviceId };
  }

  async pairUsb(uid) {
    const usb = this.usbDevice;
    const waiting = { device_id: null };
    if (!usb || this.closing || this.releasingUsb) return waiting;
    const owner = this.owners.get(usb.deviceId);
    if (owner) return owner === uid ? { device_id: usb.deviceId } : { device_id: null, linked_elsewhere: true };
    if (this.usbProbeBusy || this.now() < this.nextUsbProbeAt) return waiting;
    this.usbProbeBusy = true;
    try {
      const port = await this.probeUsb(usb);
      if (!port || this.closing) return waiting;
      const linked = await this.linkDevice(uid, usb.deviceId, () => true, { usb_port: port });
      return linked ? { device_id: usb.deviceId } : waiting;
    } finally {
      this.usbProbeBusy = false;
      this.nextUsbProbeAt = this.now() + usbCheckIntervalMs;
    }
  }

  async linkDevice(uid, deviceId, eligible, properties = {}) {
    const result = await this.store.transaction(`device_owners/${deviceId}`, current =>
      !current?.uid && eligible(current) ? { uid, linked_at_ms: this.now(), ...properties } : undefined);
    this.cacheOwner(deviceId, result.value);
    if (result.committed) await this.ensurePairNotification(uid, deviceId, result.value);
    return result.committed;
  }

  async maintainUsbOwnership() {
    const owner = this.usbOwner;
    if (!owner || this.now() < this.nextUsbCheckAt) return;
    this.nextUsbCheckAt = this.now() + usbCheckIntervalMs;
    const usb = this.usbDevice;
    const ports = await this.listUsb();
    const path = `device_owners/${usb.deviceId}`;
    const sameOwner = current => current?.uid === owner.uid &&
      current.linked_at_ms === owner.linked_at_ms && current.usb_port === owner.usb_port;
    if (ports.includes(owner.usb_port)) {
      this.usbAbsentSince = null;
      return;
    }
    // Associations made before USB ports were recorded can be upgraded in place.
    if (!owner.usb_port && ports.length) {
      this.usbAbsentSince = null;
      const port = await this.probeUsb(usb);
      if (port) {
        const result = await this.store.transaction(path, current =>
          sameOwner(current) ? { ...current, usb_port: port } : undefined);
        this.cacheOwner(usb.deviceId, result.value);
      }
      return;
    }
    if (this.usbAbsentSince === null) {
      this.usbAbsentSince = this.now();
      return;
    }
    if (this.now() - this.usbAbsentSince < usbCheckIntervalMs) return;

    const { service } = await this.forUser(owner.uid);
    this.releasingUsb = true;
    try {
      await service.detachDevice(usb.deviceId);
      const result = await this.store.transaction(path, current => sameOwner(current) ? null : undefined);
      this.cacheOwner(usb.deviceId, result.value);
      if (result.committed) await this.notifications(owner.uid).deviceEvent('usb_detached', usb.deviceId, owner);
    } finally {
      this.releasingUsb = false;
      this.usbAbsentSince = null;
    }
  }

  async ingest(topic, raw, options) {
    const match = /^posture\/([A-Za-z0-9_-]{1,64})\/(?:state|ack|data|summary|event|live)$/.exec(topic);
    if (!match) throw new AppError('INVALID_TOPIC', 'Unsupported device topic');
    const uid = this.ownerOf(match[1]);
    if (!uid) return { ignored: 'DEVICE_UNASSIGNED' };
    const { service, calibration } = await this.forUser(uid);
    if (this.ownerOf(match[1]) !== uid) return { ignored: 'DEVICE_UNASSIGNED' };
    const result = await service.ingest(topic, raw, options);
    if (topic.endsWith('/state') && !options?.retained && this.ownerOf(match[1]) === uid) await calibration.observe(match[1]);
    return result;
  }

  async tick() {
    if (this.closing) return;
    try { await this.maintainUsbOwnership(); }
    catch (error) { this.usbAbsentSince = null; this.onError(error); }
    // Load assigned owners on boot even before any new traffic, so queued mail can recover.
    for (const uid of new Set([...this.owners.values(), ...this.users.keys()])) {
      try {
        const { service, alerts } = await this.forUser(uid);
        await this.retryPairNotifications(uid);
        alerts.maintain(this.onError);
        await service.tick();
      } catch (error) { this.onError(error); }
    }
  }

  async close() {
    this.closing = true;
    await Promise.allSettled([...this.users.values()].map(async user => {
      const { service, alerts } = await user;
      await service.close();
      await alerts.active;
    }));
    await this.transport.close();
    await Promise.all([
      this.store.close(),
      this.profileStorePending?.then(store => store.close(), () => {})
    ]);
  }
}

module.exports = { AccountRuntime, issuePairingCode };
