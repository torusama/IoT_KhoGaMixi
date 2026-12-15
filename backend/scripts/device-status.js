'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseEnv } = require('node:util');

async function deviceStatus({ waitMs = 0, waitReadyMs = 0 } = {}) {
  const env = parseEnv(fs.readFileSync(path.resolve(__dirname, '../.env'), 'utf8'));
  const id = env.DEVICE_ID || 'esp32_01';
  const base = `http://127.0.0.1:${env.PORT || 1880}/api/v1`;
  const get = async route => {
    const response = await fetch(base + route, { headers: { Authorization: `Bearer ${env.API_TOKEN}` }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Backend ${route}: HTTP ${response.status}`);
    return response.json();
  };
  const readyDeadline = Date.now() + waitReadyMs;
  let health;
  do {
    health = await get('/health');
    if ((health.ready && health.mqtt_connected) || Date.now() >= readyDeadline) break;
    await delay(1000);
  } while (true);
  console.log(`Backend: ready=${health.ready}, MQTT connected=${health.mqtt_connected}, storage=${health.storage}`);
  if (!health.ready || !health.mqtt_connected) throw new Error('Backend/MQTT is not ready. Check .runtime/services logs.');
  const deadline = Date.now() + waitMs;
  let device;
  do {
    if (health.account_mode) {
      const deviceHealth = await get(`/health?device_id=${encodeURIComponent(id)}`);
      if (!deviceHealth.ready || !deviceHealth.mqtt_connected) throw new Error('Backend/MQTT is not ready for this device. Check .runtime/services logs.');
      const scoped = deviceHealth.device;
      if (!scoped.linked) {
        console.log(`Device ${id}: link this device to an account in the dashboard after setup.`);
        return { online: false, simulated: false, needsPairing: true };
      }
      device = { connection: scoped.connection, state: { simulated: scoped.simulated } };
    } else device = (await get('/devices')).items.find(value => value.device_id === id);
    if (device?.connection === 'online' && device.state?.simulated !== true) break;
    if (Date.now() >= deadline) break;
    await delay(1000);
  } while (true);
  const online = device?.connection === 'online';
  if (!online) {
    console.log(`ESP32 ${id}: OFFLINE. Tracking cannot start until the board sends a fresh MQTT heartbeat.`);
    console.log('Run .\\setup-device.ps1 in Administrator PowerShell to configure Wi-Fi/MQTT, driver, firewall and upload firmware.');
  } else if (device.state.simulated === true) {
    console.log(`Device ${id}: SIMULATOR online. Physical ESP32 has not been verified.`);
  } else {
    const qualities = device.state.idle_sample?.sensor_quality;
    console.log(`ESP32 ${id}: ONLINE (physical firmware). Sensors: ${qualities?.join(', ') || 'no idle sample yet'}`);
    if (qualities && !qualities.includes('OK')) console.log('MQTT works, but no sensor is ready. Check power/GND, GPIO21/22 and the I2C wiring.');
  }
  return { online, simulated: device?.state?.simulated === true };
}
if (require.main === module) {
  deviceStatus({ waitMs: process.argv.includes('--wait') ? 45000 : 0,
    waitReadyMs: process.argv.includes('--wait-ready') ? 30000 : 0 })
    .then(result => { if (process.argv.includes('--wait') && !result.needsPairing && (!result.online || result.simulated)) process.exitCode = 2; })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { deviceStatus };
