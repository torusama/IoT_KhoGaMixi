'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, createHmac, randomUUID } = require('node:crypto');
const { FileStore, FirebaseStore, createStore, scopedStore } = require('../../backend/integrations/firebase/store');
const { AccountRuntime, issuePairingCode } = require('../../backend/logic/account-runtime');
const { verifiesUsbProof } = require('../../backend/integrations/usb/pair-device');
const { AccountRegistration } = require('../../backend/integrations/firebase/registration');
const { EmailAlerts } = require('../../backend/integrations/email/alerts');
const { accountRoute } = require('../../backend/node-red/api');
const { createAccountGateway } = require('../../frontend/dashboard/account-gateway');
const { config, state, ack, event, clusterData, snapshot, fixture } = require('./helpers');

test('Firebase can read filtered alerts when the deployed database lacks the index', async () => {
  const store = new FirebaseStore({});
  const calls = [];
  const expected = { alert_1: { status: 'pending' } };
  let failure = new Error('Index not defined, add ".indexOn": "status"');
  const query = {
    orderByChild(field) { calls.push(['index', field]); return this; },
    equalTo(value) { calls.push(['match', value]); return this; },
    limitToLast(count) { calls.push(['limit', count]); return this; },
    async get() { throw failure; },
    async once(event) { calls.push(['once', event]); return { val: () => expected }; }
  };
  store.ref = path => { assert.equal(path, 'users/alice/email_alerts'); return query; };
  const options = { orderBy: 'status', equalTo: 'pending', limit: 20 };
  assert.deepEqual(await store.list('users/alice/email_alerts', options), expected);
  assert.deepEqual(calls, [['index', 'status'], ['match', 'pending'], ['limit', 20], ['once', 'value']]);

  failure = new Error('Permission denied');
  await assert.rejects(store.list('users/alice/email_alerts', options), error => error === failure);
  assert.equal(calls.filter(([name]) => name === 'once').length, 1);
});

test('account health reports Firebase write failures and recovery', async () => {
  const store = new FirebaseStore({});
  let failWrite = false;
  store.root = {
    child() { return this; },
    async get() { return { val: () => null }; },
    async update() { if (failWrite) throw new Error('Firebase unavailable'); }
  };
  const f = await fixture({ store: scopedStore(store, 'users/alice') });
  const runtime = { store, transport: f.transport, ownerOf: () => 'alice', forUser: async () => ({ service: f.service }) };
  const health = (query = '') => accountRoute(runtime, { url: `/api/v1/health${query}`, method: 'GET', operator: true }, {}, new Set());
  const scoped = '?device_id=esp32_01';
  await f.ingest(state());
  assert.equal((await health()).ready, true);
  assert.equal((await health(scoped)).counters.telemetry_backpressure, 0);

  failWrite = true;
  await assert.rejects(f.ingest(state({ state_seq: 2 })), { code: 'STORAGE_UNAVAILABLE' });
  const unavailable = await health();
  assert.equal(unavailable.ready, false);
  assert.equal(unavailable.mqtt_connected, true);
  assert.equal((await health(scoped)).ready, false);

  failWrite = false;
  await store.update({ 'users/bob/activity': true });
  assert.equal((await health()).ready, true);
  assert.equal((await health(scoped)).ready, false);
  await f.ingest(state({ state_seq: 3 }));
  assert.equal((await health(scoped)).ready, true);
});

