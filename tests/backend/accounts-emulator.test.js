'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { FirebaseStore } = require('../../backend/integrations/firebase/store');
const { AccountRegistration } = require('../../backend/integrations/firebase/registration');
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

async function startRed(t, directory, userDir, env, ready, preload) {
  const child = spawn(process.execPath, [...(preload ? ['--require', preload] : []), 'node_modules/node-red/red.js', '--userDir', userDir, '--settings',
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
  const browserEnabled = process.env.SPT_TEST_ACCOUNT_BROWSER === '1';
  const usbDevice = browserEnabled && process.platform === 'win32' ? 'esp32_usb_test' : '';
  const preload = usbDevice ? path.join(directory, 'mock-usb.js') : undefined;
  const usbConnection = usbDevice ? path.join(directory, 'usb-connected') : '';
  if (preload) {
    const modulePath = path.join(repository, 'backend/integrations/usb/pair-device.js');
    await fs.writeFile(usbConnection, '');
    await fs.writeFile(preload, `
      const fs = require('node:fs');
      const usb = require(${JSON.stringify(modulePath)});
      const connected = () => fs.existsSync(${JSON.stringify(usbConnection)});
      let probes = 0;
      usb.listUsbPorts = async () => connected() ? ['COM10'] : [];
      usb.probeUsbDevice = async () => ++probes > 1 && connected() ? 'COM10' : null;
    `);
  }
  const env = { ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(backendPort), ENABLE_EDITOR: 'false',
    ACCOUNT_ENABLED: 'true', ACCOUNT_COOKIE_SECURE: 'false', FIREBASE_WEB_API_KEY: 'demo-spt', FIREBASE_PROJECT_ID: projectId,
    FIREBASE_DATABASE_URL: databaseURL, FIREBASE_ROOT: root, FIREBASE_DATABASE_EMULATOR_HOST: dbHost, FIREBASE_AUTH_EMULATOR_HOST: authHost,
    SPT_USB_PAIRING: usbDevice ? '1' : '0', DEVICE_ID: usbDevice || deviceId, DEVICE_MQTT_PASSWORD: 'test-device-password',
    API_TOKEN: operatorToken, STORE_DRIVER: 'firebase', SMTP_HOST: '', MQTT_URL: 'mqtt://127.0.0.1:1', MQTT_CA_FILE: '' };
  await startRed(t, path.join(repository, 'backend'), path.join(directory, 'backend'), env,
    async () => (await fetch(backendOrigin + '/api/v1/health', { headers: { Authorization: `Bearer ${operatorToken}` } })).ok, preload);
  await startRed(t, path.join(repository, 'frontend/dashboard'), path.join(directory, 'dashboard'), {
    ...env, SPT_PORT: String(dashboardPort), SPT_MODE: 'connected', SPT_BACKEND_URL: backendOrigin, SPT_DEV_RELOAD: '0'
  }, async () => (await fetch(origin + '/spt/dashboard')).ok);
  t.after(() => removeTestDir(directory));
  const request = (route, body, cookie, extra = {}) => fetch(`${origin}/spt/account/api/v1${route}`, {
    method: body === undefined ? 'GET' : 'POST', headers: { ...extra, ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000)
  });
  const mailbox = new Map();
  const registration = new AccountRegistration({
    store: firebase, codeKey: operatorToken, send: async (email, code) => mailbox.set(email, code),
    auth: { async getUserByEmail() { throw Object.assign(new Error('New test address'), { code: 'auth/user-not-found' }); } }
  });
  const pendingCode = async email => {
    await registration.request(email, '192.0.2.10');
    for (let attempt = 0; !mailbox.has(email) && attempt < 40; attempt++) await delay(50);
    assert.ok(mailbox.has(email), 'Registration code did not reach the test mailbox');
    return mailbox.get(email);
  };
  async function user(name) {
    const credentials = { email: `${name}-${suffix}@example.test`, password: 'Test-password-2026!' };
    assert.equal((await request('/account/login', credentials)).status, 401);
    const code = await pendingCode(credentials.email);
    const confirmation = await request('/account/registration-confirm', { email: credentials.email, code });
    assert.equal(confirmation.status, 200);
    const { ticket } = await confirmation.json();
    assert.equal((await request('/account/registration-confirm', { email: credentials.email, code })).status, 400);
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
  const claim = await request('/account/claim', { code: pairing.code }, alice.cookie);
  assert.equal(claim.status, 200);
  assert.deepEqual(await claim.json(), { device_id: deviceId });
  assert.equal((await request('/account/claim', { code: pairing.code }, bob.cookie)).status, 409);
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
  if (browserEnabled) {
    const enrollmentEmail = `enroll-${suffix}@example.test`;
    const secondDeviceId = 'esp32_browser';
    const secondPairing = usbDevice ? null : await issuePairingCode(firebase, secondDeviceId);
    const browser = spawn(process.execPath, ['tests/frontend/dashboard-browser.js'], { cwd: repository, windowsHide: true, stdio: 'inherit', env: {
      ...process.env, SPT_DASHBOARD_ORIGIN: origin, SPT_DASHBOARD_MODE: 'account', SPT_TEST_ACCOUNT_EMAIL: alice.credentials.email,
      SPT_TEST_ACCOUNT_PASSWORD: alice.credentials.password, SPT_TEST_ACCOUNT_DEVICE: deviceId,
      SPT_TEST_USB_DEVICE: usbDevice, SPT_TEST_USB_CONNECTION: usbConnection,
      SPT_TEST_PAIRING_CODE: secondPairing?.code || '', SPT_TEST_PAIRING_DEVICE: secondDeviceId,
      SPT_TEST_REGISTRATION_EMAIL: enrollmentEmail, SPT_TEST_REGISTRATION_CODE: await pendingCode(enrollmentEmail)
    } });
    assert.equal((await once(browser, 'exit'))[0], 0);
    if (usbDevice) {
      assert.equal(await firebase.get(`device_owners/${usbDevice}`), null);
      assert.equal((await request(`/devices/${usbDevice}`, undefined, alice.cookie)).status, 404);
      assert.equal((await request('/sessions/session_alice', undefined, alice.cookie)).status, 200);
      await fs.writeFile(usbConnection, '');
      const newClaim = await request('/account/claim-usb', {}, bob.cookie);
      assert.deepEqual(await newClaim.json(), { device_id: usbDevice });
      assert.equal((await firebase.get(`device_owners/${usbDevice}`)).uid, bob.profile.uid);
      assert.equal((await request('/sessions/session_alice', undefined, bob.cookie)).status, 404);
    }
  }
});
