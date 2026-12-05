'use strict';
const { isIP } = require('node:net');
const { AppError, assert } = require('../../logic/errors');

const COOKIE = 'spt_session';
const SESSION_MS = 8 * 60 * 60 * 1000;

function sessionCookie(headers) {
  const match = /(?:^|;\s*)spt_session=([A-Za-z0-9._-]{1,4096})(?:;|$)/.exec(headers.cookie || '');
  return match?.[1];
}

class FirebaseAccounts {
  constructor({ auth, registration, config, fetchImpl = fetch, now = Date.now }) {
    this.auth = auth;
    this.registration = registration;
    this.config = config;
    this.fetch = fetchImpl;
    this.now = now;
    this.sessions = new Map();
  }

  async request(action, body) {
    const host = this.config.emulator ? `http://${this.config.emulator}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
    let response, result;
    try {
      response = await this.fetch(`${host}/v1/accounts:${action}?key=${encodeURIComponent(this.config.apiKey)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Firebase-Locale': 'vi' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(10000)
      });
      result = await response.json();
    } catch {
      throw new AppError('AUTH_UNAVAILABLE', 'Chưa kết nối được Firebase Authentication.', 503);
    }
    if (response.ok) return result;
    if (response.status === 429 || result.error?.message === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
      throw new AppError('AUTH_RATE_LIMIT', 'Bạn thử lại sau ít phút.', 429);
    }
    if (response.status >= 500 || response.status === 403 || result.error?.message === 'OPERATION_NOT_ALLOWED') {
      throw new AppError('AUTH_UNAVAILABLE', 'Chưa kết nối được Firebase Authentication.', 503);
    }
    if (action === 'signInWithPassword') throw new AppError('AUTH_REJECTED', 'Email hoặc mật khẩu chưa đúng.', 401);
    if (action === 'sendOobCode' && body.requestType === 'PASSWORD_RESET' &&
        ['EMAIL_NOT_FOUND', 'USER_DISABLED'].includes(result.error?.message)) return {};
    throw new AppError('AUTH_REJECTED', 'Firebase từ chối yêu cầu. Kiểm tra email và mật khẩu.', 400);
  }

  credentials(body, passwordRequired) {
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    assert(email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'INVALID_EMAIL', 'Nhập địa chỉ email hợp lệ.');
    if (passwordRequired) assert(typeof body.password === 'string' && body.password.length >= 6 && body.password.length <= 128,
      'INVALID_PASSWORD', 'Nhập mật khẩu từ 6 đến 128 ký tự.');
    return passwordRequired ? { email, password: body.password, returnSecureToken: true } : { email };
  }

  async publicRequest(action, body, req, res) {
    if (action === 'register' || action === 'registration-confirm') {
      const supplied = req.headers['x-spt-client-ip'];
      const ip = req.operator && typeof supplied === 'string' && isIP(supplied) ? supplied : req.socket?.remoteAddress || 'unknown';
      const { email } = this.credentials(body, false);
      return action === 'register' ? this.registration.request(email, ip) : this.registration.confirm(email, body?.code, ip);
    }
    if (action === 'registration-complete') return this.registration.complete(body?.ticket, body?.password);
    if (action === 'logout') {
      this.sessions.delete(sessionCookie(req.headers));
      this.setCookie(res, '', 0);
      return { ok: true };
    }
    if (action === 'reset') {
      await this.request('sendOobCode', { ...this.credentials(body, false), requestType: 'PASSWORD_RESET' });
      return { ok: true };
    }
    const { idToken } = await this.request('signInWithPassword', this.credentials(body, true));
    if (action === 'verification') {
      await this.request('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken });
      return { ok: true };
    }
    const claims = await this.auth.verifyIdToken(idToken);
    assert(claims.email_verified && claims.email, 'AUTH_REJECTED', 'Email hoặc mật khẩu chưa đúng.', 401);
    const cookie = await this.auth.createSessionCookie(idToken, { expiresIn: SESSION_MS });
    this.setCookie(res, cookie, SESSION_MS / 1000);
    return { ok: true };
  }

  setCookie(res, token, maxAge) {
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${this.config.secureCookie ? '; Secure' : ''}`);
  }

  async authenticate(req) {
    const token = sessionCookie(req.headers);
    const now = this.now();
    const cached = this.sessions.get(token);
    if (cached?.until > now) return cached.identity;
    if (token) {
      this.sessions.delete(token);
      try {
        const claims = await this.auth.verifySessionCookie(token, true);
        if (claims.email_verified && claims.email && /^[A-Za-z0-9_-]{1,128}$/.test(claims.uid) &&
            !['__proto__', 'constructor', 'prototype'].includes(claims.uid) && claims.exp * 1000 > now) {
          const identity = { uid: claims.uid, email: claims.email, expiresAt: claims.exp * 1000 };
          if (this.sessions.size >= 512) this.sessions.delete(this.sessions.keys().next().value);
          this.sessions.set(token, { identity, until: Math.min(identity.expiresAt, now + 15000) });
          return identity;
        }
      } catch (error) {
        if (error.code === 'app/network-error' || error.code === 'auth/internal-error') {
          throw new AppError('AUTH_UNAVAILABLE', 'Chưa kiểm tra được phiên đăng nhập.', 503);
        }
      }
    }
    throw new AppError('UNAUTHORIZED', 'Bạn cần đăng nhập.', 401);
  }
}

module.exports = { FirebaseAccounts, sessionCookie };
