'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FileStore, scopedStore } = require('../../backend/integrations/firebase/store');
const { AccountNotifications } = require('../../backend/logic/notifications');
const { AccountRuntime, issuePairingCode } = require('../../backend/logic/account-runtime');
const { accountRoute } = require('../../backend/node-red/api');
const { config } = require('./helpers');

test('pairing notifications persist, deduplicate and keep read state private to each account', async () => {
  const store = await new FileStore().init();
  let now = 1000;
  const options = { store, config, now: () => now, accounts: { authenticate: async req => ({ uid: req.uid }) },
    transport: { connected: true, async close() {}, async publish() {} } };
  let runtime = await new AccountRuntime(options).init();
  const request = (uid, path, method = 'GET', body, headers = {}) => accountRoute(runtime,
    { uid, url: '/api/v1/account/' + path, method, body, headers }, { status() { return this; } }, new Set());
  const pairing = await issuePairingCode(store, 'esp32_test', now);
  await request('alice', 'claim', 'POST', { code: pairing.code });
  const first = await request('alice', 'notifications');
  assert.equal(first.items.length, 1);
  assert.equal(first.unread_count, 1);
  assert.equal(first.items[0].device_id, 'esp32_test');
  assert.ok(await store.get(`users/alice/notifications/${first.items[0].id}`));
  assert.deepEqual(await request('bob', 'notifications'), { items: [], unread_count: 0 });
  await assert.rejects(request('bob', 'notifications', 'GET', undefined, { 'x-spt-account': 'alice' }), { code: 'ACCOUNT_CHANGED' });
  await assert.rejects(request('alice', 'notifications/read', 'POST', { ids: ['../../alice'] }), { code: 'INVALID_NOTIFICATIONS' });
  await request('bob', 'notifications/read', 'POST', { ids: [first.items[0].id] });
  assert.equal((await request('alice', 'notifications')).unread_count, 1);
  now = 2000;
  const read = await request('alice', 'notifications/read', 'POST', { ids: [first.items[0].id] });
  assert.equal(read.unread_count, 0);
  assert.equal(read.items[0].read_at_ms, 2000);
  runtime = await new AccountRuntime(options).init();
  assert.deepEqual(await request('alice', 'notifications'), read);
  now = 3000;
  assert.deepEqual(await request('alice', 'notifications/read', 'POST', { ids: [first.items[0].id] }), read);
  // Older device associations acquire one durable notification on first use.
  await store.update({ 'device_owners/esp32_old': { uid: 'alice', linked_at_ms: 500 } });
  runtime = await new AccountRuntime(options).init();
  assert.equal((await request('alice', 'notifications')).items.length, 2);
  assert.equal((await request('alice', 'notifications')).unread_count, 1);
  assert.equal((await request('alice', 'notifications')).items.length, 2);
  await runtime.close();
});

test('USB attach and detach produce separate durable notifications without polling duplicates', async () => {
  const store = await new FileStore().init();
  let now = 10000;
  let attached = true;
  const runtime = await new AccountRuntime({ store, config: { ...config, accounts: { usbPairing: { deviceId: 'esp32_usb' } } },
    now: () => now, probeUsb: async () => 'COM3', listUsb: async () => attached ? ['COM3'] : [],
    accounts: { auth: {} }, transport: { connected: true, async close() {}, async publish() {} } }).init();
  await runtime.pairUsb('alice');
  await runtime.pairUsb('alice');
  let list = await runtime.listNotifications('alice');
  assert.equal(list.items.length, 1);
  assert.match(list.items[0].message, /qua USB/);
  attached = false;
  await runtime.maintainUsbOwnership();
  now += 3001;
  await runtime.maintainUsbOwnership();
  list = await runtime.listNotifications('alice');
  assert.equal(list.items.length, 2);
  assert.equal(list.items[0].type, 'usb_detached');
  assert.equal(runtime.ownerOf('esp32_usb'), undefined);
  await runtime.pairUsb('bob');
  assert.equal((await runtime.listNotifications('bob')).items.length, 1);
  assert.equal((await runtime.listNotifications('alice')).items.length, 2);
  await runtime.close();
});

test('notification retention is bounded and read-all does not mark a newer event as read', async () => {
  const store = await new FileStore().init();
  const center = new AccountNotifications(scopedStore(store, 'users/alice'), () => 1000);
  for (let index = 0; index < 102; index++) await center.deviceEvent('device_paired', 'esp32_test', { linked_at_ms: index });
  const before = await center.list();
  assert.equal(before.items.length, 100);
  assert.equal(before.items.at(-1).created_at_ms, 2);
  await center.deviceEvent('device_paired', 'esp32_new', { linked_at_ms: 200 });
  const after = await center.markRead(before.items.map(item => item.id));
  assert.equal(after.unread_count, 1);
  assert.equal(after.items[0].device_id, 'esp32_new');
  const remaining = after.items[0];
  await Promise.all([center.markRead([remaining.id]), center.deviceEvent('device_paired', 'esp32_new', { linked_at_ms: 200 })]);
  assert.equal((await center.list()).unread_count, 0);
});
