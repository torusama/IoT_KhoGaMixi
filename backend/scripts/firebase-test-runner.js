'use strict';
const { execFileSync, spawnSync } = require('node:child_process');
const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const emulator = /^(127\.0\.0\.1|localhost):\d+$/;
if (!emulator.test(host || '') || !emulator.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')) throw new Error('Run with the local Firebase Auth and Database emulators');
// The account test starts Node-RED directly, bypassing the dashboard launcher.
execFileSync(process.execPath, [require.resolve('../../frontend/dashboard/build-flow')], {
  stdio: 'inherit', windowsHide: true
});
// Both integration suites start Node-RED and share the same local emulators.
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '../tests/backend/integration.test.js',
  '../tests/backend/accounts-emulator.test.js', '../tests/backend/accounts.test.js'], {
  stdio: 'inherit', windowsHide: true, env: { ...process.env, SPT_TEST_FIREBASE_EMULATOR_HOST: host }
});
process.exitCode = result.status ?? 1;
