'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { FileStore } = require('../../backend/integrations/firebase/store');

test('file store preserves committed data when a multi-path update fails', async () => {
  const store = await new FileStore().init();
  await store.update({ 'devices/a/state': { value: 1 }, 'sessions/a/value': 2 });
  const before = await store.get('devices');
  await assert.rejects(store.update({ 'devices/a/state': { value: 3 }, 'invalid path/value': 4 }));
  assert.deepEqual(await store.get('devices'), before);
  await store.update({ 'devices/a/state': { value: 5 }, 'devices/a/other': 6 });
  assert.deepEqual(await store.get('devices/a'), { state: { value: 5 }, other: 6 });
  assert.equal(await store.get('sessions/a/value'), 2);
  await store.transaction('devices/a/state', v => ({ value: v.value + 1 }));
  assert.deepEqual(await store.get('devices/a/state'), { value: 6 });
});

test('file journal preserves legacy history and recovers an incomplete tail', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-journal-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'store.json');
  const baseline = JSON.stringify({ sessions: { old: { meta: { status: 'saved' } } } });
  await fs.writeFile(file, baseline);
  let store = await new FileStore(file).init();
  await store.update({ 'sessions/new/meta': { status: 'running' }, 'devices/a/count': 1 });
  await store.transaction('devices/a/count', n => n + 1);
  await store.close();
  assert.equal(await fs.readFile(file, 'utf8'), baseline);
  await fs.appendFile(file + '.journal', '{"incomplete":');
  store = await new FileStore(file).init();
  assert.equal(await store.get('sessions/old/meta/status'), 'saved');
  assert.equal(await store.get('devices/a/count'), 2);
  await store.update({ 'sessions/new/meta/status': 'stopped' });
  await store.close();
  store = await new FileStore(file).init();
  assert.equal(await store.get('sessions/new/meta/status'), 'stopped');
});

test('file journal rejects damaged complete records', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-journal-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'store.json');
  const store = await new FileStore(file).init();
  await store.update({ 'devices/a/value': 1 });
  await fs.appendFile(file + '.journal', '{"version":1,"payload":"{}","sha256":"bad"}\n');
  await assert.rejects(new FileStore(file).init(), /Invalid file store journal record/);
});
