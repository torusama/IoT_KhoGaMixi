'use strict';
const { spawnSync } = require('node:child_process');
const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const emulator = /^(127\.0\.0\.1|localhost):\d+$/;
if (!emulator.test(host || '') || !emulator.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')) throw new Error('Run with the local Firebase Auth and Database emulators');
const result = spawnSync(process.execPath, ['--test', '../tests/backend/integration.test.js',
  '../tests/backend/accounts-emulator.test.js', '../tests/backend/accounts.test.js'], {
  stdio: 'inherit', windowsHide: true, env: { ...process.env, SPT_TEST_FIREBASE_EMULATOR_HOST: host }
});
process.exitCode = result.status ?? 1;
