'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FileStore, scopedStore } = require('../../backend/integrations/firebase/store');
const { AccountRuntime, issuePairingCode } = require('../../backend/logic/account-runtime');
const { EmailAlerts } = require('../../backend/integrations/email/alerts');
const { accountRoute } = require('../../backend/node-red/api');
const { createAccountGateway } = require('../../frontend/dashboard/account-gateway');
const { config, state, ack, clusterData, snapshot } = require('./helpers');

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
  const { code } = await issuePairingCode(store, 'esp32_01', now());
  const race = await Promise.allSettled(['alice', 'bob'].map(uid => request(uid, '/account/claim', 'POST', { device_id: 'esp32_01', code })));
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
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
  await runtime.claim(other, 'esp32_02', secondPairing.code);
  await runtime.ingest('posture/esp32_02/state', state({ device_id: 'esp32_02' }), {});
  const secondCommand = await request(other, '/devices/esp32_02/commands', 'POST', { command: 'START', command_id: 'c1' });
  assert.equal((await request(owner, '/commands/c1')).device_id, 'esp32_01');
  assert.equal((await request(other, '/commands/c1')).device_id, 'esp32_02');
  await assert.rejects(request(owner, `/sessions/${secondCommand.payload.session_id}`), { code: 'SESSION_NOT_FOUND' });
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

test('account gateway rejects cross-site POSTs and forwards only the Firebase session cookie', async () => {
  const calls = [];
  const gateway = createAccountGateway('http://127.0.0.1:1880', async (url, options) => {
    calls.push({ url, options });
    return new Response('{"ok":true}', { headers: { 'Set-Cookie': 'spt_session=firebase; HttpOnly' } });
  });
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
});