test('account profile recovers its read connection and does not depend on telemetry storage', async () => {
  const store = await new FileStore().init();
  await store.update({ 'device_owners/esp32_01': { uid: 'alice' } });
  const profileStore = await new FileStore().init();
  await profileStore.update({ 'account_roles/alice': { admin: true }, 'account_setup/alice/completed': true });
  let opens = 0;
  let closed = false;
  profileStore.close = async () => { closed = true; };
  const runtime = await new AccountRuntime({ store, config, transport: { close: async () => {} },
    accounts: { authenticate: async () => ({ uid: 'alice', email: 'alice@example.test' }) },
    openProfileStore: async () => {
      if (++opens === 1) throw new Error('Firebase operation timed out');
      return profileStore;
    }
  }).init();
  store.get = async () => { throw new Error('Telemetry storage unavailable'); };
  const request = () => accountRoute(runtime, { method: 'GET', url: '/api/v1/account/me', headers: {} }, {}, new Set());
  await assert.rejects(request(), { code: 'ACCOUNT_PROFILE_UNAVAILABLE', status: 503 });
  const [first, second] = await Promise.all([request(), request()]);
  assert.deepEqual(first, second);
  assert.deepEqual(first.devices, ['esp32_01']);
  assert.equal(first.role, 'admin');
  assert.equal(first.setup_complete, true);
  assert.equal(opens, 2);
  await runtime.close();
  assert.equal(closed, true);
});

test('registration sends a generic response, consumes each email proof once, and creates only the verified account', async () => {
  const store = await new FileStore().init();
  let now = 1000000;
  const messages = [], created = [];
  const auth = {
    async getUserByEmail(email) {
      if (email === 'existing@example.test') return {};
      throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
    },
    async createUser(user) { created.push(user); }
  };
  const registration = new AccountRegistration({ store, auth, codeKey: 'registration-test-key',
    send: async (email, code) => messages.push({ email, code }), now: () => now });
  const flushMail = () => new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await registration.request('New@example.test', '192.0.2.10'),
    await registration.request('existing@example.test', '192.0.2.10'));
  await registration.request('new@example.test', '192.0.2.11');
  await flushMail();
  assert.equal(messages.length, 1);
  const { email, code } = messages[0];
  const key = createHash('sha256').update(email).digest('hex');
  assert.match(code, /^[0-9]{6}$/);
  const pending = await store.get(`account_registrations/${key}`);
  assert.equal(pending.code, undefined);
  assert.notEqual(pending.code_hash, createHash('sha256').update(code).digest('hex'));
  assert.equal(created.length, 0);
  const confirm = () => registration.confirm(email, code, '192.0.2.10');
  await assert.rejects(registration.confirm('unknown@example.test', code, '192.0.2.10'), { code: 'REGISTRATION_CODE_INVALID' });
  await assert.rejects(registration.confirm(email, Number(code), '192.0.2.10'), { code: 'REGISTRATION_CODE_INVALID' });

  const confirmations = await Promise.allSettled([confirm(), confirm()]);
  const success = confirmations.filter(result => result.status === 'fulfilled');
  assert.equal(success.length, 1);
  assert.equal(success[0].value.email, 'new@example.test');
  await assert.rejects(registration.complete(code, 'A long test password'), { code: 'REGISTRATION_TICKET_INVALID' });
  await assert.rejects(registration.complete(success[0].value.ticket, 'too short'), { code: 'INVALID_PASSWORD' });
  const results = await Promise.allSettled([registration.complete(success[0].value.ticket, 'A long test password'),
    registration.complete(success[0].value.ticket, 'Another test password')]);
  assert.equal(results.filter(value => value.status === 'fulfilled').length, 1);
  assert.deepEqual(created, [{ email: 'new@example.test', emailVerified: true, password: 'A long test password' }]);

  now += 61000;
  for (let i = 0; i < 12; i++) await registration.request(`test${i}@example.test`, '192.0.2.12');
  await flushMail();
  assert.equal(messages.length, 11);
  const locked = messages[1];
  const wrong = locked.code === '000000' ? '000001' : '000000';
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(registration.confirm(locked.email, wrong, '192.0.2.12'), { code: 'REGISTRATION_CODE_INVALID' });
  }
  await assert.rejects(registration.confirm(locked.email, locked.code, '192.0.2.12'), { code: 'REGISTRATION_CODE_INVALID' });
  now += 60000;
  await registration.request(locked.email, '192.0.2.13');
  await flushMail();
  assert.equal(messages.length, 12);
  assert.ok((await registration.confirm(locked.email, messages.at(-1).code, '192.0.2.13')).ticket);
  now += 10 * 60000;
  const expired = messages[2];
  await assert.rejects(registration.confirm(expired.email, expired.code, '192.0.2.12'), { code: 'REGISTRATION_CODE_INVALID' });
});

