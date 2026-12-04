'use strict';
const fs = require('node:fs');
const { createHash } = require('node:crypto');
function fingerprint(file) {
  try { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
// Watch source inputs, never generated output/node_modules. Polling also handles
// editors that save by atomically replacing the file with a renamed temp file.
function watchSources(files, onChange, { interval = 250, debounce = 350 } = {}) {
  let timer, closed = false;
  const previous = new Map(files.map(file => [file, fingerprint(file)])), pending = new Set();
  const listeners = files.map(file => {
    const listener = () => {
      if (closed) return;
      const current = fingerprint(file);
      if (current === previous.get(file)) return;
      previous.set(file, current); pending.add(file);
      clearTimeout(timer);
      timer = setTimeout(() => { const changes = [...pending]; pending.clear(); onChange(changes); }, debounce);
    };
    fs.watchFile(file, { interval }, listener);
    return [file, listener];
  });
  return () => { closed = true; clearTimeout(timer); listeners.forEach(([file, listener]) => fs.unwatchFile(file, listener)); };
}
module.exports = { watchSources };
