'use strict';
const { execFile } = require('node:child_process');
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const script = path.join(__dirname, 'probe-esp32.ps1');
const protocol = 'SPT_USB_PAIR_V1';

function verifiesUsbProof(response, { deviceId, password }, nonce) {
  const match = /^SPT_USB_PAIR_V1 ([A-Za-z0-9_-]{1,64}) ([a-f0-9]{64})$/.exec(response.trim());
  if (!match || match[1] !== deviceId) return false;
  const expected = createHmac('sha256', password).update(`${protocol} ${nonce} ${deviceId}`).digest();
  return timingSafeEqual(Buffer.from(match[2], 'hex'), expected);
}

async function probeUsbDevice(device) {
  const nonce = randomBytes(32).toString('hex');
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script, '-Nonce', nonce],
    { windowsHide: true, timeout: 8500, maxBuffer: 4096 });
  return stdout.split(/\r?\n/).some(line => verifiesUsbProof(line, device, nonce));
}

module.exports = { probeUsbDevice, verifiesUsbProof };
