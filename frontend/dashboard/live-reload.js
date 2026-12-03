(function () {
  'use strict';
  if (globalThis.sptLiveReload) return;
  const state = globalThis.sptLiveReload = { revision: null };
  let timer;
  async function check() {
    try {
      const response = await fetch('/spt/dev/version', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
      if (response.status === 404) return;
      if (response.ok) {
        const { revision } = await response.json();
        if (revision) {
          globalThis.sptAssetVersion = revision;
          if (state.revision && state.revision !== revision) { location.reload(); return; }
          state.revision = revision;
        }
      }
    } catch (_) { /* Retain the page during a dashboard restart. */ }
    timer = setTimeout(check, 1000);
  }
  window.addEventListener('pagehide', () => clearTimeout(timer), { once: true });
  check();
})();
