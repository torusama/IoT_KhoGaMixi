'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { parseEnv } = require('node:util');

const ROOT = path.resolve(__dirname, '../..');
const WIFI_PASSWORD_REQUIRED = 'WIFI_PASSWORD_REQUIRED';

function configString(header, key) {
  const pattern = new RegExp(String.raw`^[ \t]*#define[ \t]+${key}[ \t]+("(?:[^"\\\r\n]|\\.)*")[ \t]*(?://[^\r\n]*)?\r?$`, 'm');
  const match = header.match(pattern);
  if (!match) return undefined;
  try { return JSON.parse(match[1]); }
  catch { return undefined; }
}

function configureDevice({ root = ROOT, host, ssid, password, reuseWifi = false }) {
  if (!net.isIPv4(host) || host.startsWith('127.') || host === '0.0.0.0') throw new Error('Use the computer LAN IPv4 for the broker.');
  if (typeof ssid !== 'string' || !ssid || Buffer.byteLength(ssid) > 32) throw new Error('Enter a valid Wi-Fi SSID.');
  if (password !== undefined && (typeof password !== 'string' || password.includes('\0'))) throw new Error('Enter the Wi-Fi password.');
  const envFile = path.join(root, 'backend/.env');
  let body = fs.readFileSync(envFile, 'utf8');
  const env = parseEnv(body);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(env.DEVICE_ID || '') || ['constructor', 'prototype'].includes(env.DEVICE_ID)) throw new Error('Invalid DEVICE_ID in backend/.env.');
  if (!env.DEVICE_MQTT_PASSWORD || !env.MQTT_USERNAME || !env.MQTT_PASSWORD) throw new Error('Run npm run configure in backend first.');
  if (env.MQTT_USERNAME === env.DEVICE_ID) throw new Error('Backend and ESP32 need distinct MQTT usernames.');
  if ((env.API_TOKEN || '').length < 24) throw new Error('API_TOKEN must have at least 24 characters.');
  if (env.NODE_ENV === 'production') throw new Error('This setup is for local development; production needs TLS and Firebase.');
  const include = path.join(root, 'hardware/firmware/include');
  const headerFile = path.join(include, 'device_config.local.h');
  let header = fs.readFileSync(fs.existsSync(headerFile) ? headerFile : path.join(include, 'device_config.example.h'), 'utf8');
  if (/^\s*#define\s+SPT_MQTT_CA_CERT\b/m.test(header)) throw new Error('Existing firmware uses TLS. Review that configuration before switching to the local broker.');
  if (reuseWifi || password === undefined) {
    const savedPassword = configString(header, 'SPT_WIFI_SSID') === ssid ? configString(header, 'SPT_WIFI_PASSWORD') : undefined;
    if (typeof savedPassword !== 'string' || savedPassword.includes('\0')) {
      if (reuseWifi) throw new Error('No saved credentials for this Wi-Fi. Run setup without -ReuseWifi.');
      throw Object.assign(new Error('A password entry is needed for this Wi-Fi.'), { code: WIFI_PASSWORD_REQUIRED });
    }
    password = savedPassword;
  }
  for (const [key, value] of Object.entries({ SPT_WIFI_SSID: ssid, SPT_WIFI_PASSWORD: password, SPT_MQTT_HOST: host,
    SPT_MQTT_PORT: 1883, SPT_DEVICE_ID: env.DEVICE_ID, SPT_DEVICE_MQTT_PASSWORD: env.DEVICE_MQTT_PASSWORD })) {
    const line = `#define ${key} ${JSON.stringify(value)}`;
    const pattern = new RegExp(`^\\s*#define[ \\t]+${key}[^\\r\\n]*`, 'm');
    header = pattern.test(header) ? header.replace(pattern, () => line) : `${header}\n${line}\n`;
  }
  for (const [key, value] of Object.entries({ MQTT_URL: `mqtt://${host}:1883`, MQTT_LISTEN_HOST: host,
    MQTT_LISTEN_PORT: '1883', MQTT_PUBLISHED_HOST: host, ...(env.ACCOUNT_ENABLED === 'true' ? {} : { STORE_DRIVER: 'file' }) })) {
    const pattern = new RegExp(`^${key}=[^\\r\\n]*`, 'm');
    body = pattern.test(body) ? body.replace(pattern, () => `${key}=${value}`) : `${body}\n${key}=${value}\n`;
  }
  fs.writeFileSync(headerFile, header, { mode: 0o600 });
  fs.writeFileSync(envFile, body, { mode: 0o600 });
  return { deviceId: env.DEVICE_ID, host, ssid, storeDriver: parseEnv(body).STORE_DRIVER || 'file' };
}
if (require.main === module) {
  try {
    const result = configureDevice(JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '')));
    console.log(`Configured ${result.deviceId}: broker ${result.host}:1883, Wi-Fi ${result.ssid}, storage ${result.storeDriver}. Passwords were not printed.`);
  } catch (error) {
    if (error.code === WIFI_PASSWORD_REQUIRED) {
      console.log(error.message);
      process.exitCode = 2;
    } else {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
module.exports = { configureDevice };
