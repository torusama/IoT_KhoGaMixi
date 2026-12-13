'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { createBackendDashboard } = require('./backend-adapter');
const { createAccountGateway } = require('./account-gateway');
const envPath = path.resolve(__dirname, '../../backend/.env');
const local = fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, 'utf8')) : {};
const accountMode = (process.env.ACCOUNT_ENABLED ?? local.ACCOUNT_ENABLED) === 'true';
const backendUrl = (process.env.SPT_BACKEND_URL || `http://127.0.0.1:${local.PORT || 1880}`).replace(/\/$/, '');
// Keep the authenticated History compatibility gateway beside the dashboard.
const trendsGateway = require('./trends-gateway').createTrendsGateway();
// AI runs NVIDIA jobs with compact persistent memory, scoped retrieval and bounded retries.
const insightsGateway = require('./trends-gateway').createInsightsGateway({ previewOnly: accountMode });
const accountGateway = accountMode ? createAccountGateway(backendUrl, fetch, process.env.API_TOKEN || local.API_TOKEN) : null;

const functionGlobalContext = { accountMode };
const devReload = process.env.SPT_DEV_RELOAD === '1';
const devVersionFile = path.join(__dirname, '.runtime', `dev-reload-${process.env.SPT_PORT || 1881}.json`);
if (!accountMode && (process.env.SPT_MODE || '').toLowerCase() === 'connected') {
  const token = process.env.SPT_API_TOKEN || process.env.API_TOKEN || local.API_TOKEN;
  if (!token) throw new Error('Run npm run configure in backend or set SPT_API_TOKEN.');
  functionGlobalContext.connectedDashboard = createBackendDashboard({
    baseUrl: backendUrl,
    deviceId: process.env.SPT_DEVICE_ID || local.DEVICE_ID || 'esp32_01',
    token
  });
}
const manifest = {
  name: 'Smart Posture Tracker',
  short_name: 'SPT',
  lang: 'vi',
  start_url: '/spt/dashboard',
  scope: '/spt/',
  display: 'standalone',
  background_color: '#ffffff',
  icons: [192, 512].map(size => ({ src: `/spt/pwa-${size}x${size}.png`, sizes: `${size}x${size}`, type: 'image/png' }))
};

function dashboardMiddleware(req, res, next) {
  if (accountGateway && req.originalUrl.startsWith('/spt/account/api/v1/')) return accountGateway(req, res);
  if (req.method === 'POST' && req.originalUrl.split('?')[0] === '/spt/analytics/insights') return insightsGateway(req,res);
  // Demo analyzes completed local sessions independently of device History.
  if (req.method === 'POST' && req.originalUrl.split('?')[0] === '/spt/analytics/preview') return require('./trends-gateway').preview(req,res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (devReload) res.set('Cache-Control', 'no-store');
  if (/^\/spt\/analytics\/(?:report|sessions\/[A-Za-z0-9_-]+)$/.test(req.path)) {
    if (accountMode) return res.status(403).json({ error: { code: 'ACCOUNT_REQUIRED', message: 'Đăng nhập để xem lịch sử.' } });
    return trendsGateway(req,res);
  }
  if (req.path === '/spt/dev/live-reload.js') {
    res.set('Cache-Control', 'no-store');
    if (!devReload) return res.status(204).end();
    return res.sendFile(path.join(__dirname, 'live-reload.js'));
  }
  if (req.path === '/spt/dev/version') {
    res.set('Cache-Control', 'no-store');
    if (!devReload) return res.sendStatus(404);
    try { return res.json(JSON.parse(fs.readFileSync(devVersionFile, 'utf8'))); }
    catch (_) { return res.status(503).json({ revision: null }); }
  }
  if (/^\/spt\/tracking\/?$/.test(req.path)) return res.redirect(307, '/spt/dashboard#tracking-chart');
  if (/^\/spt\/trends\/?$/.test(req.path) || req.path === '/spt/progress/') return res.redirect(307, '/spt/progress');
  if (req.path === '/spt/vendor/three.min.js') return res.sendFile(path.join(__dirname, 'node_modules/three/build/three.min.js'));
  if (req.path === '/spt/vendor/posture-3d.js') return res.sendFile(path.join(__dirname, 'posture-3d.js'));

  // FlowFuse serves its manifest under /dashboard, while this flow is mounted at /spt.
  if (req.originalUrl.split('?')[0] === '/spt/manifest.webmanifest') {
    return res.type('application/manifest+json').json(manifest);
  }

  // Cached pages with a trailing slash can resolve these URLs relative to the page.
  const resource = /^\/spt\/(?:dashboard|tracking|history|progress|trends|settings|demo)\/((?:assets\/[^/?]+|manifest\.webmanifest)(?:\?.*)?)$/.exec(req.originalUrl);
  if (resource) {
    return res.redirect(307, `/spt/${resource[1]}`);
  }
  next();
}

module.exports = {uiHost:'127.0.0.1',uiPort:Number(process.env.SPT_PORT||1881),flowFile:path.join(__dirname,'flows_spt_frontend.json'),
  httpAdminRoot:false, functionGlobalContext, dashboard: { middleware: dashboardMiddleware }, logging:{console:{level:'info'}}};
