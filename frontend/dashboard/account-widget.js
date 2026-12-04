'use strict';

module.exports = {
  startAccountTimers() {
    this.accountTimer = setInterval(() => {
      if (this.accountAdapter) void this.accountDispatch({ kind: 'tick' });
      if (this.accountAction === 'register-sent') this.authClock = Date.now();
    }, 1000);
    this.alertTimer = setInterval(() => {
      if (this.account && this.page === 'Settings') void this.loadAlerts();
    }, 10000);
  },
  stopAccountTimers() {
    clearInterval(this.accountTimer);
    clearInterval(this.alertTimer);
    this.accountVersion++;
  },
  accountClasses() { return /* ACCOUNT_CLIENT */; },
  accountApi(uid) {
    const { PostureApi } = this.accountClasses();
    return new PostureApi({ baseUrl: '/spt/account', fetchImpl: (url, options) => fetch(url, {
      ...options, cache: 'no-store', signal: AbortSignal.timeout(24000),
      headers: { ...options.headers, ...(uid ? { 'X-SPT-Account': uid } : {}) }
    }) });
  },
  async loadAccount() {
    const version = this.accountVersion;
    try {
      const profile = await this.accountApi().request('/account/me');
      if (version !== this.accountVersion) return;
      if (this.account && this.account.uid !== profile.uid) this.clearAccount();
      this.account = profile;
      this.alertPrefs = { ...profile.preferences };
      if (!profile.devices.includes(this.accountDevice) || !this.accountAdapter) {
        this.selectAccountDevice(profile.devices[0] || '');
      }
      if (this.page === 'Settings') void this.loadAlerts();
    } catch (error) {
      if (version !== this.accountVersion) return;
      if (error.status === 401) this.clearAccount();
      else this.accountError = error.message;
    } finally { this.accountLoading = false; }
  },
  clearAccount() {
    this.selectAccountDevice('');
    this.account = null;
    this.alertPrefs = null;
    this.alertLog = [];
    this.accountPassword = '';
    this.accountPasswordConfirm = '';
    this.accountShowPassword = false;
    this.pairingDevice = '';
    this.pairingCode = '';
  },
  selectAccountDevice(deviceId) {
    this.accountVersion++;
    this.disposeTrends();
    this.dispose3d();
    this.releaseModal();
    this.viewMode = '2d';
    this.accountDevice = deviceId;
    this.accountState = null;
    this.accountAdapter = null;
    this.chosenId = null;
    this.historyLinkRequested = false;
    this.viewDeviceId = null;
    this.viewNotice = '';
    this.localReference = null;
    this.displayDistances = null;
    if (!deviceId) return;
    const uid = this.account.uid;
    const { BackendDashboard } = this.accountClasses();
    const api = this.accountApi(uid);
    const version = this.accountVersion;
    const request = api.request.bind(api);
    api.request = async (...args) => {
      try { return await request(...args); }
      catch (error) {
        if (error.status === 401 && version === this.accountVersion) {
          this.clearAccount();
          this.accountError = error.message;
        }
        throw error;
      }
    };
    this.accountAdapter = globalThis.Vue.markRaw(new BackendDashboard({ api, deviceId }));
    void this.accountDispatch({ kind: 'tick' });
  },
  async accountDispatch(payload) {
    const version = this.accountVersion;
    const adapter = this.accountAdapter;
    if (!adapter) return;
    const state = await adapter.handle(payload);
    if (version === this.accountVersion) this.accountState = state;
  },
  readRegistrationLink() {
    const prefix = '#registration=';
    if (!window.location.hash.startsWith(prefix)) return false;
    const token = window.location.hash.slice(prefix.length);
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    if (this.account || this.accountLoading) this.clearAccount();
    this.accountLoading = false;
    this.accountRegistrationToken = token;
    this.changeAccountAction(/^[a-f0-9]{64}\.[A-Za-z0-9_-]{43}$/.test(token) ? 'verify' : 'expired');
    return true;
  },
  accountScreen() {
    return {
      login: { title: 'Đăng nhập', description: 'Dùng email và mật khẩu để mở Dashboard của bạn.', submit: 'Đăng nhập' },
      register: { title: 'Tạo tài khoản', description: 'Nhập email để nhận liên kết xác nhận trước khi đặt mật khẩu.', submit: 'Gửi liên kết xác nhận', step: 1 },
      'register-sent': { title: 'Kiểm tra hộp thư', description: 'Nếu có thể tiếp tục với địa chỉ này, bạn sẽ nhận được hướng dẫn qua email. Hãy kiểm tra cả thư rác.', step: 2 },
      verify: { title: 'Xác nhận email', description: 'Xác nhận rằng bạn muốn tiếp tục đăng ký bằng liên kết trong email.', submit: 'Xác nhận email', step: 2 },
      setup: { title: 'Đặt mật khẩu', description: 'Email đã được xác minh. Đặt mật khẩu để kích hoạt tài khoản.', submit: 'Kích hoạt tài khoản', step: 3 },
      expired: { title: 'Liên kết không còn hiệu lực', description: 'Yêu cầu một liên kết mới để tiếp tục đăng ký.' },
      activated: { title: 'Đã kích hoạt tài khoản', description: 'Bạn có thể đăng nhập bằng email và mật khẩu vừa đặt.' },
      reset: { title: 'Quên mật khẩu', description: 'Nhập email để yêu cầu liên kết đặt lại mật khẩu.', submit: 'Gửi liên kết đặt lại' },
      'reset-sent': { title: 'Kiểm tra hộp thư', description: 'Nếu tài khoản đủ điều kiện, bạn sẽ nhận được liên kết đặt lại mật khẩu qua email.' }
    }[this.accountAction];
  },
  changeAccountAction(action, clearEmail = false) {
    this.accountAction = action;
    this.accountError = '';
    this.accountNotice = '';
    if (clearEmail) this.accountEmail = '';
    this.accountPassword = '';
    this.accountPasswordConfirm = '';
    this.accountShowPassword = false;
    if (action !== 'verify') this.accountRegistrationToken = '';
    if (action !== 'setup') this.accountRegistrationTicket = '';
    this.$nextTick(() => this.$refs.accountHeading?.focus());
  },
  async submitAccount() {
    const action = this.accountAction;
    if (action === 'register-sent' && this.accountResendSeconds > 0) return;
    if (action === 'setup') {
      if (Array.from(this.accountPassword).length < 15) {
        this.accountError = 'Mật khẩu cần ít nhất 15 ký tự.';
        return;
      }
      if (this.accountPassword !== this.accountPasswordConfirm) {
        this.accountError = 'Hai mật khẩu chưa khớp.';
        return;
      }
    }
    await this.runAccountAction(async () => {
      const post = (endpoint, body) => this.accountApi().request(`/account/${endpoint}`, { method: 'POST', body });
      try {
        if (action === 'login') {
          await post('login', { email: this.accountEmail, password: this.accountPassword });
          this.accountPassword = '';
          this.accountShowPassword = false;
          await this.loadAccount();
        } else if (action === 'register' || action === 'register-sent') {
          await post('register', { email: this.accountEmail });
          this.authClock = Date.now();
          this.accountResendAt = this.authClock + 60000;
          this.changeAccountAction('register-sent');
        } else if (action === 'verify') {
          const result = await post('registration-confirm', { token: this.accountRegistrationToken });
          this.accountRegistrationTicket = result.ticket;
          this.accountEmail = result.email;
          this.changeAccountAction('setup');
        } else if (action === 'setup') {
          await post('registration-complete', { ticket: this.accountRegistrationTicket, password: this.accountPassword });
          this.changeAccountAction('activated');
        } else if (action === 'reset') {
          await post('reset', { email: this.accountEmail });
          this.changeAccountAction('reset-sent');
        }
      } catch (error) {
        if (['REGISTRATION_LINK_INVALID', 'REGISTRATION_FAILED'].includes(error.code)) {
          this.changeAccountAction('expired');
        } else if (error.code === 'REGISTRATION_EXISTS') {
          this.changeAccountAction('login');
          this.accountNotice = error.message;
        } else throw error;
      }
    });
  },
  async signOutAccount() {
    await this.runAccountAction(async () => {
      await this.accountApi().request('/account/logout', { method: 'POST', body: {} });
      this.clearAccount();
      this.changeAccountAction('login', true);
      this.accountNotice = 'Đã đăng xuất.';
    });
  },
  async pairAccountDevice() {
    await this.runAccountAction(async () => {
      const paired = await this.accountApi(this.account.uid).request('/account/claim', {
        method: 'POST', body: { device_id: this.pairingDevice.trim(), code: this.pairingCode.trim() }
      });
      this.pairingCode = '';
      this.pairingDevice = '';
      await this.loadAccount();
      if (this.account?.devices.includes(paired.device_id) && this.accountDevice !== paired.device_id) this.selectAccountDevice(paired.device_id);
      this.accountNotice = 'Đã ghép thiết bị với tài khoản.';
    });
  },
  async saveAlertPreferences() {
    await this.runAccountAction(async () => {
      this.alertPrefs = await this.accountApi(this.account.uid).request('/account/preferences', { method: 'POST', body: this.alertPrefs });
      this.accountNotice = 'Đã lưu cài đặt cảnh báo.';
    });
  },
  async loadAlerts() {
    const uid = this.account?.uid;
    if (!uid) return;
    try {
      const result = await this.accountApi(uid).request('/account/alerts');
      if (uid === this.account?.uid) this.alertLog = result.items;
    } catch (error) {
      if (uid === this.account?.uid && error.status === 401) this.clearAccount();
    }
  },
  async runAccountAction(action) {
    if (this.accountBusy) return;
    this.accountBusy = true;
    this.accountError = '';
    this.accountNotice = '';
    try { await action(); }
    catch (error) { this.accountError = error.message; if (error.status === 401) this.clearAccount(); }
    finally { this.accountBusy = false; }
  },
  alertStatus(value, retryAt) {
    if (value === 'pending' && retryAt) return 'Chờ thử lại';
    return { pending: 'Chờ gửi', sending: 'Đang gửi', accepted: 'Máy chủ email đã nhận', failed: 'Gửi thất bại',
      unknown: 'Chưa rõ kết quả gửi', skipped: 'Đã bỏ qua' }[value] || value;
  }
};
