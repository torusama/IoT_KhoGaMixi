'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { ROOT } = require('../../config/runtime');
const { withTimeout } = require('../../logic/timeout');

const clone = value => value === undefined ? null : structuredClone(value);
// RTDB removes JSON null/empty collections. Preserve them inside records so API and
// wire values round-trip identically to the file adapter. This key is reserved.
const TYPE_KEY = '__spt_type__';
function encode(value) {
  if (value === null) return { [TYPE_KEY]: 'null' };
  if (Array.isArray(value)) return value.length ? value.map(encode) : { [TYPE_KEY]: 'array' };
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, TYPE_KEY)) throw new Error('Reserved persistence key');
    return Object.keys(value).length ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)])) : { [TYPE_KEY]: 'object' };
  }
  if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) throw new Error('Storage requires JSON values');
  return value;
}
function decode(value) {
  if (!value || typeof value !== 'object') return value;
  if (value[TYPE_KEY] === 'null') return null;
  if (value[TYPE_KEY] === 'array') return [];
  if (value[TYPE_KEY] === 'object') return {};
  if (Array.isArray(value)) return value.map(decode);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v)]));
}
function parts(key) {
  const keys = key.split('/').filter(Boolean);
  if (keys.some(k => !/^[A-Za-z0-9_-]+$/.test(k) || ['__proto__', 'constructor', 'prototype'].includes(k))) throw new Error('Invalid storage path');
  return keys;
}
function read(root, key) { return parts(key).reduce((value, part) => value != null && Object.hasOwn(value, part) ? value[part] : null, root) ?? null; }
// Copy only modified paths so a failed commit cannot mutate the published snapshot.
function write(root, key, value, owned) {
  const keys = parts(key);
  if (!keys.length) throw new Error('Root replacement is forbidden');
  let parent = root;
  for (const keyPart of keys.slice(0, -1)) {
    if (!Object.hasOwn(parent, keyPart)) {
      parent[keyPart] = {};
      owned.add(parent[keyPart]);
    } else if (parent[keyPart] && typeof parent[keyPart] === 'object' && !owned.has(parent[keyPart])) {
      parent[keyPart] = Array.isArray(parent[keyPart]) ? parent[keyPart].slice() : { ...parent[keyPart] };
      owned.add(parent[keyPart]);
    }
    parent = parent[keyPart];
  }
  if (value === null) delete parent[keys.at(-1)]; else parent[keys.at(-1)] = clone(value);
}
class FileStore {
  constructor(file) { this.file = file; this.data = {}; this.tail = Promise.resolve(); this.kind = 'file'; this.failed = false; }
  async init() {
    if (!this.file) return this;
    let baseline = false;
    try { this.data = JSON.parse(await fs.readFile(this.file, 'utf8')); baseline = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const journal = this.file + '.journal';
    let bytes;
    try { bytes = await fs.readFile(journal); }
    catch (error) { if (error.code !== 'ENOENT') throw error; return this; }
    if (!baseline) throw new Error('Journal exists without its baseline');
    const end = bytes.lastIndexOf(10) + 1;
    for (const line of bytes.subarray(0, end).toString('utf8').split('\n').filter(Boolean)) {
      const record = JSON.parse(line);
      if (record.version !== 1 || typeof record.payload !== 'string' || createHash('sha256').update(record.payload).digest('hex') !== record.sha256) throw new Error('Invalid file store journal record');
      const updates = JSON.parse(record.payload), next = { ...this.data }, owned = new WeakSet([next]);
      for (const [key, value] of Object.entries(updates)) write(next, key, value, owned);
      this.data = next;
    }
    if (end !== bytes.length) await fs.truncate(journal, end);
    return this;
  }
  async get(key) { await this.tail; return clone(read(this.data, key)); }
  async list(key, { orderBy, equalTo, before, limit = 50 } = {}) {
    let entries = Object.entries(await this.get(key) || {});
    if (orderBy) entries = entries.filter(([, v]) => equalTo === undefined || read(v, orderBy) === equalTo);
    entries.sort(([a], [b]) => a.localeCompare(b));
    if (before) entries = entries.filter(([id]) => id < before);
    return Object.fromEntries(entries.slice(-limit));
  }
  mutate(callback) {
    const work = this.tail.then(async () => {
      if (this.failed) throw new Error('File store requires restart after journal failure');
      const next = { ...this.data }, owned = new WeakSet([next]), updates = {};
      const result = callback(next, owned, updates);
      if (this.file && Object.keys(updates).length) {
        try {
          await fs.mkdir(path.dirname(this.file), { recursive: true });
          try { await fs.access(this.file); }
          catch (error) {
            if (error.code !== 'ENOENT') throw error;
            const baseline = await fs.open(this.file, 'wx', 0o600);
            try { await baseline.writeFile('{}'); await baseline.sync(); } finally { await baseline.close(); }
          }
          const payload = JSON.stringify(updates);
          const line = JSON.stringify({ version: 1, payload, sha256: createHash('sha256').update(payload).digest('hex') }) + '\n';
          const handle = await fs.open(this.file + '.journal', 'a', 0o600);
          try { await handle.writeFile(line); await handle.sync(); } finally { await handle.close(); }
        } catch (error) { this.failed = true; throw error; }
      }
      this.data = next;
      return result;
    });
    this.tail = work.catch(() => {});
    return work;
  }
  async update(updates) { return this.mutate((root, owned, recorded) => { for (const [key, value] of Object.entries(updates)) { write(root, key, value, owned); recorded[key] = clone(value); } }); }
  async transaction(key, change) {
    return this.mutate((root, owned, recorded) => {
      const current = clone(read(root, key)), next = change(current);
      if (next === undefined) return { committed: false, value: current };
      write(root, key, next, owned); recorded[key] = clone(next);
      return { committed: true, value: clone(next) };
    });
  }
  async close() { await this.tail; }
}
class FirebaseStore {
  constructor(config) { this.config = config; this.kind = 'firebase'; this.writeFailed = false; }
  async init() {
    const { initializeApp, applicationDefault } = require('firebase-admin/app');
    const { getDatabase } = require('firebase-admin/database');
    const config = this.config;
    if (!config.databaseURL || !config.projectId) throw new Error('Firebase requires FIREBASE_DATABASE_URL and FIREBASE_PROJECT_ID');
    const options = { databaseURL: config.databaseURL, projectId: config.projectId };
    if (!config.emulator) {
      const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
      if (credentialPath && !path.isAbsolute(credentialPath)) {
        // Firebase ADC reads this variable lazily, so normalize it before initializing the app.
        process.env.GOOGLE_APPLICATION_CREDENTIALS = path.resolve(ROOT, credentialPath);
      }
      options.credential = applicationDefault();
    }
    this.app = initializeApp(options, `spt-${randomUUID()}`);
    this.database = getDatabase(this.app);
    this.root = this.database.ref(config.root);
    try { await this.wait(this.root.child('health').get()); }
    catch (error) { await this.close(); throw error; }
    return this;
  }
  wait(promise) { return withTimeout(promise, 10000, 'Firebase operation timed out'); }
  async waitForWrite(promise) {
    try {
      const result = await this.wait(promise);
      this.writeFailed = false;
      return result;
    } catch (error) {
      this.writeFailed = true;
      throw error;
    }
  }
  ref(key) { parts(key); return this.root.child(key); }
  async get(key) { return decode((await this.wait(this.ref(key).get())).val()); }
  async list(key, { orderBy, equalTo, before, limit = 50 } = {}) {
    let query = this.ref(key);
    query = orderBy ? query.orderByChild(orderBy) : query.orderByKey();
    if (equalTo !== undefined) query = query.equalTo(equalTo);
    else if (before) query = query.endBefore(before);
    query = query.limitToLast(limit);
    let snapshot;
    try { snapshot = await this.wait(query.get()); }
    catch (error) {
      if (!orderBy || !/\bIndex not defined\b/i.test(error.message)) throw error;
      // Firebase's listener can apply the same query locally when an index is unavailable.
      snapshot = await this.wait(query.once('value'));
    }
    return decode(snapshot.val()) || {};
  }
  async update(updates) {
    for (const key of Object.keys(updates)) parts(key);
    await this.waitForWrite(this.root.update(Object.fromEntries(Object.entries(updates).map(([key, value]) => [key, value === null ? null : encode(value)]))));
  }
  async transaction(key, change) {
    let applied = false;
    const result = await this.waitForWrite(this.ref(key).transaction(current => {
      const value = change(clone(decode(current)));
      applied = value !== undefined;
      // The SDK can invoke the callback with an empty or stale local cache first.
      // A conditional no-op lets the server supply the current value before we decline.
      return !applied ? current : value === null ? null : encode(value);
    }, undefined, false));
    return { committed: result.committed && applied, value: decode(result.snapshot.val()) };
  }
  async close() {
    if (this.database) this.database.goOffline();
    if (this.app) await require('firebase-admin/app').deleteApp(this.app);
  }
}
async function createStore(config) {
  return (config.driver === 'firebase' ? new FirebaseStore(config) : new FileStore(config.file)).init();
}
function scopedStore(store, prefix) {
  parts(prefix);
  const scoped = key => `${prefix}/${key}`;
  return {
    kind: store.kind,
    get: key => store.get(scoped(key)),
    list: (key, options) => store.list(scoped(key), options),
    update: updates => store.update(Object.fromEntries(Object.entries(updates).map(([key, value]) => [scoped(key), value]))),
    transaction: (key, change) => store.transaction(scoped(key), change),
    async close() {}
  };
}
module.exports = { FileStore, FirebaseStore, createStore, scopedStore, encode, decode };
