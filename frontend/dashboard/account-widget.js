'use strict';

module.exports = {
  startAccountTimers() {
    this.liveExpiryTimer=setInterval(()=>{
      const state=this.accountState;
      if(state?.livePreview && Date.now()-state.liveReceived>800) this.accountState={...state,livePreview:false,valid:false,pitch:null,relative:null,sensorStatus:[]};
    },200);
    this.accountTimer = setInterval(() => {
      if (this.accountAdapter) void this.accountDispatch({ kind: 'tick' });
      if (this.accountAction === 'verify') this.authClock = Date.now();
      void this.checkForUsbDevice();
    }, 1000);
    this.alertTimer = setInterval(() => {
      if (this.account && this.page === 'Settings' && !this.setupRequired) void this.loadAlerts();
      if (this.account && document.visibilityState === 'visible') void this.loadNotifications();
    }, 10000);
  },
  stopAccountTimers() {
    this.stopLivePose();
    clearInterval(this.liveExpiryTimer);
    clearInterval(this.accountTimer);
    clearInterval(this.alertTimer);
    this.accountVersion++;
  },
  accountClasses() { return /* ACCOUNT_CLIENT */; },
  accountApi(uid) {
    const { PostureApi } = this.accountClasses();
    return new PostureApi({ baseUrl: '/spt/account', fetchImpl: (url, options) => fetch(url, {
      ...options, cache: 'no-store', signal: options.signal ? AbortSignal.any([options.signal,AbortSignal.timeout(24000)]) : AbortSignal.timeout(24000),
      headers: { ...options.headers, ...(uid ? { 'X-SPT-Account': uid } : {}) }
    }) });
  },
  async loadAccount({ refresh = false } = {}) {
    const version = this.accountVersion;
    try {
      const profile = await this.accountApi(refresh ? this.account?.uid : undefined).request('/account/me');
      if (version !== this.accountVersion) return;
      if (this.account && this.account.uid !== profile.uid) this.clearAccount();
      const detached = this.account?.usb_paired && !profile.usb_paired;
      if (detached) {
        this.usbAutoPaused = true;
        this.usbPairingMessage = '';
      }
      this.account = profile;
      this.adminPreview = profile.role === 'admin' && (()=>{try{return sessionStorage.getItem('spt.admin.preview.'+profile.uid)==='1';}catch(_){return false;}})();
      if (!refresh || detached) void this.loadNotifications();
      if (!refresh) this.alertPrefs = { ...profile.preferences };
      if (!profile.devices.includes(this.accountDevice) || !this.accountAdapter) {
        this.selectAccountDevice(profile.devices[0] || '');
      }
      if (!refresh && this.page === 'Settings' && !this.setupRequired) void this.loadAlerts();
    } catch (error) {
      if (version !== this.accountVersion) return;
      if (error.status === 401) this.clearAccount();
      else this.accountError = error.message;
    } finally { this.accountLoading = false; }
  },
  clearAccount() {
    if(this.account?.uid)try{sessionStorage.removeItem('spt.admin.preview.'+this.account.uid);}catch(_){}
    this.adminPreview=false;
    this.notificationsEpoch++;
    this.notifications = [];
    this.notificationUnread = 0;
    this.notificationsOpen = false;
    this.notificationsLoading = false;
    this.notificationsBusy = false;
    this.notificationsError = '';
    this.account = null;
    this.selectAccountDevice('');
    this.alertPrefs = null;
    this.alertLog = [];
    this.accountPassword = '';
    this.accountPasswordConfirm = '';
    this.accountShowPassword = false;
    this.pairingCode = '';
    this.usbPairingMessage = '';
    this.usbLinkedElsewhere = false;
    this.usbAutoPaused = false;
  },
  selectAccountDevice(deviceId) {
    this.stopLivePose();
    this.accountVersion++;
    this.closeCalibrationPreview();
    this.calibrationStep=0;
    this.calibrationError = '';
    this.guideExpanded = false;
    this.targetConfirmed = false;
    this.calibrationTolerance = 10;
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
    if (!this.account || (!deviceId && !['History', 'Progress'].includes(this.page))) return;
    const uid = this.account.uid;
    const { BackendDashboard, LiveClient } = this.accountClasses();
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
    this.accountAdapter = globalThis.Vue.markRaw(new BackendDashboard({
      api,
      deviceId: this.page === 'History' ? undefined : deviceId || undefined,
      statusDeviceId: this.page === 'History' ? deviceId : undefined,
      personalCalibration: true,
      allHistory: this.page === 'History'
    }));
    if (deviceId && ['Dashboard','Settings'].includes(this.page)) {
      const adapter=this.accountAdapter;
      this.liveClient=new LiveClient({deviceId,uid,fetchImpl:api.fetch,
        onUnauthorized:()=>{if(version===this.accountVersion)this.clearAccount();},
        onFrame:frame=>{
          if(version!==this.accountVersion)return;
          const patch=adapter.acceptLive(frame);if(!patch)return;
          this.pendingLivePatch=patch;
          if(this.liveRenderFrame)return;
          this.liveRenderFrame=requestAnimationFrame(()=>{
            this.liveRenderFrame=0;
            if(version===this.accountVersion && this.accountState) this.accountState={...this.accountState,...this.pendingLivePatch};
          });
        }});
      void this.liveClient.run();
    }
    void this.accountDispatch({ kind: 'tick' });
  },
  async accountDispatch(payload) {
    const version = this.accountVersion;
    const adapter = this.accountAdapter;
    if (!adapter) return;
    const state = await adapter.handle(payload);
    if (version === this.accountVersion) this.accountState = { ...state, ...adapter.livePatch() };
  },
  stopLivePose() {
    this.liveClient?.stop();this.liveClient=null;
    if(this.liveRenderFrame)cancelAnimationFrame(this.liveRenderFrame);
    this.liveRenderFrame=0;this.pendingLivePatch=null;
  },
  handleLegacyRegistrationLink() {
    if (!window.location.hash.startsWith('#registration=')) return false;
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    if (this.account || this.accountLoading) this.clearAccount();
    this.accountLoading = false;
    this.changeAccountAction('expired');
    return true;
  },
  accountScreen() {
    return {
      login: { title: 'Đăng nhập', description: 'Dùng email và mật khẩu để mở Dashboard của bạn.', submit: 'Đăng nhập' },
      register: { title: 'Tạo tài khoản', description: 'Nhập email để nhận mã xác nhận trước khi đặt mật khẩu.', submit: 'Gửi mã xác nhận', step: 1 },
      verify: { title: 'Nhập mã xác nhận', description: 'Nếu có thể tiếp tục đăng ký, bạn sẽ nhận được mã 6 số qua email. Hãy kiểm tra cả thư rác.', submit: 'Xác nhận mã', step: 2 },
      setup: { title: 'Đặt mật khẩu', description: 'Email đã được xác minh. Đặt mật khẩu để kích hoạt tài khoản.', submit: 'Kích hoạt tài khoản', step: 3 },
      expired: { title: 'Phiên đăng ký không còn hiệu lực', description: 'Yêu cầu một mã mới để tiếp tục đăng ký.' },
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
    this.accountRegistrationCode = '';
    if (action !== 'setup') this.accountRegistrationTicket = '';
    this.$nextTick(() => this.$refs.accountHeading?.focus());
  },
  async requestRegistrationCode() {
    if (this.accountAction === 'verify' && this.accountResendSeconds > 0) return;
    await this.runAccountAction(async () => {
      await this.accountApi().request('/account/register', { method: 'POST', body: { email: this.accountEmail } });
      this.authClock = Date.now();
      this.accountResendAt = this.authClock + 60000;
      this.changeAccountAction('verify');
    });
  },
  async submitAccount() {
    const action = this.accountAction;
    if (action === 'register') return this.requestRegistrationCode();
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
        } else if (action === 'verify') {
          const result = await post('registration-confirm', { email: this.accountEmail, code: this.accountRegistrationCode });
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
        if (['REGISTRATION_TICKET_INVALID', 'REGISTRATION_FAILED'].includes(error.code)) {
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
        method: 'POST', body: { code: this.pairingCode.trim() }
      });
      this.pairingCode = '';
      await this.loadAccount();
      if (this.account?.devices.includes(paired.device_id) && this.accountDevice !== paired.device_id) this.selectAccountDevice(paired.device_id);
      await this.loadNotifications();
    });
  },
  async checkForUsbDevice() {
    const account = this.account;
    if (!account?.usb_pairing || this.usbAutoPaused || this.usbPairingPending || this.accountBusy ||
        document.visibilityState !== 'visible' || (!account.usb_paired && this.accountDevice && this.page !== 'Settings') ||
        Date.now() < this.nextUsbPairingCheck) return;
    const version = this.accountVersion;
    this.usbPairingPending = true;
    try {
      if (account.usb_paired) {
        await this.loadAccount({ refresh: true });
        return;
      }
      const paired = await this.accountApi(account.uid).request('/account/claim-usb', { method: 'POST', body: {} });
      if (this.accountVersion !== version) return;
      this.usbLinkedElsewhere = paired.linked_elsewhere === true;
      this.usbPairingMessage = this.usbLinkedElsewhere ? 'ESP32 cục bộ đã được ghép với tài khoản khác.' : '';
      if (!paired.device_id) return;
      await this.loadAccount();
      if (this.account?.uid !== account.uid || !this.account.devices.includes(paired.device_id)) return;
      if (this.accountDevice !== paired.device_id) this.selectAccountDevice(paired.device_id);
      await this.loadNotifications();
    } catch (error) {
      if (this.accountVersion !== version) return;
      if (error.status === 401) this.clearAccount();
      else this.usbPairingMessage = 'Chưa kiểm tra được cổng USB. Dashboard sẽ thử lại.';
    } finally {
      this.usbPairingPending = false;
      this.nextUsbPairingCheck = Date.now() + 4000;
    }
  },
  resumeUsbPairing() {
    this.usbAutoPaused = false;
    this.nextUsbPairingCheck = 0;
    this.accountNotice = '';
    void this.checkForUsbDevice();
  },
  openNotifications(open) {
    if (open) void this.loadNotifications();
  },
  async loadNotifications() {
    const uid = this.account?.uid;
    if (!uid || this.notificationsLoading) return;
    const epoch = this.notificationsEpoch;
    const revision = this.notificationsRevision;
    this.notificationsLoading = true;
    try {
      const result = await this.accountApi(uid).request('/account/notifications');
      if (uid !== this.account?.uid || epoch !== this.notificationsEpoch || revision !== this.notificationsRevision) return;
      this.notifications = result.items;
      this.notificationUnread = result.unread_count;
      this.notificationsError = '';
    } catch (error) {
      if (uid !== this.account?.uid || epoch !== this.notificationsEpoch) return;
      if (error.status === 401) this.clearAccount();
      else this.notificationsError = 'Chưa tải được thông báo. Vui lòng thử lại.';
    } finally {
      if (epoch === this.notificationsEpoch) this.notificationsLoading = false;
    }
  },
  async markNotificationsRead(notificationId) {
    const uid = this.account?.uid;
    const ids = this.notifications.filter(item => item.read_at_ms === null && (!notificationId || item.id === notificationId)).map(item => item.id);
    if (!uid || !ids.length || this.notificationsBusy) return;
    const epoch = this.notificationsEpoch;
    this.notificationsRevision++;
    this.notificationsBusy = true;
    try {
      const result = await this.accountApi(uid).request('/account/notifications/read', { method: 'POST', body: { ids } });
      if (uid !== this.account?.uid || epoch !== this.notificationsEpoch) return;
      this.notifications = result.items;
      this.notificationUnread = result.unread_count;
      this.notificationsError = '';
    } catch (error) {
      if (uid !== this.account?.uid || epoch !== this.notificationsEpoch) return;
      if (error.status === 401) this.clearAccount();
      else this.notificationsError = 'Chưa lưu được trạng thái đã đọc. Vui lòng thử lại.';
    } finally {
      if (epoch === this.notificationsEpoch) this.notificationsBusy = false;
    }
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
