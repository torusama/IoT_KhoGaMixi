'use strict';

module.exports = {
  startAccountTimers() {
    this.accountTimer = setInterval(() => {
      if (this.accountAdapter) void this.accountDispatch({ kind: 'tick' });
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
  async submitAccount() {
    const action = this.accountAction;
    await this.runAccountAction(async () => {
      await this.accountApi().request(`/account/${action}`, { method: 'POST', body: {
        email: this.accountEmail, ...(action === 'reset' ? {} : { password: this.accountPassword })
      } });
      if (action === 'login') await this.loadAccount();
      else {
        this.accountAction = 'login';
        this.accountNotice = action === 'reset' ? 'Nếu tài khoản tồn tại, Firebase sẽ gửi liên kết đặt lại mật khẩu.' :
          'Hãy mở email xác minh của Firebase rồi quay lại đăng nhập.';
      }
    });
    this.accountPassword = '';
  },
  async signOutAccount() {
    await this.runAccountAction(async () => {
      await this.accountApi().request('/account/logout', { method: 'POST', body: {} });
      this.clearAccount();
      this.accountEmail = '';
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
