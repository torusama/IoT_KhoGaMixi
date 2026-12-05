'use strict';
const { createHash, randomBytes } = require('node:crypto');
const { AppError, assert } = require('./errors');
const { id } = require('../integrations/mqtt/protocol');
const { scopedStore } = require('../integrations/firebase/store');
const { probeUsbDevice } = require('../integrations/usb/pair-device');
const { EmailAlerts } = require('../integrations/email/alerts');
const { PostureService } = require('./service');

const digest = code => createHash('sha256').update(code).digest('hex');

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
  constructor({ store, transport, config, accounts, send, onError, now = Date.now, probeUsb = probeUsbDevice }) {
    Object.assign(this, { store, transport, config, accounts, send, onError, now, probeUsb });
    this.owners = new Map();
    this.users = new Map();
    this.usbProbeBusy = false;
    this.nextUsbProbeAt = 0;
    this.closing = false;
  }

  async init() {
    const owners = await this.store.get('device_owners') || {};
    for (const [device, owner] of Object.entries(owners)) if (owner.uid) this.owners.set(device, owner.uid);
    return this;
  }

  devices(uid) { return [...this.owners].filter(([, owner]) => owner === uid).map(([device]) => device).sort(); }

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
    const service = await new PostureService({ store, config: this.config, clock: this.now, alerts, transport: {
      get connected() { return transport.connected; }, publish: (...args) => transport.publish(...args), async close() {}
    } }).init();
    return { service, alerts };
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
    const usb = this.config.accounts?.usbPairing;
    const waiting = { device_id: null };
    if (!usb || this.closing) return waiting;
    const owner = this.owners.get(usb.deviceId);
    if (owner) return owner === uid ? { device_id: usb.deviceId } : { device_id: null, linked_elsewhere: true };
    if (this.usbProbeBusy || this.now() < this.nextUsbProbeAt) return waiting;
    this.usbProbeBusy = true;
    try {
      if (!await this.probeUsb(usb) || this.closing) return waiting;
      const linked = await this.linkDevice(uid, usb.deviceId, () => true);
      return linked ? { device_id: usb.deviceId } : waiting;
    } finally {
      this.usbProbeBusy = false;
      this.nextUsbProbeAt = this.now() + 3000;
    }
  }

  async linkDevice(uid, deviceId, eligible) {
    const result = await this.store.transaction(`device_owners/${deviceId}`, current =>
      !current?.uid && eligible(current) ? { uid, linked_at_ms: this.now() } : undefined);
    if (result.value?.uid) this.owners.set(deviceId, result.value.uid);
    return result.committed;
  }

  async ingest(topic, raw, options) {
    const match = /^posture\/([A-Za-z0-9_-]{1,64})\/(?:state|ack|data|summary|event)$/.exec(topic);
    if (!match) throw new AppError('INVALID_TOPIC', 'Unsupported device topic');
    const uid = this.owners.get(match[1]);
    if (!uid) return { ignored: 'DEVICE_UNASSIGNED' };
    return (await this.forUser(uid)).service.ingest(topic, raw, options);
  }

  async tick() {
    if (this.closing) return;
    // Load assigned owners on boot even before any new traffic, so queued mail can recover.
    for (const uid of new Set(this.owners.values())) {
      try {
        const { service, alerts } = await this.forUser(uid);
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
    await this.store.close();
  }
}

module.exports = { AccountRuntime, issuePairingCode };