test('pairing is single-use and scoped devices, sessions, commands and telemetry belong only to their owner', async () => {
  const store = await new FileStore().init();
  const transport = { connected: true, async close() {}, async publish() {} };
  const now = () => 1794405600000;
  const accounts = { authenticate: async req => ({ uid: req.uid }), auth: {} };
  const runtime = await new AccountRuntime({ store, transport, config, accounts, now }).init();
  const request = (uid, path, method = 'GET', body) => accountRoute(runtime, { uid, url: '/api/v1' + path, method, body, headers: {} },
    { status() { return this; } }, new Set());

  assert.equal((await runtime.ingest('posture/esp32_01/state', state(), {})).ignored, 'DEVICE_UNASSIGNED');
  assert.deepEqual(await request('alice', '/devices'), { items: [] });
  const expired = await issuePairingCode(store, 'esp32_expired', now() - 15 * 60000);
  await assert.rejects(request('alice', '/account/claim', 'POST', { code: expired.code }), { code: 'INVALID_PAIRING_CODE' });
  const { code } = await issuePairingCode(store, 'esp32_01', now());
  const race = await Promise.allSettled(['alice', 'bob'].map(uid => request(uid, '/account/claim', 'POST', { code })));
  assert.deepEqual(race.filter(result => result.status === 'fulfilled').map(result => result.value), [{ device_id: 'esp32_01' }]);
  assert.equal(race.find(result => result.status === 'rejected').reason.code, 'INVALID_PAIRING_CODE');
  const owner = race[0].status === 'fulfilled' ? 'alice' : 'bob';
  const other = owner === 'alice' ? 'bob' : 'alice';
  await assert.rejects(issuePairingCode(store, 'esp32_01', now()), { code: 'DEVICE_LINKED' });
  await runtime.ingest('posture/esp32_01/state', state(), {});
  const command = await request(owner, '/devices/esp32_01/commands', 'POST', { command: 'START', command_id: 'c1' });
  await runtime.ingest('posture/esp32_01/ack', ack(command), {});
  await runtime.ingest('posture/esp32_01/data', clusterData(command), {});
  const sessionPath = `/sessions/${command.payload.session_id}`;
  assert.equal((await request(owner, sessionPath + '/keyframes')).items.length, 1);
  assert.deepEqual(await request(other, '/devices'), { items: [] });
  assert.deepEqual(await request(other, '/sessions'), { items: [], next_cursor: null });
  await assert.rejects(request(other, sessionPath), { code: 'SESSION_NOT_FOUND' });
  await assert.rejects(request(other, '/commands/c1'), { code: 'COMMAND_NOT_FOUND' });
  await assert.rejects(request(other, '/devices/esp32_01/commands', 'POST', { command: 'STOP' }), { code: 'DEVICE_NOT_FOUND' });
  assert.equal(await store.get('sessions'), null);
  assert.ok(await store.get(`users/${owner}/sessions/${command.payload.session_id}/meta`));
  const secondPairing = await issuePairingCode(store, 'esp32_02', now());
  assert.deepEqual(await request(other, '/account/claim', 'POST', { device_id: 'esp32_02', code: secondPairing.code }), { device_id: 'esp32_02' });
  await runtime.ingest('posture/esp32_02/state', state({ device_id: 'esp32_02' }), {});
  const secondCommand = await request(other, '/devices/esp32_02/commands', 'POST', { command: 'START', command_id: 'c1' });
  assert.equal((await request(owner, '/commands/c1')).device_id, 'esp32_01');
  assert.equal((await request(other, '/commands/c1')).device_id, 'esp32_02');
  await assert.rejects(request(owner, `/sessions/${secondCommand.payload.session_id}`), { code: 'SESSION_NOT_FOUND' });
  await runtime.close();
});

