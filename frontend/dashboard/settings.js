'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { createBackendDashboard } = require('./backend-adapter');

const functionGlobalContext = {};
if ((process.env.SPT_MODE || '').toLowerCase() === 'connected') {
  const envPath = path.resolve(__dirname, '../../backend/.env');
  const local = fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, 'utf8')) : {};
  const token = process.env.SPT_API_TOKEN || process.env.API_TOKEN || local.API_TOKEN;
  if (!token) throw new Error('Run npm run configure in backend or set SPT_API_TOKEN.');
  functionGlobalContext.connectedDashboard = createBackendDashboard({
    baseUrl: process.env.SPT_BACKEND_URL || `http://127.0.0.1:${local.PORT || 1880}`,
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
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path === '/spt/vendor/three.min.js') return res.sendFile(path.join(__dirname, 'node_modules/three/build/three.min.js'));
  if (req.path === '/spt/vendor/posture-3d.js') return res.sendFile(path.join(__dirname, 'posture-3d.js'));

  // FlowFuse serves its manifest under /dashboard, while this flow is mounted at /spt.
  if (req.originalUrl.split('?')[0] === '/spt/manifest.webmanifest') {
    return res.type('application/manifest+json').json(manifest);
  }

  // Cached pages with a trailing slash can resolve these URLs relative to the page.
  const resource = /^\/spt\/(?:dashboard|history|progress|settings)\/((?:assets\/[^/?]+|manifest\.webmanifest)(?:\?.*)?)$/.exec(req.originalUrl);
  if (resource) {
    return res.redirect(307, `/spt/${resource[1]}`);
  }
  next();
}

module.exports = {uiHost:'127.0.0.1',uiPort:Number(process.env.SPT_PORT||1881),flowFile:path.join(__dirname,'flows_spt_frontend.json'),
  httpAdminRoot:false, functionGlobalContext, dashboard: { middleware: dashboardMiddleware }, logging:{console:{level:'info'}}};
