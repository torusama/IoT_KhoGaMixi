'use strict';
const { AppError } = require('../logic/errors');
const { id } = require('../integrations/mqtt/protocol');
const { openLivePose } = require('../logic/live-pose');

function openStream(service, req, res, clients, lifetimeMs) {
  if (clients.size >= 64) throw new AppError('TOO_MANY_STREAMS', 'At most 64 realtime connections', 429);
  res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const send = event => {
    if (!res.write(`id: ${event.id || ''}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)) res.end();
  };
  const listener = event => send(event);
  const heartbeat = setInterval(() => { if (!res.write(': heartbeat\n\n')) res.end(); }, 15000);
  const expiry = lifetimeMs === undefined ? undefined : setTimeout(() => res.end(), lifetimeMs);
  const cleanup = () => { clearInterval(heartbeat); clearTimeout(expiry); service.off('realtime', listener); clients.delete(res); };
  res.on('close', cleanup); clients.add(res); service.on('realtime', listener);
  send({ type: 'snapshot', data: service.listDevices(), received_at_ms: Date.now() });
  // No historical replay over SSE. Reconnect gets snapshot; use REST cursors for history.
}
async function route(service, req, res, clients) {
  const url = new URL(req.originalUrl || req.url, 'http://localhost');
  const path = url.pathname.replace(/\/$/, ''); const query = Object.fromEntries(url.searchParams);
  const method = req.method.toUpperCase(); const body = req.body;
  if (method === 'GET' && path === '/api/v1/health') return { ready: !service.lastStorageError, storage: service.store.kind, mqtt_connected: service.transport.connected, protocol_version: 2, counters: service.stats };
  if (method === 'GET' && path === '/api/v1/stream') {
    openStream(service, req, res, clients, req.account ? Math.max(1, Math.min(15000, req.account.expiresAt - Date.now())) : undefined);
    return undefined;
  }
  if (method === 'GET' && path === '/api/v1/devices') return { items: service.listDevices() };
  let match = /^\/api\/v1\/devices\/([^/]+)$/.exec(path);
  if (method === 'GET' && match) return service.synchronizedDevice(match[1]);
  match = /^\/api\/v1\/devices\/([^/]+)\/commands$/.exec(path);
  if (method === 'POST' && match) { res.status(202); return service.command(match[1], body); }
  match = /^\/api\/v1\/devices\/([^/]+)\/references$/.exec(path);
  if (method === 'GET' && match) return service.references(match[1], query);
  match = /^\/api\/v1\/commands\/([^/]+)$/.exec(path);
  if (method === 'GET' && match) return service.commandStatus(match[1]);
  if (method === 'GET' && path === '/api/v1/sessions') return service.sessions(query);
  match = /^\/api\/v1\/sessions\/([^/]+)\/(keyframes|events|summaries)$/.exec(path);
  if (method === 'GET' && match) return service.history(match[1], match[2], query);
  match = /^\/api\/v1\/sessions\/([^/]+)$/.exec(path);
  if (method === 'GET' && match) {
    const session = await service.sessionInfo(match[1]);
    return { meta: session.meta, config_snapshot: session.config_snapshot, summary: session.final || session.latest_summary || null, final: session.final || null,
      ...(session.personal_reference ? { personal_reference: session.personal_reference } : {}) };
  }
  if (method === 'GET' && path === '/api/v1/reports/daily') return service.reports(query);
  const historyRead = promise => promise.catch(error => {
    if(error.status)throw error;
    const denied=/permission.?denied|unauthorized/i.test(String(error.code||'')+' '+String(error.message||''));
    throw new AppError(denied?'HISTORY_FORBIDDEN':'HISTORY_UNAVAILABLE',denied?'Không có quyền đọc kho lịch sử. Kiểm tra credential và quyền truy cập phía backend.':'Không đọc được kho lịch sử. Kiểm tra kết nối và dịch vụ lưu trữ phía backend.',denied?403:503);
  });
  if (method === 'GET' && path === '/api/v1/reports/trends') return historyRead(service.analytics.report(query));
  if (method === 'POST' && path === '/api/v1/reports/trends/insights') {
    return require('../analytics/ai-request').analyzeRequest(service.analytics, body, undefined, req.account?.uid);
  }
  match = /^\/api\/v1\/reports\/trends\/sessions\/([^/]+)$/.exec(path);
  if (method === 'GET' && match) return historyRead(service.analytics.detail(match[1],query));
  throw new AppError('NOT_FOUND', 'Unknown API route', 404);
}

async function accountRoute(runtime, req, res, clients) {
  const url = new URL(req.originalUrl || req.url, 'http://localhost');
  const path = url.pathname.replace(/\/$/, '');
  const method = req.method.toUpperCase();
  const publicAction = /^\/api\/v1\/account\/(register|registration-confirm|registration-complete|login|verification|reset|logout)$/.exec(path);
  if (method === 'POST' && publicAction) return runtime.accounts.publicRequest(publicAction[1], req.body, req, res);
  if (method === 'GET' && path === '/api/v1/health' && req.operator) {
    const health = { storage: runtime.store.kind, mqtt_connected: runtime.transport.connected, protocol_version: 2, account_mode: true };
    let service;
    if (url.searchParams.has('device_id')) {
      const deviceId = id(url.searchParams.get('device_id'), 'device_id');
      const owner = runtime.ownerOf(deviceId);
      if (owner) ({ service } = await runtime.forUser(owner));
      const device = service?.hasDevice(deviceId) ? service.device(deviceId) : null;
      health.device = { linked: !!owner, connection: device?.connection || 'offline', simulated: device?.state?.simulated === true };
    }
    return { ready: !runtime.store.writeFailed && !service?.lastStorageError, ...health };
  }
  const account = await runtime.accounts.authenticate(req);
  if (req.headers['x-spt-account'] && req.headers['x-spt-account'] !== account.uid) {
    throw new AppError('ACCOUNT_CHANGED', 'Tài khoản đăng nhập đã thay đổi.', 401);
  }
  req.account = account;
  if (method === 'GET' && path === '/api/v1/account/notifications') return runtime.listNotifications(account.uid);
  if (method === 'POST' && path === '/api/v1/account/notifications/read') return runtime.notifications(account.uid).markRead(req.body?.ids);
  if (method === 'POST' && path === '/api/v1/account/claim') return runtime.claim(account.uid, req.body?.device_id, req.body?.code);
  if (method === 'POST' && path === '/api/v1/account/claim-usb') {
    if (!req.operator || !runtime.config.accounts?.usbPairing) throw new AppError('NOT_FOUND', 'Không tìm thấy đường dẫn.', 404);
    return runtime.pairUsb(account.uid);
  }
  const devicePath = /^\/api\/v1\/devices\/([^/]+)/.exec(path);
  const deviceId = devicePath?.[1] || url.searchParams.get('device_id');
  if (deviceId && runtime.ownerOf(deviceId) !== account.uid) throw new AppError('DEVICE_NOT_FOUND', 'Thiết bị chưa thuộc tài khoản này.', 404);
  const { service, alerts, calibration } = await runtime.forUser(account.uid);
  const livePath = /^\/api\/v1\/devices\/([^/]+)\/live$/.exec(path);
  if (method==='GET' && livePath) {
    openLivePose(service,livePath[1],req,res,clients,()=>runtime.ownerOf(livePath[1])===account.uid);
    return undefined;
  }
  const calibrationPath = /^\/api\/v1\/devices\/([^/]+)\/calibration$/.exec(path);
  if (calibrationPath && method === 'GET') return calibration.view(calibrationPath[1]);
  if (calibrationPath && method === 'POST') return calibration.start(calibrationPath[1], req.body?.guided_confirmation, req.body?.tolerance_deg);
  const commandPath = /^\/api\/v1\/devices\/([^/]+)\/commands$/.exec(path);
  if (commandPath && method === 'POST' && req.body?.command === 'START' && req.body.personal_calibration === true) {
    const device = service.synchronizedDevice(commandPath[1]);
    const view = await calibration.view(commandPath[1]);
    if (!view.ready || view.capture && ['waiting', 'stabilizing', 'unstable', 'invalid', 'ready', 'saving'].includes(view.capture.status))
      throw new AppError('PERSONAL_REFERENCE_REQUIRED', 'Hiệu chỉnh tư thế chuẩn trước khi bắt đầu đo.', 409);
    res.status(202);
    const supported = device.state.config.personal_reference_supported === true;
    return service.command(commandPath[1], { ...req.body, mode: supported ? 'reference' : 'measurement_only' }, { personalReference: view.reference });
  }
  if (method === 'GET' && path === '/api/v1/account/me') {
    const devices = runtime.devices(account.uid);
    const [role, setupComplete, sessionIndex] = await Promise.all([
      runtime.store.get(`account_roles/${account.uid}`),
      runtime.store.get(`account_setup/${account.uid}/completed`),
      devices.length === 0 ? service.store.list('session_index', { limit: 1 }) : {}
    ]);
    return {
      uid: account.uid, email: account.email, devices, preferences: alerts.preferences, mail_configured: !!alerts.send,
      has_history: Object.keys(sessionIndex).length > 0,
      setup_complete: setupComplete === true,
      role: role?.admin === true ? 'admin' : 'user',
      usb_pairing: !!runtime.usbDevice,
      usb_paired: devices.includes(runtime.usbDevice?.deviceId)
    };
  }
  if (method === 'POST' && path === '/api/v1/account/preferences') return alerts.configure(req.body);
  if (method === 'GET' && path === '/api/v1/account/alerts') {
    const entries = Object.values(await service.store.list('email_alerts', { orderBy: 'created_at_ms', limit: 20 }));
    return { items: entries.sort((a, b) => b.created_at_ms - a.created_at_ms) };
  }
  return route(service, req, res, clients);
}
module.exports = { route, accountRoute, openStream };
