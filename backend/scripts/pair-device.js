'use strict';
const { loadConfig } = require('../config/runtime');
const { createStore } = require('../integrations/firebase/store');
const { issuePairingCode } = require('../logic/account-runtime');

async function main() {
  const [deviceId] = process.argv.slice(2);
  if (!deviceId) throw new Error('Usage: npm run account:pair -- <device_id>');
  const config = loadConfig();
  if (!config.accounts) throw new Error('Set ACCOUNT_ENABLED=true and configure Firebase first');
  const store = await createStore(config.store);
  try {
    const { code, expiresAt } = await issuePairingCode(store, deviceId);
    console.log(`${deviceId}: ${code} (expires at ${new Date(expiresAt).toISOString()})`);
  } finally { await store.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
