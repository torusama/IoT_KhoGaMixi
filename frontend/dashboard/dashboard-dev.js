'use strict';
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { watchSources } = require('./watch-sources');
const directory = __dirname;
const mode = process.argv[2] || 'production';
const watch = !process.argv.includes('--no-watch') && process.env.SPT_WATCH !== '0';
const versionFile = path.join(directory, '.runtime', `dev-reload-${process.env.SPT_PORT || 1881}.json`);
const assetFiles = ['posture-3d.js', 'live-reload.js'];
const buildFiles = ['widget.vue', 'styles.css', 'view-math.js', 'model.js', 'build-flow.js', 'live-client.js',
  'trends-panel.vue', 'trends.css', 'account-widget.js', 'backend-adapter.js', '../assets/js/posture-api.js',
  '../../backend/analytics/demo-session.js', '../../backend/logic/session-stats.js', '../../backend/logic/reference.js',
  '../../backend/analytics/adapter.js', '../../backend/analytics/statistics.js', '../../backend/analytics/time.js',
  'fonts/BeVietnamPro-Regular.ttf', 'fonts/BeVietnamPro-SemiBold.ttf', '../../shared/geometry/spine2d.js'];
const runtimeFiles = ['settings.js', 'account-gateway.js', 'trends-gateway.js', 'history-api-analytics.js', '../../backend/analytics/preview.js', '../../backend/analytics/history-service.js', '../../backend/analytics/habits.js', '../../backend/analytics/ai-insights.js', '../../backend/analytics/ai-request.js', '../../backend/analytics/ai-memory.js', '../../backend/analytics/ai-jobs.js', '../../backend/analytics/ai-stream.js', 'package.json', '../../backend/.env', '../../shared/geometry/f01-adapter.js'];
let child, stopping = false, busy = false, pending = false;

function publish() {
  fs.mkdirSync(path.dirname(versionFile), { recursive: true });
  const temporary = versionFile + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify({ revision: randomUUID() }));
  fs.renameSync(temporary, versionFile);
}
function build() {
  const result = spawnSync(process.execPath, ['build-flow.js'], { cwd: directory, stdio: 'inherit', windowsHide: true });
  if (result.error) console.error(result.error.message);
  return !result.error && result.status === 0;
}
function start() {
  if (stopping) return;
  process.exitCode = 0;
  const current = spawn(process.execPath, [path.join(directory, 'node_modules/node-red/red.js'), '--userDir', '.runtime', '--settings', 'settings.js'], {
    cwd: directory, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, SPT_MODE: mode, SPT_DEV_RELOAD: watch ? '1' : '0' }
  });
  child = current;
  let logs = '', ready = false;
  current.stdout.on('data', chunk => {
    process.stdout.write(chunk);
    logs = (logs + chunk.toString()).slice(-4096);
    if (!ready && logs.includes('Started flows')) { ready = true; if (watch) publish(); }
  });
  current.stderr.on('data', chunk => process.stderr.write(chunk));
  current.on('error', error => console.error('Không khởi động được dashboard:', error.message));
  current.on('exit', code => {
    if (child === current) child = null;
    if (!watch && !stopping) process.exitCode = code ?? 1;
    else if (!stopping && !busy) console.error('[watch] Dashboard đã dừng. Lưu lại file sau khi sửa lỗi để chạy lại.');
  });
}
async function stopChild() {
  const current = child;
  if (!current || current.exitCode !== null || current.signalCode !== null) return;
  await new Promise(resolve => {
    const timeout = setTimeout(() => current.kill('SIGKILL'), 5000);
    current.once('exit', () => { clearTimeout(timeout); resolve(); });
    current.kill('SIGTERM');
  });
}
async function reload(files) {
  if (stopping) return;
  const assetsOnly = files.every(file => assetFiles.includes(path.relative(directory, file).replaceAll('\\', '/')));
  if (assetsOnly && child && !busy) { console.log('[watch] Đã cập nhật model / tài nguyên trình duyệt.'); publish(); return; }
  pending = true;
  if (busy) return;
  busy = true;
  try {
    while (pending && !stopping) {
      pending = false;
      console.log('[watch] Đang build và cập nhật dashboard…');
      if (!build()) { console.error('[watch] Build lỗi; giữ bản đang chạy và chờ lần lưu tiếp theo.'); continue; }
      await stopChild();
      if (!stopping) start();
    }
  } catch (error) { console.error('[watch]', error.message); }
  finally { busy = false; }
}
let closeWatcher = () => {};
async function shutdown() {
  if (stopping) return;
  stopping = true; closeWatcher(); await stopChild();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
const initiallyBuilt = build();
if (!initiallyBuilt && !watch) process.exitCode = 1;
if (watch) {
  closeWatcher = watchSources([...assetFiles, ...buildFiles, ...runtimeFiles].map(file => path.resolve(directory, file)), reload);
  console.log('[watch] Tự cập nhật đã bật: lưu file để cập nhật web và trình duyệt. SPT_WATCH=0 để tắt.');
}
if (initiallyBuilt) start();
