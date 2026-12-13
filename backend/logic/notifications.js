'use strict';
const { createHash } = require('node:crypto');
const { assert } = require('./errors');

const limit = 100;
const eventId = (type, deviceId, linkedAt) => 'notice_' + createHash('sha256')
  .update(`${type}:${deviceId}:${linkedAt}`).digest('hex').slice(0, 32);
const sorted = entries => Object.values(entries || {}).sort((a, b) =>
  b.created_at_ms - a.created_at_ms || b.id.localeCompare(a.id));

class AccountNotifications {
  constructor(store, now = Date.now) { this.store = store; this.now = now; }

  async deviceEvent(type, deviceId, owner) {
    const notificationId = eventId(type, deviceId, owner.linked_at_ms);
    if (await this.store.get(`notifications/${notificationId}`)) return;
    const paired = type === 'device_paired';
    const entry = {
      id: notificationId, type, device_id: deviceId,
      title: paired ? 'Đã ghép ESP32' : 'Đã ngắt USB',
      message: paired ? `Đã ghép ESP32 (${deviceId}) ${owner.usb_port ? 'qua USB' : 'với tài khoản'}.`
        : `Đã ngắt USB của ESP32 (${deviceId}). Thiết bị đã sẵn sàng ghép với tài khoản khác.`,
      created_at_ms: paired ? owner.linked_at_ms : this.now(), read_at_ms: null
    };
    await this.store.transaction('notifications', current => {
      if (current?.[notificationId]) return undefined;
      return Object.fromEntries(sorted({ ...current, [notificationId]: entry }).slice(0, limit).map(item => [item.id, item]));
    });
  }

  async list() {
    const items = sorted(await this.store.get('notifications')).slice(0, limit);
    return { items, unread_count: items.filter(item => item.read_at_ms === null).length };
  }

  async markRead(ids) {
    assert(Array.isArray(ids) && ids.length <= limit && ids.every(value =>
      typeof value === 'string' && /^notice_[a-f0-9]{32}$/.test(value)),
    'INVALID_NOTIFICATIONS', 'Danh sách thông báo không hợp lệ.');
    const timestamp = this.now();
    await this.store.transaction('notifications', current => {
      if (!current) return undefined;
      const next = { ...current };
      for (const key of ids) if (next[key]?.read_at_ms === null) next[key] = { ...next[key], read_at_ms: timestamp };
      return next;
    });
    return this.list();
  }
}

module.exports = { AccountNotifications, eventId };