test('pairing succeeds after owner commit when notice persistence fails and retries the notice later', async () => {
  const store=await new FileStore().init();
  const errors=[];
  const runtime=await new AccountRuntime({store,transport:{connected:true,async close(){},async publish(){}},config,
    accounts:{authenticate:async req=>({uid:req.uid}),auth:{}},onError:error=>errors.push(error)}).init();
  const center=runtime.notifications.bind(runtime);
  let failing=true;
  runtime.notifications=uid=>{
    const notifications=center(uid),write=notifications.deviceEvent.bind(notifications);
    notifications.deviceEvent=async(...args)=>{
      if(failing)throw new Error('notification store unavailable');
      return write(...args);
    };
    return notifications;
  };
  const {code}=await issuePairingCode(store,'esp32_notice');
  assert.deepEqual(await runtime.claim('alice','esp32_notice',code),{device_id:'esp32_notice'});
  assert.equal(runtime.ownerOf('esp32_notice'),'alice');
  assert.equal((await store.get('device_owners/esp32_notice')).uid,'alice');
  assert.equal(runtime.notificationWriteFailures,1);
  assert.equal(errors.length,1);

  failing=false;
  const result=await runtime.listNotifications('alice');
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].device_id,'esp32_notice');
  assert.equal(runtime.pendingPairNotifications.size,0);
  await runtime.close();
});

test('USB detach releases ownership after confirmation and preserves the previous owner’s sessions', async () => {
  const usbPairing = { deviceId: 'esp32_usb', password: 'test-device-password' };
  const nonce = 'a'.repeat(64);
  const signature = createHmac('sha256', usbPairing.password).update(`SPT_USB_PAIR_V1 ${nonce} ${usbPairing.deviceId}`).digest('hex');
  const proof = `SPT_USB_PAIR_V1 ${usbPairing.deviceId} ${signature}`;
  assert.equal(verifiesUsbProof(proof, usbPairing, nonce), true);
  assert.equal(verifiesUsbProof(proof, usbPairing, 'b'.repeat(64)), false);
  assert.equal(verifiesUsbProof(proof, { ...usbPairing, deviceId: 'other_esp' }, nonce), false);

  const store = await new FileStore().init();
  let now = 10000;
  let port = null;
  const transport = { connected: true, async close() {}, async publish() {} };
  const runtime = await new AccountRuntime({ store, config: { ...config, accounts: { usbPairing } },
    transport, accounts: { authenticate: async req => ({ uid: req.uid }) }, now: () => now,
    probeUsb: async () => port, listUsb: async () => port ? [port] : ['COM15'] }).init();
  const pair = (uid, operator = true) => accountRoute(runtime, {
    uid, operator, url: '/api/v1/account/claim-usb', method: 'POST', headers: {}, body: { device_id: 'other_esp' }
  }, {}, new Set());
  await assert.rejects(pair('alice', false), { code: 'NOT_FOUND' });
  assert.deepEqual(await pair('alice'), { device_id: null });
  assert.equal(await store.get('device_owners'), null);

  port = 'COM10';
  now += 5000;
  assert.deepEqual(await Promise.all([pair('alice'), pair('bob')]), [{ device_id: 'esp32_usb' }, { device_id: null }]);
  assert.deepEqual(await pair('bob'), { device_id: null, linked_elsewhere: true });
  assert.deepEqual(runtime.devices('alice'), ['esp32_usb']);
  assert.deepEqual(runtime.devices('bob'), []);

  const request = (uid, url) => accountRoute(runtime, { uid, url: '/api/v1' + url, method: 'GET', headers: {} }, {}, new Set());
  await runtime.ingest('posture/esp32_usb/state', state({ device_id: 'esp32_usb' }), {});
  const alice = (await runtime.forUser('alice')).service;
  const command = await alice.command('esp32_usb', { command: 'START', command_id: 'usb-session' });
  await runtime.ingest('posture/esp32_usb/ack', ack(command, { device_id: 'esp32_usb' }), {});
  const sessionId = command.payload.session_id;
  assert.equal((await request('alice', `/sessions/${sessionId}`)).meta.status, 'running');

  port = null;
  await runtime.maintainUsbOwnership();
  assert.equal(runtime.ownerOf('esp32_usb'), 'alice');
  port = 'COM10';
  now += 3000;
  await runtime.maintainUsbOwnership();
  assert.equal(runtime.ownerOf('esp32_usb'), 'alice');
  port = null;
  now += 3000;
  await runtime.maintainUsbOwnership();
  assert.equal(runtime.ownerOf('esp32_usb'), 'alice');
  now += 3000;
  await runtime.maintainUsbOwnership();
  assert.equal(await store.get('device_owners/esp32_usb'), null);
  assert.deepEqual(await request('alice', '/devices'), { items: [] });
  assert.equal((await request('alice', '/account/me')).has_history, true);
  assert.equal((await request('bob', '/account/me')).has_history, false);
  await assert.rejects(request('alice', '/devices/esp32_usb'), { code: 'DEVICE_NOT_FOUND' });
  assert.equal((await request('alice', `/sessions/${sessionId}`)).meta.interruption_reason, 'USB_DISCONNECTED');

  port = 'COM11';
  assert.deepEqual(await pair('bob'), { device_id: 'esp32_usb' });
  assert.deepEqual(runtime.devices('bob'), ['esp32_usb']);
  assert.equal((await store.get('device_owners/esp32_usb')).usb_port, 'COM11');
  await assert.rejects(request('bob', `/sessions/${sessionId}`), { code: 'SESSION_NOT_FOUND' });
  await runtime.close();
});

