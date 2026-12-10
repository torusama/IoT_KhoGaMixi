'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseEnv } = require('node:util');
const { configureDevice } = require('../../backend/scripts/device-setup');
const { removeTestDir } = require('./helpers');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spt-device-setup-'));
  t.after(() => removeTestDir(root));
  fs.mkdirSync(path.join(root, 'backend'));
  fs.mkdirSync(path.join(root, 'hardware/firmware/include'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, '../../hardware/firmware/include/device_config.example.h'), path.join(root, 'hardware/firmware/include/device_config.example.h'));
  fs.writeFileSync(path.join(root, 'backend/.env'), 'NODE_ENV=development\nDEVICE_ID=esp32_01\nDEVICE_MQTT_PASSWORD=device-secret\nMQTT_USERNAME=backend\nMQTT_PASSWORD=backend-secret\nAPI_TOKEN=123456789012345678901234\nSTORE_DRIVER=firebase\nMQTT_URL=mqtt://127.0.0.1:1883\n');
  return { root, host: '192.168.0.73', ssid: 'Test Wi-Fi', password: 'test-password' };
}

test('device setup shares MQTT credentials with firmware and keeps existing backend secrets', t => {
  const options = fixture(t);
  options.ssid = 'Wi-Fi "test"';
  options.password = 'a"b\\c$&1234';
  configureDevice(options);
  const env = parseEnv(fs.readFileSync(path.join(options.root, 'backend/.env'), 'utf8'));
  assert.equal(env.MQTT_URL, 'mqtt://192.168.0.73:1883');
  assert.equal(env.MQTT_LISTEN_HOST, options.host);
  assert.equal(env.STORE_DRIVER, 'file');
  assert.equal(env.MQTT_PASSWORD, 'backend-secret');
  assert.equal(env.API_TOKEN, '123456789012345678901234');
  const header = fs.readFileSync(path.join(options.root, 'hardware/firmware/include/device_config.local.h'), 'utf8');
  for (const [name, value] of Object.entries({ SPT_WIFI_SSID: options.ssid, SPT_WIFI_PASSWORD: options.password,
    SPT_DEVICE_MQTT_PASSWORD: env.DEVICE_MQTT_PASSWORD, SPT_MQTT_HOST: options.host })) {
    assert.equal(JSON.parse(header.match(new RegExp(`^#define ${name} (.+)$`, 'm'))[1]), value);
  }
});

test('rerunning device setup preserves measured geometry and is idempotent', t => {
  const options = fixture(t);
  const file = path.join(options.root, 'hardware/firmware/include/device_config.local.h');
  const example = fs.readFileSync(path.join(options.root, 'hardware/firmware/include/device_config.example.h'), 'utf8');
  fs.writeFileSync(file, example.replace('#define SPT_DISTANCES_MM {0, 0, 0}', '#define SPT_DISTANCES_MM {71, 82, 93}'));
  configureDevice({ ...options, password: 'a"b\\c' });
  const first = fs.readFileSync(file, 'utf8');
  const envBefore = fs.readFileSync(path.join(options.root, 'backend/.env'), 'utf8');
  configureDevice({ ...options, password: undefined, reuseWifi: true });
  assert.throws(() => configureDevice({ ...options, ssid: 'Different Wi-Fi', reuseWifi: true }), /No saved credentials/);
  assert.equal(fs.readFileSync(file, 'utf8'), first);
  assert.equal(fs.readFileSync(path.join(options.root, 'backend/.env'), 'utf8'), envBefore);
  assert.match(first, /#define SPT_DISTANCES_MM \{71, 82, 93\}/);
});

test('an IP change reuses the saved password only for the same Wi-Fi', t => {
  const { password, ...options } = fixture(t);
  const savedPassword = `${password}"\\`;
  configureDevice({ ...options, password: savedPassword });
  const headerFile = path.join(options.root, 'hardware/firmware/include/device_config.local.h');
  const envFile = path.join(options.root, 'backend/.env');
  const newHost = '192.168.0.92';
  configureDevice({ ...options, host: newHost });
  const header = fs.readFileSync(headerFile, 'utf8');
  const env = fs.readFileSync(envFile, 'utf8');
  assert.equal(JSON.parse(header.match(/^#define SPT_WIFI_PASSWORD (.+)$/m)[1]), savedPassword);
  assert.equal(JSON.parse(header.match(/^#define SPT_MQTT_HOST (.+)$/m)[1]), newHost);
  assert.equal(parseEnv(env).MQTT_LISTEN_HOST, newHost);

  assert.throws(() => configureDevice({ ...options, ssid: 'Different Wi-Fi' }), { code: 'WIFI_PASSWORD_REQUIRED' });
  assert.equal(fs.readFileSync(headerFile, 'utf8'), header);
  assert.equal(fs.readFileSync(envFile, 'utf8'), env);
});

test('invalid broker or TLS configuration is rejected before changing files', t => {
  const options = fixture(t);
  const envFile = path.join(options.root, 'backend/.env');
  const before = fs.readFileSync(envFile, 'utf8');
  assert.throws(() => configureDevice({ ...options, host: '127.0.0.1' }), /LAN IPv4/);
  const file = path.join(options.root, 'hardware/firmware/include/device_config.local.h');
  fs.writeFileSync(file, '#pragma once\n#define SPT_MQTT_CA_CERT "existing TLS CA"\n');
  assert.throws(() => configureDevice(options), /uses TLS/);
  assert.equal(fs.readFileSync(envFile, 'utf8'), before);
  assert.match(fs.readFileSync(file, 'utf8'), /existing TLS CA/);
});

test('device setup preserves Firebase persistence with account mode enabled', t => {
  const options = fixture(t);
  const envFile = path.join(options.root, 'backend/.env');
  fs.appendFileSync(envFile, 'ACCOUNT_ENABLED=true\n');
  const result = configureDevice(options);
  assert.equal(result.storeDriver, 'firebase');
  assert.equal(parseEnv(fs.readFileSync(envFile, 'utf8')).STORE_DRIVER, 'firebase');
});
