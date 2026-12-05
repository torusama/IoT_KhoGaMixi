'use strict';

const { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } = require('node:crypto');
const { assert, AppError } = require('../../logic/errors');

const RESEND_MS = 60000;
const CODE_MS = 10 * 60000;
const SETUP_MS = 10 * 60000;
const IP_WINDOW_MS = 15 * 60000;
const MAX_IP_REQUESTS = 10;
const MAX_IP_CONFIRMATIONS = 50;
const CODE_ATTEMPTS = 5;
const MAX_TRACKED_IPS = 4096;
const INVALID_CODE = 'Mã xác nhận sai hoặc không còn hiệu lực. Hãy kiểm tra mã hoặc yêu cầu mã mới.';
const INVALID_TICKET = 'Phiên đặt mật khẩu đã hết hạn. Hãy yêu cầu mã mới.';
const proof = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');

function splitProof(value) {
  const parts = typeof value === 'string' && /^([a-f0-9]{64})\.([A-Za-z0-9_-]{43})$/.exec(value);
  assert(parts, 'REGISTRATION_TICKET_INVALID', INVALID_TICKET);
  return { path: `account_registrations/${parts[1]}`, secretHash: hash(parts[2]) };
}

class AccountRegistration {
  constructor({ store, auth, send, codeKey, warn, now = Date.now }) {
    Object.assign(this, { store, auth, send, codeKey, warn, now });
    this.requests = new Map();
  }

  allowAddress(ip, now, maxRequests) {
    const current = this.requests.get(ip);
    if (current?.until > now) {
      if (current.count >= maxRequests) return false;
      current.count++;
      return true;
    }
    this.requests.delete(ip);
    if (this.requests.size >= MAX_TRACKED_IPS) {
      for (const [address, limit] of this.requests) if (limit.until <= now) this.requests.delete(address);
      if (this.requests.size >= MAX_TRACKED_IPS) return false;
    }
    this.requests.set(ip, { count: 1, until: now + IP_WINDOW_MS });
    return true;
  }

  codeDigest(key, nonce, code) {
    return createHmac('sha256', this.codeKey).update(`registration-code:${key}:${nonce}:${code}`).digest();
  }

  async request(email, ip) {
    assert(this.send, 'REGISTRATION_UNAVAILABLE', 'Chưa thể gửi mã đăng ký. Vui lòng thử lại sau.', 503);
    const now = this.now();
    if (!this.allowAddress(`send:${ip}`, now, MAX_IP_REQUESTS)) return { ok: true };
    const normalized = email.toLowerCase();
    const key = hash(normalized);
    const code = String(randomInt(1000000)).padStart(6, '0');
    const nonce = proof();
    const codeHash = this.codeDigest(key, nonce, code).toString('hex');
    const saved = await this.store.transaction(`account_registrations/${key}`, previous => {
      if (previous && previous.requested_at_ms + RESEND_MS > now) return undefined;
      const activeSetup = previous?.setup_expires_ms > now ?
        { setup_hash: previous.setup_hash, setup_expires_ms: previous.setup_expires_ms } : {};
      return { ...activeSetup, email: normalized, requested_at_ms: now,
        code_hash: codeHash, code_nonce: nonce, code_expires_ms: now + CODE_MS, code_attempts_left: CODE_ATTEMPTS };
    });
    if (saved.committed) {
      setImmediate(() => this.deliver(normalized, code).catch(() => this.warn?.()));
    }
    return { ok: true };
  }

  async deliver(email, code) {
    try {
      await this.auth.getUserByEmail(email);
      return;
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await this.send(email, code);
  }

  async confirm(email, code, ip) {
    assert(typeof code === 'string' && /^[0-9]{6}$/.test(code), 'REGISTRATION_CODE_INVALID', INVALID_CODE);
    const now = this.now();
    assert(this.allowAddress(`confirm:${ip}`, now, MAX_IP_CONFIRMATIONS), 'AUTH_RATE_LIMIT', 'Bạn thử lại sau ít phút.', 429);
    const key = hash(email.toLowerCase());
    const setup = proof();
    const setupHash = hash(setup);
    const result = await this.store.transaction(`account_registrations/${key}`, previous => {
      if (!previous || !(previous.code_expires_ms > now) || !(previous.code_attempts_left > 0) ||
          typeof previous.code_nonce !== 'string' || !/^[a-f0-9]{64}$/.test(previous.code_hash)) return undefined;
      if (!timingSafeEqual(this.codeDigest(key, previous.code_nonce, code), Buffer.from(previous.code_hash, 'hex'))) {
        return { ...previous, code_attempts_left: previous.code_attempts_left - 1 };
      }
      return { email: previous.email, requested_at_ms: previous.requested_at_ms,
        setup_hash: setupHash, setup_expires_ms: now + SETUP_MS };
    });
    assert(result.committed && result.value.setup_hash === setupHash, 'REGISTRATION_CODE_INVALID', INVALID_CODE);
    return { ticket: `${key}.${setup}`, email: result.value.email };
  }

  async complete(ticket, password) {
    const { path, secretHash } = splitProof(ticket);
    const length = typeof password === 'string' ? Array.from(password).length : 0;
    assert(length >= 15 && length <= 128, 'INVALID_PASSWORD', 'Mật khẩu cần từ 15 đến 128 ký tự.');
    const now = this.now();
    const claim = await this.store.transaction(path, previous => {
      if (previous?.setup_hash !== secretHash || previous.setup_expires_ms <= now) return undefined;
      const { setup_hash, setup_expires_ms, ...remaining } = previous;
      return remaining;
    });
    assert(claim.committed, 'REGISTRATION_TICKET_INVALID', INVALID_TICKET);
    try {
      await this.auth.createUser({ email: claim.value.email, password, emailVerified: true });
    } catch (error) {
      if (error.code === 'auth/email-already-exists') {
        throw new AppError('REGISTRATION_EXISTS', 'Địa chỉ này đã có tài khoản. Bạn có thể đăng nhập hoặc đặt lại mật khẩu.', 409);
      }
      throw new AppError('REGISTRATION_FAILED', 'Chưa thể tạo tài khoản. Hãy yêu cầu mã đăng ký mới.', 503);
    }
    return { ok: true };
  }
}

module.exports = { AccountRegistration };