test('continuous real reference telemetry queues one email and simultaneous workers deliver to the verified owner only', async () => {
  const store = await new FileStore().init();
  const sent = [];
  const now = () => 1794405600000;
  const transport = { connected: true, async close() {}, async publish() {} };
  const accounts = { auth: { async getUser(uid) { assert.equal(uid, 'alice'); return { emailVerified: true, email: 'alice@example.test' }; } } };
  const send = async (email, alert) => sent.push({ email, alert });
  const runtime = await new AccountRuntime({ store, transport, config, accounts, send, now }).init();
  const { code } = await issuePairingCode(store, 'esp32_01', now());
  await runtime.claim('alice', 'esp32_01', code);
  const { service, alerts } = await runtime.forUser('alice');
  await alerts.configure({ enabled: true, threshold_deg: 15, hold_seconds: 30, email: 'other@example.test' });
  const cfg = snapshot(true);
  await runtime.ingest('posture/esp32_01/state', state({ config: cfg }), {});
  const command = await service.command('esp32_01', { command: 'START', mode: 'reference', command_id: 'start_ref' });
  await runtime.ingest('posture/esp32_01/ack', ack(command), {});
  const frame = seq => clusterData(command, { reference_rev: cfg.reference_rev, pitch_deg: [52, 22, 12, 5], relative_deg: [30, 10, 7],
    metric_valid: true, curve_valid: false, curve: null, deviation: { metric: 'upper_reference_deviation', value_deg: 20 },
    message_id: `data_${seq}`, sample_seq_first: 1 + seq * 5, sample_seq: 5 + seq * 5, telemetry_seq: seq + 1,
    t_mono_us: 3000000 + seq * 100000, cluster_start_mono_us: 2920000 + seq * 100000, cluster_end_mono_us: 3000000 + seq * 100000 });
  for (let seq = 0; seq <= 355; seq++) {
    const data = frame(seq);
    if (seq === 50) data.sample_gap_before = true;
    await runtime.ingest('posture/esp32_01/data', data, {});
    if (seq === 349) assert.equal(await service.store.get('email_alerts'), null);
  }
  await runtime.ingest('posture/esp32_01/data', frame(355), {});
  const repeatWorker = await new EmailAlerts({ store: service.store, uid: 'alice', lookupUser: accounts.auth.getUser, send, now }).init();
  await Promise.all([alerts.sweep(), repeatWorker.sweep()]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].email, 'alice@example.test');
  const [saved] = Object.values(await service.store.get('email_alerts'));
  assert.equal(saved.status, 'accepted');
  assert.equal(saved.attempts, 1);
  assert.equal(await store.get('users/bob/email_alerts'), null);
  await runtime.close();
});

