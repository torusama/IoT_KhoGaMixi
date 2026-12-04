'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { FirebaseStore } = require('../../backend/integrations/firebase/store');
const { issuePairingCode } = require('../../backend/logic/account-runtime');
const { removeTestDir } = require('./helpers');

const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const dbHost = process.env.SPT_TEST_FIREBASE_EMULATOR_HOST;
const loopback = /^(127\.0\.0\.1|localhost):\d+$/;
const projectId = 'demo-spt';
const repository = path.resolve(__dirname, '../..');

async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startRed(t, directory, userDir, env, ready) {
  const child = spawn(process.execPath, ['node_modules/node-red/red.js', '--userDir', userDir, '--settings',
    directory.endsWith('backend') ? 'node-red/settings.js' : 'settings.js'], {
    cwd: directory, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', data => { logs = (logs + data).slice(-4000); });
  child.stderr.on('data', data => { logs = (logs + data).slice(-4000); });
  t.after(async () => { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; } });
  for (let attempt = 0; attempt < 120 && child.exitCode === null; attempt++) {
    try { if (await ready()) return; } catch { /* Startup may not have opened the port yet. */ }
    await delay(250);
  }
  throw new Error('Node-RED account test failed to start:\n' + logs);
}

test('Firebase emulators verify login, cookie, one-use pairing and cross-account data protection', {
  skip: !loopback.test(authHost || '') || !loopback.test(dbHost || ''), timeout: 85000
}, async t => {
  const suffix = randomUUID().replaceAll('-', '');
  const root = `spt_accounts_${suffix}`;
  const databaseURL = `https://${projectId}-default-rtdb.firebaseio.com`;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-accounts-'));
  const firebase = await new FirebaseStore({ driver: 'firebase', projectId, databaseURL, root, emulator: dbHost }).init();
  t.after(async () => { await firebase.wait(firebase.root.remove()); await firebase.close(); });
  const deviceId = 'esp32_test';
  const backendPort = await freePort(); const dashboardPort = await freePort();
  const backendOrigin = `http://127.0.0.1:${backendPort}`;
  const origin = `http://127.0.0.1:${dashboardPort}`;
  const operatorToken = randomBytes(24).toString('hex');
  const env = { ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(backendPort), ENABLE_EDITOR: 'false',
    ACCOUNT_ENABLED: 'true', ACCOUNT_COOKIE_SECURE: 'false', FIREBASE_WEB_API_KEY: 'demo-spt', FIREBASE_PROJECT_ID: projectId,
    FIREBASE_DATABASE_URL: databaseURL, FIREBASE_ROOT: root, FIREBASE_DATABASE_EMULATOR_HOST: dbHost, FIREBASE_AUTH_EMULATOR_HOST: authHost,
    API_TOKEN: operatorToken, STORE_DRIVER: 'firebase', SMTP_HOST: '', MQTT_URL: 'mqtt://127.0.0.1:1', MQTT_CA_FILE: '' };
  await startRed(t, path.join(repository, 'backend'), path.join(directory, 'backend'), env,
    async () => (await fetch(backendOrigin + '/api/v1/health', { headers: { Authorization: `Bearer ${operatorToken}` } })).ok);
  await startRed(t, path.join(repository, 'frontend/dashboard'), path.join(directory, 'dashboard'), {
    ...env, SPT_PORT: String(dashboardPort), SPT_MODE: 'connected', SPT_BACKEND_URL: backendOrigin, SPT_DEV_RELOAD: '0'
  }, async () => (await fetch(origin + '/spt/dashboard')).ok);
  t.after(() => removeTestDir(directory));
  const request = (route, body, cookie, extra = {}) => fetch(`${origin}/spt/account/api/v1${route}`, {
    method: body === undefined ? 'GET' : 'POST', headers: { ...extra, ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000)
  });
  const pendingLink = async email => {
    const hash = value => createHash('sha256').update(value).digest('hex');
    const key = hash(email);
    const secret = randomBytes(32).toString('base64url');
    await firebase.update({ [`account_registrations/${key}`]: {
      email, link_hash: hash(secret), requested_at_ms: Date.now(), link_expires_ms: Date.now() + 60000
    } });
    return `${key}.${secret}`;
  };
  async function user(name) {
    const credentials = { email: `${name}-${suffix}@example.test`, password: 'Test-password-2026!' };
    assert.equal((await request('/account/login', credentials)).status, 401);
    const token = await pendingLink(credentials.email);
    assert.equal((await fetch(origin + '/spt/dashboard#registration=' + token)).status, 200);
    const confirmation = await request('/account/registration-confirm', { token });
    assert.equal(confirmation.status, 200);
    const { ticket } = await confirmation.json();
    assert.equal((await request('/account/registration-confirm', { token })).status, 400);
    assert.equal((await request('/account/registration-complete', { ticket, password: credentials.password })).status, 200);
    const login = await request('/account/login', credentials);
    assert.equal(login.status, 200);
    const header = login.headers.get('set-cookie');
    assert.match(header, /HttpOnly; SameSite=Strict/);
    const cookie = header.split(';')[0];
    const profile = await (await request('/account/me', undefined, cookie)).json();
    assert.equal(profile.email, credentials.email);
    assert.deepEqual(profile.devices, []);
    return { cookie, credentials, profile };
  }
  const alice = await user('alice'); const bob = await user('bob');
  // Codes can be generated by the operator while Node-RED is already running.
  const pairing = await issuePairingCode(firebase, deviceId);
  assert.equal((await request('/account/reset', { email: alice.credentials.email })).status, 200);
  const codes = await (await fetch(`http://${authHost}/emulator/v1/projects/${projectId}/oobCodes`)).json();
  assert.ok(codes.oobCodes.some(item => item.email === alice.credentials.email && item.requestType === 'PASSWORD_RESET'));
  assert.equal((await request('/sessions')).status, 401);
  assert.equal((await request('/sessions', undefined, bob.cookie, { 'X-SPT-Account': alice.profile.uid })).status, 401);
  assert.equal((await request('/account/claim', { device_id: deviceId, code: pairing.code }, alice.cookie)).status, 200);
  assert.equal((await request('/account/claim', { device_id: deviceId, code: pairing.code }, bob.cookie)).status, 409);
  assert.deepEqual((await (await request('/account/me', undefined, alice.cookie)).json()).devices, [deviceId]);
  await firebase.update({ [`users/${alice.profile.uid}/sessions/session_alice/meta`]: { session_id: 'session_alice', device_id: deviceId },
    [`users/${alice.profile.uid}/email_alerts/alert_a`]: { alert_id: 'alert_a', status: 'accepted', created_at_ms: Date.now() } });
  assert.equal((await request('/sessions/session_alice', undefined, alice.cookie)).status, 200);
  assert.equal((await request('/sessions/session_alice', undefined, bob.cookie)).status, 404);
  assert.equal((await (await request('/account/alerts', undefined, alice.cookie)).json()).items.length, 1);
  assert.deepEqual(await (await request('/account/alerts', undefined, bob.cookie)).json(), { items: [] });
  assert.equal((await fetch(origin + '/spt/analytics/report')).status, 403);
  assert.equal((await fetch(backendOrigin + '/api/v1/sessions', { headers: { Authorization: `Bearer ${operatorToken}` } })).status, 401);
  const logout = await request('/account/logout', {}, alice.cookie);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  if (process.env.SPT_TEST_ACCOUNT_BROWSER === '1') {
    const enrollmentEmail = `enroll-${suffix}@example.test`;
    const browser = spawn(process.execPath, ['tests/frontend/dashboard-browser.js'], { cwd: repository, windowsHide: true, stdio: 'inherit', env: {
      ...process.env, SPT_DASHBOARD_ORIGIN: origin, SPT_DASHBOARD_MODE: 'account', SPT_TEST_ACCOUNT_EMAIL: alice.credentials.email,
      SPT_TEST_ACCOUNT_PASSWORD: alice.credentials.password, SPT_TEST_ACCOUNT_DEVICE: deviceId,
      SPT_TEST_REGISTRATION_EMAIL: enrollmentEmail, SPT_TEST_REGISTRATION_TOKEN: await pendingLink(enrollmentEmail)
    } });
    assert.equal((await once(browser, 'exit'))[0], 0);
  }
});
