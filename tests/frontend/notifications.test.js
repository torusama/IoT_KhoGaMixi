'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const methods = require('../../frontend/dashboard/account-widget');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const context = request => ({ ...methods, account: { uid: 'alice' }, notifications: [], notificationUnread: 0,
  notificationsEpoch: 0, notificationsRevision: 0, notificationsLoading: false, notificationsBusy: false,
  notificationsError: '', accountApi: () => ({ request }), selectAccountDevice() {} });

test('notifications from an old login cannot appear after logout or a different account login', async () => {
  const pending = deferred();
  const view = context(() => pending.promise);
  const loading = view.loadNotifications();
  view.clearAccount();
  view.account = { uid: 'bob' };
  pending.resolve({ items: [{ id: 'alice-only' }], unread_count: 1 });
  await loading;
  assert.deepEqual(view.notifications, []);
  assert.equal(view.notificationUnread, 0);
  assert.equal(view.notificationsLoading, false);
});

test('reading notifications persists on the server and a delayed poll cannot restore unread state', async () => {
  const pending = deferred();
  const unread = { id: 'notice_123', message: 'Đã ghép ESP32', read_at_ms: null };
  const read = { ...unread, read_at_ms: 1000 };
  const view = context((path, options) => {
    if (path === '/account/notifications') return pending.promise;
    assert.equal(path, '/account/notifications/read');
    assert.deepEqual(options, { method: 'POST', body: { ids: [unread.id] } });
    return { items: [read], unread_count: 0 };
  });
  view.notifications = [unread];
  const loading = view.loadNotifications();
  await view.markNotificationsRead(unread.id);
  pending.resolve({ items: [unread], unread_count: 1 });
  await loading;
  assert.deepEqual(view.notifications, [read]);
  assert.equal(view.notificationUnread, 0);
});

test('failed notification updates retain unread state and show an actionable message', async () => {
  const view = context(async () => { throw new Error('Disconnected'); });
  view.notifications = [{ id: 'notice_123', read_at_ms: null }];
  view.notificationUnread = 1;
  await view.markNotificationsRead();
  assert.equal(view.notificationUnread, 1);
  assert.match(view.notificationsError, /thử lại/);
  assert.equal(view.notificationsBusy, false);
});