test('SMTP uncertainty is durable and workers do not retry an ambiguous or interrupted send', async () => {
  const store = scopedStore(await new FileStore().init(), 'users/alice');
  const now = () => 1000000;
  let attempt = 0;
  const alerts = await new EmailAlerts({ store, uid: 'alice', now,
    lookupUser: async () => ({ email: 'alice@example.test', emailVerified: true }),
    send: async () => { attempt++; throw new Error('SMTP acknowledgement lost'); } }).init();
  await alerts.configure({ enabled: true, threshold_deg: 15, hold_seconds: 30 });
  await store.update({ 'email_alerts/first': { status: 'pending', attempts: 0 }, 'email_alerts/second': { status: 'sending', attempts: 1, attempted_at_ms: 1000 } });
  await alerts.sweep(); await alerts.sweep();
  assert.equal(attempt, 1);
  assert.equal((await store.get('email_alerts/first')).status, 'unknown');
  assert.equal((await store.get('email_alerts/second')).status, 'unknown');
});

test('a prolonged device event is stored with one outbox entry before receipt and survives retransmission', async t => {
  const emulator = process.env.SPT_TEST_FIREBASE_EMULATOR_HOST;
  const store = /^(127\.0\.0\.1|localhost):\d+$/.test(emulator || '') ?
    await createStore({ driver: 'firebase', emulator, projectId: 'demo-spt',
      databaseURL: 'https://demo-spt-default-rtdb.firebaseio.com', root: `f07_${randomUUID()}` }) :
    await new FileStore().init();
  const published = [], sent = [];
  const transport = { connected: true, async close() {}, async publish(topic, payload) { published.push({ topic, payload }); } };
  const accounts = { auth: { async getUser() { return { emailVerified: true, email: 'alice@example.test' }; } } };
  const runtime = await new AccountRuntime({ store, transport, config, accounts, send: async mail => sent.push(mail) }).init();
  t.after(() => runtime.close());
  const pairing = await issuePairingCode(store, 'esp32_01');
  await runtime.claim('alice', 'esp32_01', pairing.code);
  const { service, alerts } = await runtime.forUser('alice');
  await alerts.configure({ enabled: true, threshold_deg: 15, hold_seconds: 30 });
  const deviceConfig = { ...snapshot(true), email_events_supported: true };
  await runtime.ingest('posture/esp32_01/state', state({ config: deviceConfig }), {});
  const command = await service.command('esp32_01', { command: 'START', mode: 'reference', command_id: 'start_email' });
  assert.deepEqual(command.payload.email_alert, { threshold_deg: 15, hold_seconds: 30 });
  await runtime.ingest('posture/esp32_01/ack', ack(command), {});

  const base = event(command, { type: 'prolonged', reference_rev: 'r_1', threshold_deg: 15, notification_requested: true,
    started_at_mono_us: 2500000, ended_at_mono_us: 32500000, t_mono_us: 33000000, duration_ms: 30000 });
  const receive = message => runtime.ingest('posture/esp32_01/event', message, {});
  await receive({ ...base, event_id: 'too_short', message_id: 'short', ended_at_mono_us: 32499000, duration_ms: 29999 });
  assert.equal(await service.store.get('email_alerts'), null);

  const save = store.update.bind(store);
  store.update = async updates => {
    if (Object.keys(updates).some(key => key.includes('/email_alerts/'))) throw new Error('storage disconnected');
    return save(updates);
  };
  await assert.rejects(receive(base), { code: 'STORAGE_UNAVAILABLE' });
  assert.equal(await service.store.get(`sessions/${base.session_id}/events/${base.event_id}`), null);
  assert.equal(published.some(({ payload }) => payload.message_id === base.message_id), false);
  store.update = save;
  await receive(base);
  await receive(base);
  await receive({ ...base, event_seq: 2, message_id: 'revision_2' });
  assert.equal(published.filter(({ payload }) => payload.message_id === base.message_id).length, 2);
  await alerts.sweep();
  assert.deepEqual(sent, ['alice@example.test']);
  const items = Object.values(await service.store.get('email_alerts'));
  assert.equal(items.length, 1);
  assert.equal(items[0].event_id, base.event_id);
  assert.equal(items[0].status, 'accepted');
});

