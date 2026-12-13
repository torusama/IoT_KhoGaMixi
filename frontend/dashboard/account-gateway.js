'use strict';
const { readJsonBody } = require('./trends-gateway');
const { sessionCookie } = require('../../backend/integrations/firebase/accounts');
const { AppError } = require('../../backend/logic/errors');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

function createAccountGateway(base, fetchImpl = fetch, operatorToken) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(req.originalUrl, 'http://localhost');
      const path = url.pathname.slice('/spt/account'.length);
      if (!/^\/api\/v1\/[A-Za-z0-9_/-]+$/.test(path) || path.includes('//') || path === '/api/v1/stream') {
        throw new AppError('NOT_FOUND', 'Không tìm thấy đường dẫn.', 404);
      }
      if (!['GET', 'POST'].includes(req.method)) throw new AppError('METHOD_NOT_ALLOWED', 'Phương thức không hợp lệ.', 405);
      const headers = {};
      const cookie = sessionCookie(req.headers);
      if (cookie) headers.Cookie = `spt_session=${cookie}`;
      if (req.headers['x-spt-account']) headers['X-SPT-Account'] = req.headers['x-spt-account'];
      let body;
      if (req.method === 'POST') {
        if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host) {
          throw new AppError('ORIGIN_FORBIDDEN', 'Nguồn yêu cầu không được phép.', 403);
        }
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
          throw new AppError('JSON_REQUIRED', 'Dữ liệu phải có định dạng JSON.', 415);
        }
        headers['Content-Type'] = 'application/json';
        if (/^\/api\/v1\/account\/(register|registration-confirm)$/.test(path) && operatorToken && req.socket?.remoteAddress) {
          headers.Authorization = `Bearer ${operatorToken}`;
          headers['X-SPT-Client-IP'] = req.socket.remoteAddress;
        }
        if (path === '/api/v1/account/claim-usb') {
          const host = new URL(req.headers.origin).hostname;
          if (!operatorToken || !['127.0.0.1', 'localhost', '[::1]'].includes(host) ||
              !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress) ||
              req.headers.forwarded || req.headers['x-forwarded-for']) {
            throw new AppError('NOT_FOUND', 'Không tìm thấy đường dẫn.', 404);
          }
          headers.Authorization = `Bearer ${operatorToken}`;
        }
        body = JSON.stringify(await readJsonBody(req, 32768));
      }
      const live = req.method==='GET' && /^\/api\/v1\/devices\/[A-Za-z0-9_-]+\/live$/.test(path);
      const abort = live ? new AbortController() : null;
      if (live) res.once('close',()=>abort.abort());
      const response = await fetchImpl(`${base}${path}${url.search}`, { method: req.method, headers, body,
        redirect: 'error', signal: live ? abort.signal : AbortSignal.timeout(25000) });
      if (live && response.ok) {
        if (!response.headers.get('content-type')?.startsWith('text/event-stream')) throw new Error('Invalid live stream');
        res.status(200).set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
        res.flushHeaders();
        await pipeline(Readable.fromWeb(response.body),res);
        return;
      }
      const result = await response.json();
      const setCookie = response.headers.get('set-cookie');
      if (setCookie && /^\/api\/v1\/account\/(login|logout)$/.test(path)) res.set('Set-Cookie', setCookie);
      res.status(response.status).json(result);
    } catch (error) {
      if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
      if (!res.writableEnded) res.status(error.status || 503).json({ error: { code: error.code || 'ACCOUNT_UNAVAILABLE',
        message: error.status ? error.message : 'Không kết nối được máy chủ tài khoản.' } });
    }
  };
}

module.exports = { createAccountGateway };
