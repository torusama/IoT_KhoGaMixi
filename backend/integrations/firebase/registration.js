'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { assert, AppError } = require('../../logic/errors');

const RESEND_MS = 60000;
const LINK_MS = 30 * 60000;
const SETUP_MS = 10 * 60000;
const IP_WINDOW_MS = 15 * 60000;
const MAX_IP_REQUESTS = 10;
const MAX_TRACKED_IPS = 4096;
const proof = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');

function splitProof(value) {
  const parts = typeof value === 'string' && /^([a-f0-9]{64})\.([A-Za-z0-9_-]{43})$/.exec(value);
  assert(parts, 'REGISTRATION_LINK_INVALID', 'Liên kết đã hết hạn hoặc không còn hiệu lực. Hãy yêu cầu liên kết mới.');
  return { path: `account_registrations/${parts[1]}`, key: parts[1], secretHash: hash(parts[2]) };
}

class AccountRegistration {
  constructor({ store, auth, send, origin, warn, now = Date.now }) {
    Object.assign(this, { store, auth, send, origin, warn, now });
    this.requests = new Map();
  }

  allowAddress(ip, now) {
    const current = this.requests.get(ip);
    if (current?.until > now) {
      if (current.count >= MAX_IP_REQUESTS) return false;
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

  async request(email, ip) {
    assert(this.send && this.origin, 'REGISTRATION_UNAVAILABLE', 'Chưa thể gửi liên kết đăng ký. Vui lòng thử lại sau.', 503);
    const now = this.now();
    if (!this.allowAddress(ip, now)) return { ok: true };
    const normalized = email.toLowerCase();
    const key = hash(normalized);
    const token = proof();
    const linkHash = hash(token);
    const saved = await this.store.transaction(`account_registrations/${key}`, previous => {
      if (previous && previous.requested_at_ms + RESEND_MS > now) return undefined;
      const activeSetup = previous?.setup_expires_ms > now ?
        { setup_hash: previous.setup_hash, setup_expires_ms: previous.setup_expires_ms } : {};
      return { ...activeSetup, email: normalized, requested_at_ms: now, link_hash: linkHash, link_expires_ms: now + LINK_MS };
    });
    if (saved.committed) {
      const url = new URL('/spt/dashboard', this.origin);
      url.hash = `registration=${key}.${token}`;
      setImmediate(() => this.deliver(normalized, url.href).catch(() => this.warn?.()));
    }
    return { ok: true };
  }

  async deliver(email, link) {
    try {
      await this.auth.getUserByEmail(email);
      return;
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    await this.send(email, link);
  }

  async confirm(token) {
    const { path, key, secretHash } = splitProof(token);
    const setup = proof();
    const setupHash = hash(setup);
    const now = this.now();
    const result = await this.store.transaction(path, previous => {
      if (previous?.link_hash !== secretHash || previous.link_expires_ms <= now) return undefined;
      return { email: previous.email, requested_at_ms: previous.requested_at_ms,
        setup_hash: setupHash, setup_expires_ms: now + SETUP_MS };
    });
    assert(result.committed, 'REGISTRATION_LINK_INVALID', 'Liên kết đã hết hạn hoặc không còn hiệu lực. Hãy yêu cầu liên kết mới.');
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
    assert(claim.committed, 'REGISTRATION_LINK_INVALID', 'Phiên đặt mật khẩu đã hết hạn. Hãy yêu cầu liên kết mới.');
    try {
      await this.auth.createUser({ email: claim.value.email, password, emailVerified: true });
    } catch (error) {
      if (error.code === 'auth/email-already-exists') {
        throw new AppError('REGISTRATION_EXISTS', 'Địa chỉ này đã có tài khoản. Bạn có thể đăng nhập hoặc đặt lại mật khẩu.', 409);
      }
      throw new AppError('REGISTRATION_FAILED', 'Chưa thể tạo tài khoản. Hãy yêu cầu liên kết đăng ký mới.', 503);
    }
    return { ok: true };
  }
}

module.exports = { AccountRegistration };