test('SMTP safely retries pre-send network failures and temporary rejections, and records hard failures', async () => {
  const store = new FileStore();
  let time = 1000000, attempts = 0;
  const alerts = await new EmailAlerts({ store, uid: 'alice', now: () => time,
    lookupUser: async () => ({ email: 'alice@example.test', emailVerified: true }),
    send: async (email, alert) => {
      if (alert.alert_id === 'refused') throw Object.assign(new Error('recipient refused'), { responseCode: 550 });
      if (alert.alert_id === 'ambiguous') throw Object.assign(new Error('connection lost after DATA'), { code: 'ESOCKET', command: 'CONN' });
      attempts++;
      if (attempts === 1) throw Object.assign(new Error('network offline'), { code: 'ETIMEDOUT', command: 'CONN', timeoutType: 'CONNECT_TIMEOUT' });
      if (attempts === 2) throw Object.assign(new Error('try later'), { responseCode: 451, command: 'DATA' });
    } }).init();
  await alerts.configure({ enabled: true, threshold_deg: 15, hold_seconds: 30 });
  for (const id of ['retry', 'refused', 'ambiguous']) {
    await store.update({ [`email_alerts/${id}`]: { alert_id: id, status: 'pending', attempts: 0 } });
  }
  await alerts.sweep();
  assert.equal((await store.get('email_alerts/refused')).status, 'failed');
  assert.equal((await store.get('email_alerts/ambiguous')).status, 'unknown');
  assert.equal((await store.get('email_alerts/retry')).retry_at_ms, time + 15000);
  await alerts.sweep();
  assert.equal(attempts, 1);
  time += 15000;
  await alerts.sweep();
  assert.equal((await store.get('email_alerts/retry')).retry_at_ms, time + 60000);
  time += 60000;
  await alerts.sweep();
  const retried = await store.get('email_alerts/retry');
  assert.equal(retried.status, 'accepted');
  assert.equal(retried.attempts, 3);
  assert.equal(retried.retry_at_ms, undefined);
});

test('account gateway rejects cross-site POSTs and forwards only the Firebase session cookie', async () => {
  const calls = [];
  const gateway = createAccountGateway('http://127.0.0.1:1880', async (url, options) => {
    calls.push({ url, options });
    return new Response('{"ok":true}', { headers: { 'Set-Cookie': 'spt_session=firebase; HttpOnly' } });
  }, 'operator-token');
  const response = () => ({ headers: {}, set(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.value = value; } });
  const headers = { host: 'spt.test', origin: 'https://spt.test', cookie: 'another=secret; spt_session=jwt.token.sig',
    authorization: 'Bearer internal-token', 'content-type': 'application/json' };
  const login = '/spt/account/api/v1/account/login';
  const rejected = response();
  await gateway({ originalUrl: login, method: 'POST', body: {}, headers: { ...headers, origin: 'https://other.test' } }, rejected);
  assert.equal(rejected.statusCode, 403);
  assert.equal(calls.length, 0);
  const accepted = response();
  await gateway({ originalUrl: login, method: 'POST', body: {}, headers }, accepted);
  assert.equal(accepted.headers['Set-Cookie'], 'spt_session=firebase; HttpOnly');
  assert.deepEqual(calls[0].options.headers, { Cookie: 'spt_session=jwt.token.sig', 'Content-Type': 'application/json' });

  const claimUsb = { originalUrl: '/spt/account/api/v1/account/claim-usb', method: 'POST', body: {},
    headers: { ...headers, host: '127.0.0.1:1881', origin: 'http://127.0.0.1:1881' } };
  const remote = response();
  await gateway({ ...claimUsb, socket: { remoteAddress: '192.168.1.100' } }, remote);
  assert.equal(remote.statusCode, 404);
  const local = response();
  await gateway({ ...claimUsb, socket: { remoteAddress: '127.0.0.1' } }, local);
  assert.equal(local.statusCode, 200);
  assert.equal(calls[1].options.headers.Authorization, 'Bearer operator-token');
});
