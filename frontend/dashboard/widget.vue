<template>
<teleport v-if="accountMode && account && !accountLoading" to="#app-bar-actions">
  <v-menu v-model="notificationsOpen" location="bottom end" :offset="18" :close-on-content-click="false" @update:model-value="openNotifications">
    <template #activator="{ props }">
      <button v-bind="props" type="button" class="notification-trigger" :aria-label="notificationUnread ? 'Thông báo, '+notificationUnread+' chưa đọc' : 'Thông báo'" aria-haspopup="dialog">
        <v-icon icon="mdi-bell-outline" size="21" aria-hidden="true"></v-icon>
        <span v-if="notificationUnread" class="notification-badge" aria-hidden="true">{{notificationUnread > 99 ? '99+' : notificationUnread}}</span>
      </button>
    </template>
    <section class="notification-panel" role="dialog" aria-label="Thông báo">
      <header class="notification-heading"><h2>Thông báo</h2><button v-if="notificationUnread" type="button" :disabled="notificationsBusy" @click="markNotificationsRead()">Đọc tất cả</button></header>
      <p v-if="notificationsError" class="notification-feedback" role="alert">{{notificationsError}} <button type="button" @click="loadNotifications">Thử lại</button></p>
      <p v-if="notificationsLoading && !notifications.length" class="notification-empty" role="status">Đang tải thông báo…</p>
      <ul v-else-if="notifications.length" class="notification-list">
        <li v-for="notice in notifications" :key="notice.id">
          <button type="button" class="notification-item" :class="{'notification-item--unread': notice.read_at_ms===null}" :disabled="notificationsBusy" :aria-label="notice.message + (notice.read_at_ms===null ? ' — Chưa đọc' : ' — Đã đọc')" @click="markNotificationsRead(notice.id)">
            <v-icon :icon="notice.type==='usb_detached' ? 'mdi-usb-port' : 'mdi-check-circle-outline'" size="21" aria-hidden="true"></v-icon>
            <span><strong>{{notice.title}}</strong><span class="notification-message">{{notice.message}}</span><time :datetime="new Date(notice.created_at_ms).toISOString()">{{date(notice.created_at_ms)}}</time></span>
            <i v-if="notice.read_at_ms===null" class="notification-dot" aria-hidden="true"></i>
          </button>
        </li>
      </ul>
      <p v-else-if="!notificationsError" class="notification-empty">Chưa có thông báo.</p>
    </section>
  </v-menu>
  <v-menu location="bottom end" :offset="18" :close-on-content-click="false">
    <template #activator="{ props }">
      <button v-bind="props" type="button" class="account-menu-trigger" aria-label="Tài khoản" aria-haspopup="dialog">
        <v-icon icon="mdi-account-outline" size="19" aria-hidden="true"></v-icon>
        <span class="account-menu-label">Tài khoản</span>
        <v-icon icon="mdi-chevron-down" size="15" aria-hidden="true"></v-icon>
      </button>
    </template>
    <section class="account-menu-panel" role="dialog" aria-label="Tài khoản">
      <p class="account-email">{{account.email}}</p>
      <label v-if="account.devices.length">Thiết bị
        <select :value="accountDevice" @change="selectAccountDevice($event.target.value)">
          <option v-for="device in account.devices" :key="device" :value="device">{{device}}</option>
        </select>
      </label>
      <button type="button" class="account-logout" :disabled="accountBusy" @click="signOutAccount">Đăng xuất</button>
    </section>
  </v-menu>
</teleport>
<section v-if="accountMode && account && setupRequired" class="spt setup-stage setup-intro" aria-labelledby="setup-title">
  <span class="calibration-eyebrow">THIẾT LẬP CÁ NHÂN</span>
  <h1 id="setup-title">Thiết lập tư thế của bạn</h1>
  <p>Ghép ESP32, lấy mốc tư thế rồi bắt đầu đo.</p>
  <button v-if="account.role==='admin'" type="button" class="secondary admin-skip-setup" @click="skipSetupForTesting">Vào giao diện để kiểm thử</button>
  <ol class="setup-stepper" aria-label="Tiến trình thiết lập"><li class="setup-step-done"><span><v-icon icon="mdi-check" size="16" aria-hidden="true"></v-icon></span><b>Đăng nhập</b></li><li :class="{'setup-step-done':!!accountDevice}" :aria-current="!accountDevice?'step':undefined"><span><v-icon v-if="accountDevice" icon="mdi-check" size="16" aria-hidden="true"></v-icon><template v-else>2</template></span><b>Ghép thiết bị</b></li><li :aria-current="accountDevice?'step':undefined"><span>3</span><b>Lưu mốc tư thế</b></li></ol>
  <p v-if="accountDevice && !accountState" class="setup-loading" role="status">Đang kiểm tra thiết bị và mốc đã lưu…</p>
  <p v-if="accountState?.personalReference && !accountState.personalReferenceReady" class="setup-loading" role="status">Cấu hình cảm biến đã thay đổi. Hãy hiệu chỉnh lại mốc trước khi đo tiếp.</p>
  <a v-if="account.has_history" href="/spt/history">Xem các phiên đã lưu</a>
</section>
<div v-if="accountMode && (accountLoading || !account || showPairing || accountError || accountNotice)"
     class="spt account-shell" :class="{'account-shell--guest': !account}">
  <p v-if="accountLoading" class="account-loading" role="status">Đang kiểm tra đăng nhập…</p>
  <section v-else-if="!account" class="account-auth" aria-labelledby="account-auth-title">
    <div class="auth-content">
      <div class="auth-centered-brand"><span class="auth-centered-mark" aria-hidden="true"><v-icon icon="mdi-human-handsdown" size="21"></v-icon></span><span>Smart Posture Tracker</span></div>
      <nav v-if="['login','register'].includes(accountAction)" class="auth-switch" aria-label="Tài khoản">
        <button type="button" :aria-current="accountAction==='login'?'page':undefined" :disabled="accountBusy" @click="changeAccountAction('login')">Đăng nhập</button>
        <button type="button" :aria-current="accountAction==='register'?'page':undefined" :disabled="accountBusy" @click="changeAccountAction('register')">Đăng ký</button>
      </nav>
      <div class="auth-intro">
        <ol v-if="authScreen.step" class="auth-steps" aria-label="Tiến trình đăng ký">
          <li v-for="(label,index) in ['Nhập email','Xác minh','Đặt mật khẩu']" :key="label" :aria-current="authScreen.step===index+1?'step':undefined" :class="{'auth-step-done':authScreen.step>index+1}"><span>{{index+1}}</span>{{label}}</li>
        </ol>
        <h1 id="account-auth-title" ref="accountHeading" tabindex="-1">{{authScreen.title}}</h1>
        <p>{{authScreen.description}}</p>
      </div>
      <p v-if="accountError" class="alert auth-feedback" role="alert">{{accountError}}</p>
      <p v-if="accountNotice" class="notice auth-feedback" role="status">{{accountNotice}}</p>
      <form v-if="authScreen.submit" class="auth-form" @submit.prevent="submitAccount">
        <label v-if="['login','register','reset'].includes(accountAction)">Email
          <input v-model.trim="accountEmail" type="email" maxlength="254" autocomplete="username" placeholder="ban@vidu.vn" required>
        </label>
        <template v-if="accountAction==='verify'">
          <label>Email nhận mã
            <input :value="accountEmail" type="email" readonly>
          </label>
          <label>Mã xác nhận 6 số
            <input v-model.trim="accountRegistrationCode" class="auth-code-input" name="registration-code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>
          </label>
        </template>
        <label v-if="accountAction==='setup'">Email đã xác minh
          <input :value="accountEmail" type="email" autocomplete="username" readonly>
        </label>
        <div v-if="['login','setup'].includes(accountAction)" class="auth-password-field">
          <label for="account-password">Mật khẩu</label>
          <button v-if="accountAction==='login'" class="auth-text-action auth-forgot" type="button" :disabled="accountBusy" @click="changeAccountAction('reset')">Quên mật khẩu?</button>
          <div class="auth-password-control">
            <input id="account-password" v-model="accountPassword" :type="accountShowPassword?'text':'password'" :autocomplete="accountAction==='setup'?'new-password':'current-password'" :aria-describedby="accountAction==='setup'?'account-password-hint':undefined" maxlength="128" required>
            <button class="auth-text-action auth-password-toggle" type="button" :aria-label="accountShowPassword?'Ẩn mật khẩu':'Hiện mật khẩu'" :aria-pressed="accountShowPassword" @click="accountShowPassword=!accountShowPassword">{{accountShowPassword?'Ẩn':'Hiện'}}</button>
          </div>
          <small v-if="accountAction==='setup'" id="account-password-hint">Dùng ít nhất 15 ký tự. Bạn có thể dùng một cụm từ dễ nhớ.</small>
        </div>
        <label v-if="accountAction==='setup'">Nhập lại mật khẩu
          <input v-model="accountPasswordConfirm" :type="accountShowPassword?'text':'password'" autocomplete="new-password" maxlength="128" required>
        </label>
        <button class="auth-submit" type="submit" :disabled="accountBusy" :aria-busy="accountBusy">{{accountBusy?'Đang xử lý…':authScreen.submit}}</button>
      </form>
      <button v-if="accountAction==='activated'" type="button" class="auth-submit auth-standalone" @click="changeAccountAction('login')">Đến trang đăng nhập</button>
      <div v-if="accountAction==='verify'" class="auth-followup">
        <button class="auth-text-action" type="button" :disabled="accountBusy || accountResendSeconds>0" @click="requestRegistrationCode">{{accountResendSeconds>0?'Gửi lại sau '+accountResendSeconds+' giây':'Gửi lại mã'}}</button>
        <button class="auth-text-action" type="button" :disabled="accountBusy" @click="changeAccountAction('register', true)">Dùng email khác</button>
      </div>
      <div v-if="!['login','register','activated'].includes(accountAction)" class="auth-followup">
        <button v-if="accountAction==='expired'" type="button" class="auth-text-action" :disabled="accountBusy" @click="changeAccountAction('register')">Yêu cầu mã mới</button>
        <button type="button" class="auth-text-action" :disabled="accountBusy" @click="changeAccountAction('login')">Về đăng nhập</button>
      </div>
    </div>
  </section>
  <template v-else>
    <p v-if="accountError" class="alert" role="alert">{{accountError}}</p>
    <p v-if="accountNotice" class="notice" role="status">{{accountNotice}}</p>
    <section v-if="showPairing" class="card account-panel" aria-labelledby="pairing-title">
      <h2 id="pairing-title">Ghép nối ESP32</h2>
      <template v-if="account.usb_pairing">
        <p v-if="account.usb_paired">ESP32 đã được ghép với tài khoản này.</p>
        <template v-else-if="usbAutoPaused">
          <p>Cắm lại ESP32 bằng cáp USB dữ liệu để tiếp tục.</p>
          <button type="button" class="secondary" @click="resumeUsbPairing">Ghép lại ESP32</button>
        </template>
        <p v-else role="status">{{usbPairingMessage || 'Cắm ESP32 vào máy chạy Dashboard bằng cáp USB dữ liệu để tự ghép.'}}</p>
      </template>
      <form v-else class="account-form" @submit.prevent="pairAccountDevice">
        <label>Mã ghép nối<input v-model.trim="pairingCode" type="text" minlength="22" maxlength="22" autocomplete="off" autocapitalize="none" spellcheck="false" required></label>
        <button type="submit" :disabled="accountBusy">Ghép nối</button>
      </form>
    </section>
  </template>
</div>

<div class="spt" v-if="s && (!accountMode || (account && (accountDevice || adminPreview || archivedHistory)))" :class="{'setup-stage':setupRequired,'settings-page':page==='Settings'}">
  <template v-if="!setupRequired">
  <div class="page-topline"><span class="brand-caption">SMART POSTURE TRACKER</span><span class="banner" :class="{prod:page!=='Demo' && !s.simulated && s.mode!=='demo'}">{{page==='Demo'?'Demo · dữ liệu giả lập':accountMode && !accountDevice?'Chưa ghép thiết bị':s.mode==='demo'?'Demo giao diện':s.simulated?'Dữ liệu mô phỏng qua MQTT':s.diagnosticOnly?'Chẩn đoán cảm biến ESP32':s.mode==='connected'?'Dữ liệu qua MQTT':'Chưa kết nối thiết bị'}}</span></div>
  <div class="heading"><div><span class="eyebrow">{{page==='Dashboard'?'TỔNG QUAN':'SMART POSTURE TRACKER'}}</span><h1>{{title}}</h1><p class="page-description">{{page==='Demo'?'Chỉnh thông số MPU để thử mô hình, không cần mạch.':page==='Dashboard'?'Tư thế và số đo hiện tại.':page==='Tracking'?'Biểu đồ và trạng thái cảm biến theo thời gian thực.':page==='History'?'Các phiên đã lưu.':'Cấu hình thiết bị.'}}</p></div><div class="heading-date"><span>{{date(s.updated || Date.now()).split(',')[0]}}</span><span class="connection-pill" :class="{offline:page!=='Demo' && s.connection!=='online'}"><i></i>{{page==='Demo'?'Giả lập trên trình duyệt':s.mode==='demo'?'Thiết bị mô phỏng':s.connection==='online'?'Thiết bị đã kết nối':'Đang chờ thiết bị'}}</span></div></div>
  <div v-if="s.error" class="alert" role="alert">{{s.error}}</div><div v-if="s.notice" class="notice">{{s.notice}}</div><div v-if="viewNotice" class="notice" role="status">{{viewNotice}}</div>
  <p v-if="s.sessionDetailError" class="connection-note" role="status">Tạm thời chưa tải được chi tiết phiên. Hệ thống sẽ tự thử lại.</p>
  <div v-if="page==='Dashboard' || (page==='Demo' && !demoSetupRequired)" class="live-summary">
    <div class="live-summary-title"><h2>Tư thế ngồi của bạn</h2></div>
    <div class="live-session">
      <span class="live-time">{{s.connection==='online' && s.session==='active' && finite(s.started)?clockTime(Date.now()-s.started):'00:00'}}</span>
      <button v-if="s.connection!=='online'" class="session-action start-session" disabled>Chờ kết nối</button>
      <button v-else-if="s.saving" class="session-action" disabled>Đang lưu phiên…</button>
      <button v-else-if="s.session!=='active'" class="session-action start-session" @click="startSession" :disabled="!!s.pending || s.session!=='idle' || !(s.diagnosticOnly?s.diagnosticSensorReady:s.valid) || s.connection!=='online' || (accountMode && (!sessionReference || calibrationCapturing))">{{s.pending?'Đang chờ…':accountMode && !sessionReference?'Hiệu chỉnh mốc trước':'Bắt đầu kiểm tra'}}</button>
      <button v-else class="session-action stop-session" @click="command('STOP_SESSION')" :disabled="!!s.pending || s.connection!=='online'">{{s.pending?'Đang chờ…':'Kết thúc'}}</button>
    </div>
  </div>
  </template>
  <div v-if="setupRequired && s.error" class="alert" role="alert">{{s.error}} <button type="button" class="secondary" @click="accountDispatch({kind:'tick'})">Thử lại</button></div>
  <section v-if="(page==='Demo' && s.session==='idle') || (accountMode && accountDevice && (setupRequired || page==='Settings' || (page==='Dashboard' && s.session==='idle')))" class="personal-calibration" :class="{'personal-calibration--saved':!!sessionReference}" aria-labelledby="personal-calibration-title">
    <header class="calibration-heading">
      <div><span v-if="!setupRequired" class="calibration-eyebrow">{{page==='Demo'?'MỐC GIẢ LẬP':'MỐC CÁ NHÂN'}}</span><h2 id="personal-calibration-title">{{sessionReference?'Đã lưu tư thế chuẩn':'Hiệu chỉnh tư thế chuẩn'}}</h2><p>{{sessionReference?'Mốc cá nhân dùng để so sánh khi đo.':'Ngồi theo hướng dẫn, rồi giữ yên để lấy mốc.'}}</p><p v-if="sessionReference && !guideExpanded && !calibrationCapturing" class="calibration-saved-status"><v-icon :icon="page==='Demo'?'mdi-monitor':'mdi-cloud-check-outline'" size="16" aria-hidden="true"></v-icon><span>{{page==='Demo'?'Mốc Demo trên trình duyệt':'Đã lưu theo tài khoản'}} <span class="calibration-saved-date">· {{date(sessionReference.timestamp)}}</span></span></p></div>
    </header>
    <p v-if="page==='Settings' && account.usb_pairing" class="calibration-device-status"><v-icon icon="mdi-usb-port" size="16" aria-hidden="true"></v-icon> {{account.usb_paired ? 'ESP32 đã ghép với tài khoản' : (usbPairingMessage || 'Đang chờ ESP32 qua USB…')}}</p>
    <p v-else-if="page==='Settings' && accountDevice" class="calibration-device-status"><v-icon icon="mdi-chip" size="16" aria-hidden="true"></v-icon> Thiết bị {{accountDevice}} đã ghép với tài khoản</p>
    <div v-if="!sessionReference || guideExpanded || calibrationCapturing" class="calibration-wizard">
      <ol class="calibration-wizard-steps" aria-label="Các bước chuẩn bị tư thế">
        <li v-for="(step,index) in calibrationGuide" :key="step.title" :class="{'wizard-step-done':calibrationStep>index}" :aria-current="calibrationStep===index?'step':undefined"><button type="button" :disabled="index>calibrationStep || calibrationCapturing" @click="calibrationStep=index"><span><v-icon v-if="calibrationStep>index" icon="mdi-check" size="16" aria-hidden="true"></v-icon><template v-else>{{index+1}}</template></span>{{step.short}}</button></li>
      </ol>
      <div v-if="calibrationStep<3" :key="calibrationStep" class="calibration-step-panel" :data-step="calibrationStep" aria-live="polite">
        <div class="calibration-step-illustration"><v-icon :icon="calibrationGuide[calibrationStep].icon" size="64" aria-hidden="true"></v-icon></div>
        <div class="calibration-step-copy"><span class="calibration-eyebrow">BƯỚC {{calibrationStep+1}} / 3</span><h3>{{calibrationGuide[calibrationStep].title}}</h3><p>{{calibrationGuide[calibrationStep].description}}</p><div class="calibration-wizard-actions"><button v-if="calibrationStep>0" type="button" class="secondary calibration-back" @click="calibrationStep--">Quay lại</button><button type="button" class="calibration-next" @click="nextCalibrationStep">{{calibrationStep===2?'Xem tư thế 3D':'Tiếp tục'}}<v-icon icon="mdi-arrow-right" size="17" aria-hidden="true"></v-icon></button></div></div>
      </div>
      <div v-else class="calibration-wizard-ready"><v-icon icon="mdi-check" size="26" aria-hidden="true"></v-icon><div><h3>Đã sẵn sàng xem tư thế</h3><p>Mở mô hình 3D để kiểm tra và lưu mốc của bạn.</p></div><button type="button" class="calibration-open" @click="openCalibrationPreview">Mở mô hình 3D</button></div>
      <p v-if="referenceBlock && !calibrationModalOpen" class="seated-setup-hint" role="status">{{referenceBlock}}</p>
      <p v-if="calibrationCapturing && !calibrationModalOpen" class="seated-setup-hint" role="status">{{captureLabel}}</p>
      <details class="calibration-help"><summary>Về mốc tư thế cá nhân</summary><p>Mốc là tư thế bạn tự chọn để tham chiếu. Vẫn nên đổi tư thế và vận động thường xuyên.</p><p class="calibration-sources">Tham khảo: <a href="https://www.osha.gov/etools/computer-workstations/positions" target="_blank" rel="noopener">OSHA</a><span> · </span><a href="https://www.hse.gov.uk/msd/dse/work-routine.htm" target="_blank" rel="noopener">HSE</a></p></details>
    </div>
    <template v-else><div class="calibration-saved-angles"><div v-for="(angle,index) in sessionReference.pitch" :key="index"><span>P{{index+1}}</span><strong>{{degrees(angle)}}</strong></div></div><div class="calibration-saved-footer"><p class="calibration-saved-help">Đổi vị trí đai hoặc cách ngồi? Hãy lấy lại mốc.</p><button type="button" class="secondary calibration-edit" @click="toggleSeatedGuide"><v-icon icon="mdi-pencil-outline" size="16" aria-hidden="true"></v-icon> Hiệu chỉnh lại</button></div></template>
  </section>
    <section v-if="page==='Settings' && alertPrefs && !setupRequired" class="card account-panel settings-email-panel">
      <h2>Cảnh báo qua email</h2>
      <p>Gửi đến {{account.email}} khi độ lệch tư thế vượt ngưỡng liên tục trong một phiên đo thật.</p>
      <p class="muted">Thay đổi áp dụng từ phiên đo tiếp theo.</p>
      <p v-if="!account.mail_configured" class="muted">Máy chủ chưa cấu hình gửi email.</p>
      <form class="account-form" @submit.prevent="saveAlertPreferences">
        <label><input v-model="alertPrefs.enabled" type="checkbox" :disabled="!account.mail_configured && !alertPrefs.enabled"><span class="checkbox-mark" aria-hidden="true"><v-icon icon="mdi-check" size="15"></v-icon></span> Bật cảnh báo</label>
        <label>Ngưỡng lệch (°)<input v-model.number="alertPrefs.threshold_deg" type="number" min="1" max="90" step="1" required></label>
        <label>Thời gian liên tục (giây)<input v-model.number="alertPrefs.hold_seconds" type="number" min="30" max="3600" step="1" required></label>
        <button type="submit" :disabled="accountBusy">Lưu cảnh báo</button>
      </form>
      <h3>Cảnh báo gần đây</h3>
      <ul v-if="alertLog.length" class="account-alerts"><li v-for="alert in alertLog" :key="alert.alert_id"><span>{{date(alert.created_at_ms)}} · {{alert.device_id}}<template v-if="alert.attempts"> · {{alert.attempts}} lần thử</template></span><b>{{alertStatus(alert.status, alert.retry_at_ms)}}</b></li></ul>
      <p v-else class="muted">Chưa có cảnh báo.</p>
    </section>
  <teleport to="body">
    <div v-if="calibrationModalOpen" class="spt posture-modal-backdrop calibration-modal-backdrop" @click.self="closeCalibrationPreview">
      <section ref="calibrationDialog" class="posture-modal calibration-modal" role="dialog" aria-modal="true" aria-labelledby="calibration-dialog-title" tabindex="-1">
        <header class="posture-modal-header"><div><span class="calibration-eyebrow">TƯ THẾ TRỰC TIẾP · {{readySensors}}/4 CẢM BIẾN</span><h2 id="calibration-dialog-title">{{calibrationSaved?'Đã lưu tư thế chuẩn':'Xem tư thế & lưu mốc'}}</h2></div><button type="button" class="modal-icon-button calibration-close" @click="closeCalibrationPreview" aria-label="Đóng cửa sổ hiệu chỉnh"><v-icon icon="mdi-close" size="21" aria-hidden="true"></v-icon></button></header>
        <div class="posture-modal-stage calibration-model-stage"><div v-if="curve" ref="calibration3dHost" class="posture-3d-canvas" role="img" aria-label="Mô hình 3D trực tiếp khi hiệu chỉnh"></div><div v-else class="curve-empty"><h3>{{s.connection!=='online'?'Đang chờ ESP32':'Chờ đủ bốn cảm biến'}}</h3><p>Kết nối đủ cảm biến để xem và lấy mốc.</p></div><div v-if="view3dError" class="posture-3d-error" role="alert">{{view3dError}} <button type="button" class="secondary" @click="sync3d">Thử lại 3D</button></div><button v-if="curve" type="button" class="posture-3d-reset" @click="reset3d">Đặt lại góc nhìn</button><span v-if="curve" class="posture-3d-hint">Kéo để xoay · 3D</span></div>
        <div class="calibration-modal-bottom">
          <figure class="posture-thumbnail calibration-2d"><figcaption>Góc nhìn 2D</figcaption><svg v-if="curve" class="calibration-figure" v-bind="{viewBox:curve.viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Hình 2D đối chiếu khi hiệu chỉnh"><path :d="curve.bodyPath" class="body-silhouette"/><path :d="curve.path" class="livepath"/><circle v-for="(point,index) in curve.points" :key="index" :cx="point[0]" :cy="point[1]" r="5" :fill="colors[3-index]"/></svg><p v-else>Chưa đủ dữ liệu</p></figure>
          <div class="calibration-modal-controls"><div class="calibration-readings"><div v-for="(_,index) in [0,1,2,3]" :key="index"><span :style="{color:colors[index]}">P{{index+1}}</span><strong>{{degrees(s.pitch?.[index])}}</strong></div></div>
            <div v-if="page==='Demo' && !calibrationSaved" class="demo-calibration-inputs"><label v-for="(_,index) in [0,1,2,3]" :key="index">P{{index+1}}<input type="number" min="-90" max="90" step="1" v-model.number="demoPitch[index]" @input="onDemoPitchInput" :aria-label="'Góc giả lập P'+(index+1)"></label><p>Mốc Demo dùng góc giả lập và lưu trên trình duyệt.</p></div>
            <div v-if="calibrationSaved" class="calibration-save-success" role="status"><span class="success-check"><v-icon icon="mdi-check" size="20" aria-hidden="true"></v-icon></span><div><strong>{{page==='Demo'?'Đã lưu mốc Demo':'Đã lưu vào tài khoản'}}</strong><p>Mốc này sẽ được dùng để so sánh khi đo.</p></div><button type="button" class="calibration-finish" @click="closeCalibrationPreview">Hoàn tất</button></div>
            <template v-else><label class="seated-confirmation calibration-confirm"><input type="checkbox" v-model="targetConfirmed" :disabled="!!referenceBlock"><span class="checkbox-mark" aria-hidden="true"><v-icon icon="mdi-check" size="15"></v-icon></span> Tôi đã ngồi thoải mái và sẵn sàng lấy mốc.</label><p v-if="referenceBlock" class="seated-setup-hint" role="status">{{referenceBlock}}</p><p v-if="calibrationError || s.personalCapture?.status==='error'" class="calibration-error" role="alert">{{calibrationError || s.personalCapture.message}}</p><label v-if="page==='Settings'" class="calibration-tolerance">Ngưỡng so sánh (°)<input type="number" v-model.number="calibrationTolerance" min="1" max="45" :disabled="calibrationCapturing"><span>Lưu cùng mốc mới.</span></label><div class="calibration-actions"><button type="button" class="seated-capture" @click="saveReference" :disabled="!!referenceBlock || !targetConfirmed">{{calibrationCapturing?'Đang lấy mốc…':'Hiệu chỉnh & lưu mốc'}}</button><span v-if="!calibrationCapturing && page!=='Demo'"><v-icon icon="mdi-timer-outline" size="14" aria-hidden="true"></v-icon> Giữ yên 5 giây</span></div><div v-if="calibrationCapturing" class="seated-capture-progress" role="status"><p>{{captureLabel}} · {{((s.personalCapture?.stable_ms || 0)/1000).toFixed(1)}} / 5 giây</p><progress :value="s.personalCapture?.stable_ms || 0" max="5000" aria-label="Thời gian ổn định để lấy mốc"></progress></div></template>
          </div>
        </div>
      </section>
    </div>
  </teleport>
  <template v-if="!setupRequired && !demoSetupRequired">
  <section v-if="(accountMode && page==='Dashboard' || page==='Demo') && sessionReference" class="personal-comparison" :class="{'personal-comparison--away':s.valid && maxDifference && maxDifference.value > (sessionReference.tolerance_deg || 10)}" aria-label="So sánh với tư thế chuẩn cá nhân">
    <div class="personal-comparison-heading"><div><span class="calibration-eyebrow">SO VỚI MỐC CÁ NHÂN</span><h2>{{!s.valid?'Đang chờ số đo hợp lệ':maxDifference && maxDifference.value > (sessionReference.tolerance_deg || 10)?'Đang lệch khỏi mốc':'Đang gần tư thế chuẩn'}}</h2></div><p>Ngưỡng so sánh {{sessionReference.tolerance_deg || 10}}°</p></div>
    <div class="personal-deltas"><div v-for="(angle,index) in sessionReference.pitch" :key="index"><span :style="{color:colors[index]}">P{{index+1}}</span><strong>{{s.valid?degrees(differences[index]):'—'}}</strong><small>Hiện tại {{degrees(s.pitch?.[index])}} · Mốc {{degrees(angle)}}</small></div></div>
  </section>
  <section v-if="!accountMode && page!=='Demo' && (page==='Settings' || (page==='Dashboard' && s.session==='idle'))" class="seated-setup" :class="{'seated-setup-settings':page==='Settings'}" aria-labelledby="seated-setup-title">
    <div class="seated-setup-heading">
      <div>
        <h2 id="seated-setup-title">{{referencePitch ? 'Tư thế ngồi đã lưu' : 'Thiết lập tư thế mục tiêu'}}</h2>
        <p class="seated-setup-status" role="status">{{referenceStatus}}</p>
      </div>
      <button v-if="page==='Dashboard' && referencePitch" type="button" class="secondary seated-setup-toggle" aria-controls="seated-setup-guide" :aria-expanded="guideOpen" @click="toggleSeatedGuide">{{guideOpen?'Ẩn hướng dẫn':'Thiết lập lại mục tiêu'}}</button>
    </div>
    <div v-show="guideOpen" id="seated-setup-guide" class="seated-setup-guide">
      <div class="seated-setup-footer">
        <div>
          <ol class="seated-steps">
            <li><b>Chỉnh ghế.</b> Đỡ lưng dưới bằng tựa ghế và đặt hai bàn chân vững trên sàn hoặc bệ kê.</li>
            <li><b>Chỉnh cách ngồi.</b> Giữ đường cong tự nhiên của lưng. Để thân gần thẳng đứng hoặc ngả nhẹ vào tựa ghế, thả lỏng vai và để đầu, cổ thẳng hàng với thân.</li>
            <li><b>Ghi tư thế mục tiêu.</b> Kiểm tra đai cảm biến, xác nhận bên dưới rồi giữ yên sau khi bấm lưu.</li>
          </ol>
          <label class="seated-confirmation"><input type="checkbox" v-model="targetConfirmed" :disabled="!!referenceBlock"><span class="checkbox-mark" aria-hidden="true"><v-icon icon="mdi-check" size="15"></v-icon></span> Tôi đã chỉnh ghế và cách ngồi theo hướng dẫn</label>
          <p v-if="referenceBlock" class="seated-setup-hint">{{referenceBlock}}</p>
        </div>
        <button type="button" class="seated-capture" @click="saveReference" :disabled="!!referenceBlock || !targetConfirmed">Lưu tư thế mục tiêu</button>
      </div>
      <div v-if="s.referenceCapture" class="seated-capture-progress" role="status">
        <p>{{captureLabel}} · {{(s.referenceCapture.stable_ms/1000).toFixed(1)}} / {{(s.referenceCapture.required_ms/1000).toFixed(1)}} giây</p>
        <progress :value="s.referenceCapture.stable_ms" :max="s.referenceCapture.required_ms" aria-label="Thời gian cảm biến ổn định"></progress>
      </div>
      <button v-if="localReference && !sessionReference" type="button" class="reference-clear" @click="clearViewReference">Xóa tư thế lưu trên trình duyệt</button>
      <div v-if="page==='Settings'" class="seated-sources">
        <a href="https://www.orthoinfo.org/bodypart/back/spine-basics/" target="_blank" rel="noopener">Đường cong tự nhiên của cột sống (AAOS)</a>
        <a href="https://www.osha.gov/etools/computer-workstations/positions/" target="_blank" rel="noopener">Cách ngồi khi làm việc với máy tính (OSHA)</a>
      </div>
    </div>
  </section>
  <template v-if="page==='Dashboard' || page==='Demo'">
    <p v-if="s.connection!=='online' && s.session==='active'" class="connection-note">Mất kết nối. Chưa thể xác nhận phiên còn đang đo.</p>
    <div class="live-workspace has-profile-comparison">
      <div class="posture-view">
        <div class="view-head"><div><h2>Đường lưng</h2><span v-if="viewMode==='3d'">Mô phỏng tư thế ngồi</span></div><div class="posture-view-tabs" role="group" aria-label="Chế độ hiển thị"><button @click="setViewMode('2d')" :class="{active:viewMode==='2d'}" :aria-pressed="viewMode==='2d'">2D</button><button @click="setViewMode('3d')" :class="{active:viewMode==='3d'}" :aria-pressed="viewMode==='3d'">3D</button></div></div>
        <div class="posture-panels">
          <figure class="profile-panel">
            <figcaption>Hình lưng hiện tại</figcaption>
            <div v-if="curve" class="curve-stage profile-stage">
              <svg v-bind="{viewBox:curve.viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Đường lưng nhìn từ bên hông, ước lượng từ bốn cảm biến">
                <path :d="curve.backRibbon" class="back-ribbon" aria-hidden="true"/>
                <path :d="curve.path" class="back-underlay" aria-hidden="true"/>
                <path :d="curve.bodyPath" class="body-silhouette" aria-hidden="true"/>
                <path :d="curve.shoulderPath" class="body-detail" aria-hidden="true"/>
                <path :d="curve.path" class="livepath"/>
                <g v-for="(point,index) in curve.points" :key="index" class="sensor-marker" :class="{highlighted:activeSensor===3-index}" @mouseenter="activeSensor=3-index" @mouseleave="activeSensor=null">
                  <circle :cx="point[0]" :cy="point[1]" r="8" class="sensor-halo" :style="{stroke:colors[3-index]}"/>
                  <circle :cx="point[0]" :cy="point[1]" r="3.8" class="sensor-dot" :style="{fill:colors[3-index]}"/>
                  <text :x="point[0]-13" :y="point[1]+4" text-anchor="end" class="sensor-name">P{{4-index}}</text>
                </g>
              </svg>
            </div>
            <div v-else class="curve-stage curve-empty profile-stage"><h3>{{s.connection!=='online'?'Chưa kết nối':'Chưa đủ dữ liệu'}}</h3><p>{{s.valid?'Kiểm tra hướng gắn cảm biến.':'Cần bốn cảm biến để dựng hình.'}}</p></div>
          </figure>
          <figure class="profile-panel">
            <figcaption>So sánh đường lưng</figcaption>
            <div v-if="comparisonPlot" class="comparison-stage">
              <svg class="comparison-chart" viewBox="0 0 340 359" role="img" :aria-label="refCurve && showSavedCurve?'Biểu đồ đường lưng hiện tại và đường lưng đã lưu cùng gốc P4':'Biểu đồ đường lưng hiện tại tính từ P4'">
                <g v-for="tick in comparisonPlot.xTicks" :key="'x'+tick.label" class="comparison-tick">
                  <line :x1="tick.position" :x2="tick.position" :y1="comparisonPlot.plot.top" :y2="comparisonPlot.plot.bottom"/>
                  <text :x="tick.position" :y="comparisonPlot.plot.bottom+16" text-anchor="middle">{{tick.label}}</text>
                </g>
                <g v-for="tick in comparisonPlot.yTicks" :key="'y'+tick.label" class="comparison-tick">
                  <line :x1="comparisonPlot.plot.left" :x2="comparisonPlot.plot.right" :y1="tick.position" :y2="tick.position"/>
                  <text :x="comparisonPlot.plot.left-7" :y="tick.position+4" text-anchor="end">{{tick.label}}</text>
                </g>
                <path :d="`M${comparisonPlot.plot.left} ${comparisonPlot.plot.top}V${comparisonPlot.plot.bottom}H${comparisonPlot.plot.right}`" class="comparison-axes"/>
                <text x="189" y="351" text-anchor="middle" class="comparison-axis-label">Dịch ngang ({{comparisonPlot.unit}})</text>
                <text x="13" y="166" text-anchor="middle" transform="rotate(-90 13 166)" class="comparison-axis-label">Độ cao từ P4 ({{comparisonPlot.unit}})</text>
                <g :transform="comparisonPlot.transform">
                  <g v-if="refCurve && showSavedCurve">
                    <path :d="refCurve.path" class="refline" vector-effect="non-scaling-stroke"/>
                    <circle v-for="(point,index) in refCurve.points" :key="'saved'+index" :cx="point[0]" :cy="point[1]" :r="comparisonPlot.markerRadius*1.5" class="comparison-reference-point" vector-effect="non-scaling-stroke"/>
                  </g>
                  <path :d="curve.path" class="comparison-current" vector-effect="non-scaling-stroke"/>
                  <circle v-for="(point,index) in curve.points" :key="'now'+index" :cx="point[0]" :cy="point[1]" :r="comparisonPlot.markerRadius" class="comparison-current-point"/>
                </g>
              </svg>
            </div>
            <div v-else class="comparison-stage comparison-empty">Chờ dữ liệu để vẽ đường lưng.</div>
            <div v-if="comparisonPlot" class="view-legend posture-legend">
              <span><i class="legend-line" aria-hidden="true"></i> Đường lưng hiện tại</span>
              <label v-if="refCurve" class="comparison-toggle"><input type="checkbox" v-model="showSavedCurve"><span class="checkbox-mark" aria-hidden="true"><v-icon icon="mdi-check" size="15"></v-icon></span><i class="legend-line reference" aria-hidden="true"></i> Hiện tư thế đã lưu</label>
            </div>
            <p v-if="comparisonPlot" class="comparison-note">{{refCurve?(showSavedCurve?'Hai đường có thể chồng lên nhau khi tư thế gần giống.':'Đang xem riêng đường lưng hiện tại.'):'Chưa có tư thế đã lưu để so sánh.'}}<template v-if="comparisonPlot.unit==='%'"> Tỷ lệ theo chiều dài đai.</template></p>
          </figure>
        </div>
        <div class="view-bottom">
          <span>{{drawingScale.measured?'Khoảng cách: '+drawingScale.values.join(' / ')+' mm':'Khoảng cách quy ước'}}</span>
          <a v-if="page==='Demo'" href="#demo-controls" @click.prevent="demoControlsOpen=true">Chỉnh</a>
          <a v-else href="./settings">{{drawingScale.measured?'Chỉnh':'Nhập khoảng cách'}}</a>
          <span>Đường lưng ước lượng từ góc cảm biến</span>
        </div>
      </div>
      <div class="live-details">
        <div class="live-details-heading"><h2>{{s.session==='stopping'?'Mẫu cuối trong phiên':'Cảm biến'}} <span class="sensor-count" :class="{offline:s.connection!=='online' || readySensors<4}" role="status">{{s.connection==='online'?readySensors+' / 4':'Mất kết nối'}}</span></h2><a href="#tracking-chart">Xem biểu đồ</a></div>
        <div class="live-readings"><button v-for="(name,index) in regionNames" :key="name" class="live-reading" :class="{selected:activeSensor===index}" @mouseenter="activeSensor=index" @mouseleave="activeSensor=null" @focus="activeSensor=index" @blur="activeSensor=null"><span class="reading-index" :style="{'--sensor-color':colors[index]}">P{{index+1}}</span><span class="reading-name">{{name}}<small v-if="s.sensorStatus?.[index]!=='ok'">{{sensorQuality(index)}}</small></span><strong>{{finite(s.pitch?.[index])?signed(s.pitch[index])+'°':'—'}}</strong></button></div>
        <div v-if="page!=='Demo' && referencePitch" class="live-insight"><span>{{sessionReference?'Mức lệch tổng hợp 4 cảm biến so với tư thế đã lưu (RMS)':'Mức lệch tổng hợp 4 cảm biến so với mốc trên trình duyệt (RMS)'}}</span><strong>{{degrees(referenceChangeRms)}}</strong></div>
        <p v-if="s.mode==='connected' && !sessionReference" class="monitor-note">Phiên chỉ ghi góc. Thống kê vượt ngưỡng, nhắc rung và email cần mốc lưu trên ESP32.</p>
        <div v-if="page==='Demo'" class="live-insight"><div><span>Độ nghiêng</span><strong>{{curve?signed(curve.lean)+'°':'—'}}</strong></div><div><span>{{comparisonMode==='personal'&&referencePitch?'Lệch so với mốc':'Lệch so với 0°'}}</span><strong>{{maxDifference?fmt(maxDifference.value)+'°':'—'}}</strong></div></div>
      </div>
    </div>
    <details class="bending-details"><summary>Góc giữa các vùng lưng</summary><div class="bending-measures"><div v-for="(name,index) in ['P1 – P2','P2 – P3','P3 – P4']" :key="name"><span>{{name}}</span><strong>{{finite(relativeAngles[index])?signed(relativeAngles[index])+'°':'—'}}</strong></div></div></details>
    <details v-if="s.mode==='demo' && page!=='Demo'" class="simulation-tools"><summary>Tùy chọn trải nghiệm</summary><div class="actions"><button class="secondary" v-for="scenario in scenarios" :key="scenario[0]" @click="dispatch({kind:'scenario',value:scenario[0]})">{{scenario[1]}}</button></div></details>
  </template>
  <template v-if="page==='Demo'"><teleport to="body"><div class="spt demo-floating-tools">
      <button class="demo-controls-toggle" @click="demoControlsOpen=!demoControlsOpen" :aria-expanded="demoControlsOpen" aria-controls="demo-controls">{{demoControlsOpen?'Đóng bộ điều chỉnh':'Điều chỉnh demo'}}</button>
      <section v-show="demoControlsOpen" id="demo-controls" class="card demo-3d-controls" aria-label="Bộ điều chỉnh demo"><h2>Bảng điều khiển demo</h2><p>Thay thông số để thử toàn bộ giao diện Tổng quan. Các số đo, mô hình 2D/3D và mốc so sánh cùng cập nhật theo dữ liệu này.</p>
        <div class="demo-playback"><button @click="toggleDemoPlayback" :aria-pressed="demoPlaying">{{demoPlaying?'Tạm dừng dữ liệu':'Chạy dữ liệu P1–P4'}}</button><label>Tốc độ <input type="range" min="0.25" max="2" step="0.25" v-model.number="demoSpeed" aria-label="Tốc độ dữ liệu giả"><span>{{demoSpeed}}×</span></label></div>
        <div class="demo-history-tools"><h3>Lịch sử phiên</h3><button class="secondary demo-history-generate" :disabled="demoHistoryGenerating" @click="generateDemoHistory(true)"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 7h.01M17 7h.01M12 12h.01M7 17h.01M17 17h.01"/></svg>{{demoHistoryGenerating?'Đang tạo dữ liệu…':'Tạo dữ liệu phiên ngẫu nhiên'}}</button><small>14 phiên giả lập · Cập nhật biểu đồ tự động</small></div>
        <div class="demo-control-grid"><div><h3>Góc pitch MPU</h3>
        <div class="actions"><button class="secondary" @click="demoPreset('straight')">Thẳng</button><button class="secondary" @click="demoPreset('c')">Cong C</button><button class="secondary" @click="demoPreset('s')">Cong S</button></div>
        <label class="demo-slider" v-for="(name,index) in regionNames" :key="name"><span><b>P{{index+1}} · {{name}}</b><strong>{{demoPitch[index]}}°</strong></span><input type="range" min="-90" max="90" step="1" v-model.number="demoPitch[index]" @input="onDemoPitchInput" :aria-label="'Pitch P'+(index+1)"></label>
        </div><div><h3>Khoảng cách cảm biến</h3><label class="demo-slider" v-for="index in 3" :key="index"><span><b>P{{index}} – P{{index+1}}</b><strong>{{demoDistances[index-1]}} mm</strong></span><input type="range" min="30" max="300" step="1" v-model.number="demoDistances[index-1]" :aria-label="'Khoảng cách P'+index+' đến P'+(index+1)"></label></div>
        <div class="demo-device-controls"><h3>Trạng thái thiết bị</h3><label><input type="checkbox" v-model="demoOnline"><span class="checkbox-mark" aria-hidden="true"><v-icon icon="mdi-check" size="15"></v-icon></span> Đã kết nối</label><label class="field" v-for="(name,index) in regionNames" :key="name">P{{index+1}} · {{name}}<select v-model="demoSensorStatus[index]" :aria-label="'Trạng thái P'+(index+1)"><option value="ok">Hoạt động</option><option value="missing">Thiếu cảm biến</option><option value="read_error">Lỗi đọc</option><option value="stale">Dữ liệu cũ</option></select></label></div></div>
        <p class="muted">Dữ liệu và thao tác phiên trong tab này được giả lập trên trình duyệt. Mô hình hiện sử dụng pitch.</p>
      </section>
  </div></teleport></template>
  <template v-if="page==='Dashboard' || page==='Demo'">
    <teleport to="body"><div v-if="expandedPanel" class="chart-backdrop" @click="closePanel"></div></teleport><teleport to="body"><div v-if="chartExpanded" class="chart-backdrop" @click="chartExpanded=false"></div></teleport>
    <div id="tracking-chart" class="monitor-layout"><teleport to="body" :disabled="!chartExpanded"><section class="monitor-chart" :class="{'chart-expanded':chartExpanded}" :role="chartExpanded?'dialog':null" :aria-modal="chartExpanded?'true':null" :aria-label="chartExpanded?'Biểu đồ phóng to':null"><div class="monitor-heading"><div><span class="monitor-kicker">BIỂU ĐỒ</span><h2>Góc theo thời gian</h2></div><div class="chart-heading-actions"><span class="monitor-samples">{{chartSamples.length}} mẫu</span><button class="chart-expand-button" type="button" @click="chartExpanded=!chartExpanded" :aria-label="chartExpanded?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="chartExpanded?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg v-if="!chartExpanded" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4"/></svg><svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4"/></svg></button></div></div>
      <div class="monitor-tabs" role="group" aria-label="Nhóm góc"><button :class="{active:selected.length>0 && selected.every(i=>i<4)}" :aria-pressed="selected.length>0 && selected.every(i=>i<4)" @click="selected=[0,1,2,3]">Cảm biến</button><button :class="{active:selected.length>0 && selected.every(i=>i>=4)}" :aria-pressed="selected.length>0 && selected.every(i=>i>=4)" @click="selected=[4,5,6]">Giữa các vùng</button></div>
      <div class="monitor-series" role="group" aria-label="Chọn đường biểu đồ"><button v-for="(name,index) in names" :key="name" :style="{'--series-color':colors[index]}" :class="{selected:selected.includes(index)}" :aria-pressed="selected.includes(index)" @click="toggleSeries(index)">{{name}}</button></div>
      <div class="plot-wrap"><div class="monitor-unit">Góc (°) · 60 giây gần nhất</div><div class="signal-chart"><div class="y-labels" aria-hidden="true"><span v-for="tick in visibleChartTicks" :key="tick.value" :style="{top:(tick.y/220*100)+'%'}">{{tick.value}}°</span></div><svg class="timeline" viewBox="0 0 720 220" preserveAspectRatio="none" role="img" aria-label="Biểu đồ góc trong 60 giây gần nhất"><line v-for="tick in visibleChartTicks" :key="tick.value" x1="0" :y1="tick.y" x2="720" :y2="tick.y" :class="{'chart-zero':tick.value===0}" stroke="#dfe7ed"/><path v-for="index in selected" :key="index" :d="timeline(index)" fill="none" :stroke="colors[index]" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg></div><div class="chart-axis"><span v-for="offset in (chartExpanded?[60000,45000,30000,15000,0]:[60000,0])" :key="offset">{{chartSamples.length?timeLabel(chartSamples[chartSamples.length-1].t-offset):'--:--'}}</span></div></div>
      <p class="monitor-note">{{chartSamples.length?'Khoảng trống là dữ liệu bị thiếu.':'Đang chờ dữ liệu cảm biến.'}}</p>
    </section></teleport><aside class="monitor-sensors"><div class="monitor-heading"><div><span class="monitor-kicker">CẢM BIẾN</span><h2>{{s.session==='stopping'?'Mẫu cuối trong phiên':'Góc hiện tại'}}</h2></div><span class="monitor-count-light">{{readySensors}} / 4</span></div><div class="monitor-readings"><div class="monitor-reading" v-for="(name,index) in regionNames" :key="name" :style="{'--sensor-color':colors[index]}"><div><span class="monitor-index">P{{index+1}}</span><span class="monitor-name">{{name}}</span><small v-if="s.sensorStatus?.[index]!=='ok'">{{sensorQuality(index)}}</small></div><strong>{{finite(s.pitch?.[index])?signed(s.pitch[index])+'°':'—'}}</strong></div></div><div class="monitor-updated">Cập nhật {{timeLabel(s.updated)}}</div><p v-if="readySensors<4 && s.session!=='stopping'" class="monitor-warning">Kiểm tra trạng thái từng cảm biến.</p></aside></div>
  </template>
    <section v-if="page==='Dashboard'" id="posture-analysis" class="overview-f04-preview" aria-label="Phân tích các phiên đã lưu"><h2>Phân tích các phiên đã lưu</h2><div ref="trendsHost"></div></section>
    <section v-if="page==='Demo'" class="demo-f04-preview" aria-label="Xu hướng từ lịch sử các phiên Demo"><div ref="demoTrendsHost"></div></section>
  <teleport to="body">
    <div v-if="viewMode==='3d'" class="spt posture-modal-backdrop" @click.self="setViewMode('2d')">
      <section ref="postureDialog" class="posture-modal" role="dialog" aria-modal="true" aria-label="Theo dõi tư thế 3D" tabindex="-1">
        <header class="posture-modal-header"><div><span class="eyebrow">{{page==='Demo'?'DỮ LIỆU GIẢ LẬP':'TƯ THẾ TRỰC TIẾP'}}</span><h2>Theo dõi tư thế 3D</h2></div><div class="actions"><button v-if="page==='Demo'" class="modal-icon-button modal-playback" @click="toggleDemoPlayback" :aria-pressed="demoPlaying" :aria-label="demoPlaying?'Tạm dừng dữ liệu P1–P4':'Chạy dữ liệu P1–P4'" :title="demoPlaying?'Tạm dừng dữ liệu':'Chạy dữ liệu P1–P4'"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path v-if="demoPlaying" d="M9 5v14M15 5v14"/><path v-else d="m8 5 11 7-11 7Z"/></svg></button><button class="modal-icon-button modal-close" @click="setViewMode('2d')" aria-label="Đóng cửa sổ 3D" title="Đóng cửa sổ 3D"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div></header>
        <div class="posture-modal-stage"><div v-if="curve" ref="posture3dHost" class="posture-3d-canvas" role="img" aria-label="Mô hình tư thế 3D"></div><div v-else class="curve-empty"><h3>{{s.connection!=='online'?'Chưa kết nối':'Chưa đủ dữ liệu'}}</h3><p>Cần dữ liệu hợp lệ từ cả bốn cảm biến.</p></div><div v-if="view3dError" class="posture-3d-error" role="alert">{{view3dError}}</div><button v-if="curve" class="posture-3d-reset" @click="reset3d">Đặt lại góc nhìn</button><span class="posture-3d-hint">Kéo để xoay mô hình</span></div>
        <div class="posture-modal-bottom">
          <div class="posture-thumbnail"><span>Góc nhìn 2D</span><svg v-if="curve" v-bind="{viewBox:curve.viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Hình 2D thu nhỏ"><path :d="curve.bodyPath" class="body-silhouette"/><line x1="0" y1="-340" x2="0" y2="22" class="vertical-reference"/><path v-if="refCurve && showSavedCurve" :d="refCurve.path" class="refline"/><path :d="curve.path" class="livepath"/><circle v-for="(point,index) in curve.points" :key="index" :cx="point[0]" :cy="point[1]" r="6" :fill="colors[3-index]"/></svg><p v-else>Chưa đủ dữ liệu</p></div>
          <div class="sensor-mini-charts"><div v-for="(name,index) in regionNames" :key="name" class="sensor-mini-chart"><div><span :style="{color:colors[index]}">P{{index+1}} · {{name}}</span><strong>{{degrees(s.pitch?.[index])}}</strong></div><svg viewBox="0 0 720 220" preserveAspectRatio="none" role="img" :aria-label="'Biểu đồ P'+(index+1)+' trong 60 giây'"><line x1="0" y1="110" x2="720" y2="110" stroke="#dce8e1"/><path :d="sensorTimeline(index)" fill="none" :stroke="colors[index]" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg><small>60 giây · ±{{sensorChartScale.limit}}°</small></div></div>
        </div>
      </section>
    </div>
  </teleport>
  <template v-if="page==='History'">
    <div class="section"><div><span class="eyebrow">NHẬT KÝ PHIÊN ĐO</span><h2>Nhìn lại các phiên của bạn</h2></div><span class="muted">{{filtered.length}} phiên</span></div>
    <div id="history-session-list" class="card history-list"><div class="section compact"><div><h2>Danh sách phiên</h2><p>Chọn phiên để xem chi tiết.</p></div><div class="actions"><label>Từ ngày <input type="date" v-model="from"></label><label>Đến ngày <input type="date" v-model="to"></label></div></div>
      <div v-if="!filtered.length" class="empty">Chưa có phiên trong khoảng thời gian này.</div>
      <button v-for="h in filtered" :key="h.id" type="button" class="history-row" :class="{active:chosenId===h.id}"
        :aria-expanded="chosenId===h.id" :aria-controls="chosenId===h.id ? 'history-session-detail' : undefined" @click="chooseSession(h)">
        <span class="session-main"><b>{{sessionTitle(h)}}</b><small v-if="h.simulated">Mô phỏng</small><small v-else-if="h.diagnosticOnly">Chẩn đoán cảm biến</small></span>
        <span class="session-time">{{duration(elapsed(h))}}<small>Thời gian phiên</small></span><span class="session-time">{{duration(h.validMs)}}<small>Dữ liệu hợp lệ</small></span><span class="session-link">Xem chi tiết</span>
      </button>
      <div v-if="s.mode==='connected'" class="actions">
        <button class="secondary" @click="dispatch({kind:'historyRefresh',id:chosenId})">Làm mới lịch sử</button>
        <button v-if="s.historyCursor" class="secondary" @click="dispatch({kind:'historyMore'})">Tải phiên cũ hơn</button>
      </div>
    </div>
    <section v-if="chosenId" id="history-session-detail" ref="historyDetail" tabindex="-1" aria-label="Chi tiết phiên">
      <a href="#history-session-list">Về danh sách phiên</a>
      <div v-if="!chosen && s.error" class="alert" role="alert">
        <p>{{s.error}}</p><button type="button" class="secondary" @click="chooseSession({id:chosenId})">Thử lại</button>
      </div>
      <p v-else-if="!chosen" role="status">Đang tải chi tiết phiên…</p>
      <template v-else><div class="section"><div><span class="eyebrow">CHI TIẾT PHIÊN</span><h2 class="history-session-title">{{sessionTitle(chosen)}}</h2></div><span class="status-pill">{{chosen.status || 'Đã kết thúc'}}</span></div>
      <p v-if="s.mode==='connected'">Dữ liệu phiên: {{chosen.saved?'Đã lưu bản tổng hợp cuối':'Chưa có bản tổng hợp cuối'}}</p>
      <div class="grid metrics"><div class="card"><small>Thời gian phiên</small><strong>{{duration(elapsed(chosen))}}</strong></div><div class="card"><small>Đo hợp lệ</small><strong>{{duration(chosen.validMs)}}</strong></div><div v-if="s.mode==='connected'" class="card"><small>Thiếu dữ liệu</small><strong>{{duration(chosen.invalidMs)}}</strong></div><div class="card"><small>Sự kiện vượt ngưỡng</small><strong>{{chosen.events ?? '—'}}</strong><p v-if="chosen.deviationStats">Ngưỡng {{degrees(chosen.deviationStats.threshold_deg)}}</p><p v-else-if="chosen.diagnosticOnly">Phiên chỉ đo góc, chưa dùng mốc trên ESP32.</p><p v-else-if="chosen.validMetricMs===0">Chưa có thời gian đo hợp lệ so với mốc.</p></div><div v-if="s.mode==='demo'" class="card"><small>Nhắc rung</small><strong>{{chosen.vibrations || 0}}</strong><p>Số lần mô phỏng</p></div></div>
      <div class="grid two"><div class="card"><h2>Diễn biến góc trong phiên</h2><p>Pitch bốn cảm biến · dữ liệu đã lưu</p><svg class="timeline" viewBox="0 0 600 180" preserveAspectRatio="none"><line x1="0" y1="90" x2="600" y2="90" stroke="#dbe4ea"/><path v-for="i in 4" :key="i" :d="historyLine(chosen,i-1)" fill="none" :stroke="colors[i-1]" stroke-width="2.5"/></svg><div class="legend"><span v-for="i in 4" :key="i" :style="{color:colors[i-1]}">P{{i}}　</span></div><div class="chart-axis"><span>{{date(chosen.started)}}</span><span>{{date(chosen.ended)}}</span></div></div>
      <div class="card"><h2>Phân bố độ lệch so với mốc</h2><p>{{chosen.metricLabel || 'Không rõ phiên bản metric'}} · đơn vị độ · thời lượng hợp lệ {{duration(binTotal)}}</p><div v-if="!chosen.metricLabel || !binTotal" class="empty">Không có phân bố được xác định metric cho phiên này.</div><div v-else v-for="(b,i) in bins" :key="i" class="bin"><span>{{['0–&lt;5°','5–&lt;10°','10–&lt;15°','15–&lt;20°','20–&lt;25°','≥25°'][i]}}</span><div><i :style="{width:(100*b/binTotal)+'%'}"></i></div><span>{{(b/60000).toFixed(2)}} phút · {{(100*b/binTotal).toFixed(1)}}%</span></div><p class="muted">Các nhóm góc chỉ để quan sát, không phải đánh giá y khoa.</p></div></div>
      <div v-if="s.mode==='connected'" class="card cache-records">
        <h2>Trạng thái đồng bộ mẫu</h2>
        <p>Mẫu chỉ được đánh dấu CACHE HIT khi thiết bị gửi thông tin xác nhận đã lưu đệm.</p>
        <div v-if="!(chosen.samples||[]).length" class="empty">Chưa có mẫu đã lưu để kiểm tra.</div>
        <div v-else class="cache-records-list">
          <div v-for="sample in (chosen.samples||[]).slice(-50).reverse()" :key="sample.seq" class="cache-record-row">
            <b :class="{'cache-hit-label':sample.deliveryMode==='offline_cache'}">{{sample.deliveryMode==='offline_cache'?'CACHE HIT · Đồng bộ lại':sample.deliveryMode==='live'?'LIVE':'Chưa có thông tin cache'}}</b>
            <span>Mẫu {{sample.seq ?? '—'}}<template v-if="sample.cacheSeq !== null"> · Cache #{{sample.cacheSeq}}</template></span>
            <small>Đo: {{sample.t ? date(sample.t) : 'Không rõ'}}<template v-if="sample.capturedEstimated"> (ước tính)</template> · Nhận: {{sample.receivedAt ? date(sample.receivedAt) : 'Không rõ'}}</small>
          </div>
        </div>
        <p v-if="(chosen.samples||[]).length>50" class="muted">Hiển thị 50 mẫu mới nhất trong dữ liệu đã tải.</p>
      </div>
      <div v-if="chosen.cursors?.samples" class="actions"><button class="secondary" @click="loadOlder('samples')">Tải mẫu góc cũ hơn</button></div>
      <div v-if="s.mode==='connected'" class="card"><h2>Thống kê góc</h2><p>Trung bình theo thời lượng đo hợp lệ.</p><div class="grid pitch">
        <div v-for="(stat,i) in savedAngles" :key="names[i]" class="angle-summary"><small>{{names[i]}}</small><strong>{{degrees(stat?.mean_deg)}}</strong><span>Nhỏ nhất {{degrees(stat?.min_deg)}} · Lớn nhất {{degrees(stat?.max_deg)}}</span></div>
      </div></div>
      <div v-else class="card"><h2>Góc theo cảm biến</h2><p>Trung bình và lớn nhất trong các mẫu hợp lệ đã lưu.</p><div class="grid pitch"><div v-for="n in 4" :key="n" class="angle-summary"><small>P{{n}}</small><strong>{{sessionAverage(chosen,n-1)}}°</strong><span>Lớn nhất {{sessionMax(chosen,n-1)}}°</span></div></div><p>Góc tương đối trung bình: P1–P2 {{sessionRelative(chosen,0)}}° · P2–P3 {{sessionRelative(chosen,1)}}° · P3–P4 {{sessionRelative(chosen,2)}}°</p></div>
      <div class="grid two"><div class="card"><h2>Nhật ký sự kiện</h2><div v-if="!(chosen.eventLog||[]).length" class="empty">Chưa có sự kiện đã lưu.</div><div v-for="(e,i) in chosen.eventLog || []" :key="e.id ?? i" class="event-row"><b>{{e.metric}}<template v-if="finite(e.peak)"> · {{degrees(e.peak)}}</template></b><span>{{date(e.start)}} – {{e.end ? date(e.end) : 'Đang mở'}}</span><small>{{duration(e.durationMs ?? (e.end ? e.end-e.start : null))}}<template v-if="e.vibrated"> · {{s.mode==='demo'?'Đã rung demo':'Đã ghi nhận rung'}}</template></small><small v-if="e.response">{{e.response}}</small></div><button v-if="chosen.cursors?.events" class="secondary" @click="loadOlder('events')">Tải sự kiện cũ hơn</button></div>
      <div class="card"><h2>Điều kiện phiên</h2><p>{{chosen.conditions || 'Chưa có thông tin'}}</p><p v-if="chosen.deviationStats">Thời gian vượt ngưỡng: {{duration(chosen.deviationStats.above_threshold_ms)}}</p><template v-if="s.mode==='demo'"><label class="field">Ghi chú phiên <textarea v-model="noteDraft" rows="3" placeholder="Ví dụ: học trên máy tính"></textarea></label><button class="secondary" @click="dispatch({kind:'sessionNote',id:chosen.id,value:noteDraft})">Lưu ghi chú demo</button></template></div></div>
      </template>
    </section>
  </template>
  <template v-if="page==='Progress'">
    <div ref="trendsHost"></div>
    <div v-if="s.mode==='demo'">
      <div class="period-tabs" aria-label="Khoảng thời gian"><button v-for="period in ['Phiên','Ngày','7 ngày']" :key="period" :class="{selected:progressPeriod===period}" @click="progressPeriod=period">{{period}}</button><span>Đang xem: {{progressPeriod}} · số liệu minh họa</span></div>
      <div class="section"><div><span class="eyebrow">{{progressPeriod.toUpperCase()}} · DỮ LIỆU MINH HỌA</span><h2>Tổng quan tiến trình</h2></div><span class="muted">Thống kê demo, chưa kết nối F04</span></div>
      <div class="grid metrics"><div class="card"><small>Thời gian hợp lệ</small><strong>{{periodSummary.time}}</strong><p>Trong khoảng đã chọn</p></div><div class="card"><small>Phiên đo</small><strong>{{periodSummary.sessions}} phiên</strong><p>Dữ liệu minh họa</p></div><div class="card"><small>Sự kiện vượt ngưỡng</small><strong>{{periodSummary.events}} sự kiện</strong><p>Theo ngưỡng cấu hình demo</p></div><div class="card"><small>Nhắc rung</small><strong>{{periodSummary.vibrations}} lần</strong><p>Giả lập trong khoảng đã chọn</p></div></div>
      <div class="grid two"><div class="card"><h2>Tỷ lệ thời gian vượt ngưỡng</h2><p>Phần trăm trên thời gian đo hợp lệ · theo ngày</p><div class="bar-chart"><div v-for="(v,i) in visibleRates" :key="i" class="bar-col"><b>{{v}}%</b><div class="bar-track"><i :style="{height:(v*3)+'%'}"></i></div><span>{{dayLabel(i+7-visibleRates.length)}}</span></div></div></div><div class="card"><h2>Sự kiện trên giờ hợp lệ</h2><p>Số lần vượt ngưỡng / giờ · dữ liệu minh họa</p><div class="bar-chart"><div v-for="(v,i) in visibleEvents" :key="i" class="bar-col"><b>{{v}}</b><div class="bar-track light"><i :style="{height:(v*12)+'%'}"></i></div><span>{{dayLabel(i+7-visibleEvents.length)}}</span></div></div></div></div>
      <div class="grid two"><div class="card"><h2>Xu hướng góc tương đối</h2><p>Góc trung bình từng vùng trong 7 ngày · độ (°)</p><svg class="timeline" viewBox="0 0 600 180" preserveAspectRatio="none"><line x1="0" y1="140" x2="600" y2="140" stroke="#cbd5e1"/><path v-for="(series,i) in demoAngles" :key="i" :d="demoLine(series)" fill="none" :stroke="colors[i]" stroke-width="3"/></svg><div class="legend"><span v-for="(name,i) in ['P1–P2','P2–P3','P3–P4']" :key="name" :style="{color:colors[i]}">{{name}}</span></div></div><div class="card"><h2>Phân bố độ lệch so với mốc</h2><p>Tổng thời gian minh họa · không phải đánh giá y khoa</p><div v-for="(v,i) in [76,94,68,42,25,15]" :key="i" class="bin"><span>{{['0–5°','5–10°','10–15°','15–20°','20–25°','≥25°'][i]}}</span><div><i :style="{width:(v/94*100)+'%'}"></i></div><span>{{v}} phút · {{(v/320*100).toFixed(1)}}%</span></div></div></div>
      <div class="card"><h2>So sánh gần đây</h2><div class="comparison"><div><small>Hôm qua</small><strong>15%</strong><p>Thời gian vượt ngưỡng</p></div><div><small>Trung bình 7 ngày</small><strong>20%</strong><p>Thời gian vượt ngưỡng</p></div><div><small>Sự kiện / giờ</small><strong>3,6</strong><p>Trên thời gian hợp lệ</p></div></div><p class="muted">Số liệu trên chỉ để minh họa, không dùng để đánh giá sức khỏe.</p></div>
      <div class="grid two"><div class="card"><span class="eyebrow">DỮ LIỆU MINH HỌA</span><h2>Phản hồi sau rung</h2><p>Theo dõi chỉ số sau mỗi lần nhắc; chỉ đánh giá khi dữ liệu liên tục hợp lệ.</p><div class="response-stat"><strong>8 / 12</strong><span>lần quay về gần mốc<br>trong cửa sổ 60 giây</span></div><div class="info-row"><span>Chỉ số trước rung</span><b>18,4°</b></div><div class="info-row"><span>Chỉ số sau rung</span><b>7,2°</b></div><div class="info-row"><span>Mẫu bị loại</span><b>1 lần thiếu dữ liệu</b></div></div><div class="card"><span class="eyebrow">LƯU Ý KHI SO SÁNH</span><h2>Điều kiện đo</h2><p>Chỉ đối chiếu các phiên có vị trí gắn, khoảng cách, mốc và ngưỡng tương đối nhất quán.</p><div class="comparison-warning">Các chỉ số và phản hồi ở đây là ví dụ demo. Khi backend cung cấp thông tin khác biệt giữa các phiên, cảnh báo sẽ được hiển thị tại đây.</div><p>Độ bao phủ, cửa sổ phân tích và số mẫu loại cần được kiểm tra trước khi kết luận xu hướng.</p></div></div>
    </div><div v-else class="card"><h2>Xu hướng tư thế</h2><div class="empty">Chưa đủ dữ liệu phân tích xu hướng từ F04.</div></div>
  </template>
  <template v-if="page==='Settings' && s.mode==='connected'">
    <div v-if="s.referenceSupported && !accountMode" class="grid two seated-reference-details">
      <div class="card">
        <h2>Tư thế đã lưu gần nhất</h2>
        <template v-if="s.reference">
          <p>{{postureLabel(s.reference.posture)}} · {{date(s.reference.timestamp)}}<br>Mốc so sánh tư thế</p>
          <p v-if="!sessionReference">Hãy lưu tư thế ngồi mới để dùng trong phiên kiểm tra.</p>
          <div class="reference-grid"><div v-for="(pitch,i) in s.reference.pitch" :key="i"><small>P{{i+1}}</small><strong>{{degrees(pitch)}}</strong></div></div>
          <p>Góc tương đối P1–P2 / P2–P3 / P3–P4: {{(s.reference.relative || []).map(value=>degrees(value)).join(' / ') || '—'}}</p>
        </template>
        <div v-else class="empty">Chưa lưu tư thế ngồi.</div>
      </div>
      <div class="card"><h2>Lịch sử lưu tư thế</h2>
        <p v-if="!s.references.length">Chưa có tư thế đã lưu.</p>
        <div class="event-row" v-for="reference in s.references" :key="reference.reference_rev">
          <b>{{postureLabel(reference.posture)}} · {{date(reference.timestamp)}}</b>
          <small>Mốc so sánh tư thế<template v-if="reference.simulated"> · Mô phỏng</template></small>
          <span>Pitch: {{reference.pitch.map(value=>degrees(value)).join(' / ')}}</span>
          <span v-if="reference.relative">Góc tương đối: {{reference.relative.map(value=>degrees(value)).join(' / ')}}</span>
        </div>
        <button v-if="s.referenceCursor" class="secondary" @click="dispatch({kind:'referenceMore'})">Tải tư thế cũ hơn</button>
      </div>
    </div>
    <div v-if="!accountMode" class="card geometry-settings">
      <h2>Khoảng cách lắp cảm biến</h2>
      <p>Chỉ dùng để dựng hình trên trình duyệt này; không thay đổi cấu hình firmware.</p>
      <div class="form-grid"><label v-for="(name,index) in ['d12 · P1–P2','d23 · P2–P3','d34 · P3–P4']" :key="name">{{name}} (mm)<input v-model.number="distanceForm[index]" type="number" min="1" max="1000" step="1"></label></div>
      <button type="button" class="secondary" @click="saveDisplayDistances">Lưu khoảng cách hiển thị</button>
    </div>
  </template>
  <template v-if="page==='Settings' && s.mode!=='connected'"><div class="grid two"><div class="card"><span class="eyebrow">THÔNG TIN THIẾT BỊ</span><h2>Thiết bị & cảm biến</h2><div class="info-row"><span>Device ID</span><b>{{s.deviceId||'—'}}</b></div><div class="info-row"><span>Kết nối</span><b>{{s.connection}}</b></div><div class="info-row"><span>Cập nhật gần nhất</span><b>{{date(s.updated)}}</b></div><div class="info-row" v-for="n in 4" :key="n"><span>Cảm biến P{{n}}</span><b>{{s.sensorStatus?.[n-1]==='ok'?'Hoạt động':'Không có dữ liệu'}}</b></div><p class="muted">Firmware và hiệu chuẩn sẽ hiển thị khi backend cung cấp.</p></div>
  <div class="card" v-if="s.reference"><h2>Tư thế đã lưu gần nhất</h2><div class="reference-grid"><div v-for="(pitch,i) in s.reference.pitch" :key="i"><small>P{{i+1}}</small><strong>{{degrees(pitch)}}</strong></div></div><p>Lưu lúc {{date(s.reference.timestamp)}}</p></div>
  <div class="card"><span class="eyebrow">THIẾT LẬP KHOẢNG CÁCH · DEMO</span><h2>Vị trí cảm biến</h2><p>Đơn vị mm. Cấu hình dưới đây chỉ ảnh hưởng mô phỏng.</p><div class="form-grid"><label v-for="(name,i) in ['d12 · P1–P2','d23 · P2–P3','d34 · P3–P4']" :key="name">{{name}}<input type="number" min="1" v-model.number="form.distances[i]" :disabled="s.mode!=='demo'"></label></div></div>
  <div class="card"><span class="eyebrow">NHẮC NHỞ</span><h2>Chế độ rung</h2><p>Trạng thái: <b>{{s.reminder?'Đang bật':'Đang tắt'}}</b></p><div class="actions"><button @click="command('SET_REMINDER',{enabled:!s.reminder})" :disabled="!!s.pending">{{s.reminder?'Tắt':'Bật'}} nhắc rung</button><button class="secondary" @click="command('TEST_VIBRATION')" :disabled="!!s.pending">Kiểm tra rung</button></div><p>Các giá trị bên dưới là cấu hình demo, chưa gửi firmware.</p><p>Độ lệch RMS so với mốc (4 cảm biến)</p><div class="form-grid"><label>Ngưỡng kích hoạt (°)<input type="number" min="1" v-model.number="form.trigger" :disabled="s.mode!=='demo'"></label><label>Ngưỡng kết thúc (°)<input type="number" min="0" v-model.number="form.release" :disabled="s.mode!=='demo'"></label><label>Thời gian duy trì (giây)<input type="number" min="0" v-model.number="form.hold" :disabled="s.mode!=='demo'"></label><label>Cooldown (giây)<input type="number" min="0" v-model.number="form.cooldown" :disabled="s.mode!=='demo'"></label></div><div class="info-row"><span>Chế độ viết bài · tạm dừng nhắc (demo)</span><button class="secondary small-button" @click="dispatch({kind:'writingMode',value:!s.writingMode})" :disabled="s.mode!=='demo'">{{s.writingMode?'Đang bật':'Đang tắt'}}</button></div><p class="muted">Chế độ viết chỉ là trạng thái minh họa, chưa điều khiển thiết bị.</p></div>
  <div class="card"><span class="eyebrow">THÔNG BÁO · DEMO</span><h2>Thông báo email</h2><p>Chỉ lưu lựa chọn mô phỏng, không gửi email.</p><label><input type="checkbox" v-model="form.emailEnabled" :disabled="s.mode!=='demo'"><span class="checkbox-mark" aria-hidden="true"><v-icon icon="mdi-check" size="15"></v-icon></span> Bật thông báo email</label><div class="form-grid"><label>Địa chỉ nhận<input type="email" placeholder="ban@example.com" v-model="form.email" :disabled="s.mode!=='demo'"></label><label>Lệch kéo dài (giây)<input type="number" min="1" v-model.number="form.emailHold" :disabled="s.mode!=='demo'"></label></div><p>Trạng thái gửi: chưa kết nối dịch vụ email.</p></div><div class="card"><h2>Lưu cấu hình demo</h2><p>Các thay đổi lưu trong bộ nhớ và mất khi khởi động lại. Cấu hình thiết bị thật đang chờ backend.</p><button @click="dispatch({kind:'demoSettings',value:form})" :disabled="s.mode!=='demo'">Lưu cấu hình demo</button></div></div></template>
  </template>
</div><div v-else-if="!accountMode" class="spt empty">Đang tải dữ liệu…</div>
</template>
<script>
export default {
  data() {
    return {
      account: null, accountDevice: '', accountAdapter: null, accountState: null, accountVersion: 0,
      accountLoading: true, accountBusy: false, accountError: '', accountNotice: '', accountAction: 'login', adminPreview: false,
      accountEmail: '', accountPassword: '', accountPasswordConfirm: '', accountShowPassword: false,
      accountRegistrationCode: '', accountRegistrationTicket: '', accountResendAt: 0, authClock: Date.now(),
      pairingCode: '', alertPrefs: null, alertLog: [],
      notifications: [], notificationUnread: 0, notificationsOpen: false, notificationsLoading: false,
      notificationsBusy: false, notificationsError: '', notificationsEpoch: 0, notificationsRevision: 0,
      usbPairingPending: false, usbPairingMessage: '', usbLinkedElsewhere: false, usbAutoPaused: false, nextUsbPairingCheck: 0,
      viewNotice: '',
      chartExpanded: false, expandedPanel: null,
      viewMode: '2d',
      showSavedCurve: true,
      comparisonMode: 'zero',
      demoPitch: [0, 0, 0, 0],
      demoDistances: [100, 100, 100],
      demoOnline: true,
      demoSensorStatus: ['ok', 'ok', 'ok', 'ok'],
      demoStarted: null,
      demoNow: Date.now(),
      demoNotice: '',
      demoControlsOpen: false,
      demoPlaying: false,
      demoSpeed: 1,
      demoPhase: 0,
      demoSamples: [],
      demoSampleGap: true,
      demoHistory: [],
      demoHistoryGenerating: false,
      demoHistoryGeneration: 0,
      displayDistances: null,
      distanceForm: ['', '', ''],
      view3dError: '',
      viewDeviceId: null,
      localReference: null,
      regionNames: ['Lưng trên', 'Giữa trên', 'Giữa dưới', 'Lưng dưới'],
      activeSensor: null,
      progressPeriod: '7 ngày',
      noteDraft: '',
      guideExpanded: false,
      targetConfirmed: false,
      calibrationSubmitting: false, calibrationError: '', calibrationTolerance: 10, demoCalibrationSaved: false,
      calibrationStep: 0, calibrationModalOpen: false, calibrationInitialRevision: null,
      calibrationGuide: [
        {short:'Chân & ghế',title:'Chân có điểm tựa',description:'Đặt hai bàn chân trên sàn hoặc bệ kê. Tựa ghế nâng đỡ lưng dưới.',icon:'mdi-chair-rolling'},
        {short:'Vai & cổ',title:'Thả lỏng vai và cổ',description:'Giữ đầu cân bằng với thân, ngồi tự nhiên và không gồng lưng.',icon:'mdi-human-handsdown'},
        {short:'Đai cảm biến',title:'Giữ đai cố định',description:'Đặt bốn cảm biến chắc trên lưng. Bước tiếp theo sẽ mở mô hình 3D để bạn kiểm tra.',icon:'mdi-access-point'}
      ],
      formLoaded: false,
      form: {
        distances: [70, 70, 70], trigger: 15, release: 10, hold: 30,
        cooldown: 60, emailHold: 180, metric: 'rms_reference_deviation', emailEnabled: false, email: ''
      },
      demoRates: [25, 23, 21, 24, 18, 15, 14],
      demoEvents: [5.2, 4.8, 4.2, 4.5, 3.5, 3.0, 2.8],
      demoAngles: [[12, 11, 10, 12, 9, 8, 7], [8, 9, 8, 7, 8, 7, 6], [6, 6, 7, 6, 5, 6, 5]],
      selected: [0, 1, 2, 3],
      from: '',
      to: '',
      chosenId: null,
      names: ['P1', 'P2', 'P3', 'P4', 'P1–P2', 'P2–P3', 'P3–P4'],
      colors: ['#087f6b', '#4965c7', '#be7020', '#8f52a3', '#c05b58', '#28788e', '#698343'],
      scenarios: [
        ['straight', 'Gần thẳng'], ['c', 'Cong C'], ['s', 'Cong S'],
        ['missing', 'Thiếu cảm biến'], ['disconnect', 'Mất kết nối']
      ]
    };
  },

  watch: {
    accountMode: { immediate: true, handler(active) {
      if (active && !this.handleLegacyRegistrationLink()) void this.loadAccount();
    } },
    setupRequired(required) {
      if (required) { this.closeCalibrationPreview(); this.disposeTrends(); this.dispose3d(); this.releaseModal(); }
      else if (this.account && this.page==='Settings') void this.loadAlerts();
    },
    demoSetupRequired(required) {
      if (!required && this.page==='Demo') this.$nextTick(()=>this.mountTrends());
    },
    sessionReferenceKey(key) {
      if (key) {
        this.guideExpanded = false;
        this.targetConfirmed = false;
        this.comparisonMode = 'personal';
        if (this.accountMode) this.calibrationTolerance = this.sessionReference.tolerance_deg || 10;
      }
    },
    demoPlaying(value) { if (!value) this.demoSampleGap = true; },
    openedHistoryId(value) { if (value) this.$nextTick(() => this.showHistoryDetail()); },
    curve: {
      handler(value) { if (this.viewMode === '3d' || this.calibrationModalOpen) { if (!value) this.dispose3d(); else this.$nextTick(() => this.sync3d()); } }
    },
    s: {
      immediate: true,
      handler(state) {
        if (state && !this.setupRequired && ['Dashboard','Demo','Progress'].includes(this.page))this.$nextTick(()=>this.mountTrends());
        if (state && !this.setupRequired && this.page==='History' && !this.historyLinkRequested) {
          const sessionId=new URLSearchParams(location.search).get('session');
          if (sessionId && /^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) { this.historyLinkRequested=true;this.chooseSession({id:sessionId}); }
        }
        if (state?.deviceId && this.viewDeviceId !== state.deviceId) {
          this.guideExpanded = false;
          this.targetConfirmed = false;
          this.loadViewConfig(state);
        }
        if (this.comparisonMode === 'personal' && !this.referencePitch) this.comparisonMode = 'zero';
        if (!this.formLoaded && state?.demoSettings) {
          this.form = { ...state.demoSettings, distances: [...state.distances] };
          this.formLoaded = true;
        }
      }
    }
  },

  mounted() {
    if (this.page !== 'Demo') this.startAccountTimers();
    this.accountHashListener = () => { if (this.accountMode && !this.accountBusy) this.handleLegacyRegistrationLink(); };
    window.addEventListener('hashchange', this.accountHashListener);
    this.$nextTick(()=>this.mountTrends());
    if (!globalThis.sptReloadClientLoaded) {
      globalThis.sptReloadClientLoaded = true;
      const script = document.createElement('script'); script.src = '/spt/dev/live-reload.js'; document.head.appendChild(script);
    }
    if (this.page === 'Demo') {
      this.loadDemoHistory();
      try {
        const saved = JSON.parse(localStorage.getItem('spt.demo.reference.v1') || 'null');
        if (Array.isArray(saved?.pitch) && saved.pitch.length === 4 && saved.pitch.every(this.validDemoPitch)) this.localReference = saved;
      } catch (_) { /* An unreadable reference leaves Demo in setup. */ }
      this.demoTimer = setInterval(() => this.tickDemo(), 100);
    }
    this.chartKeyListener = event => {
      if (event.key === 'Tab' && (this.viewMode === '3d' || this.calibrationModalOpen)) this.modalKeydown(event);
      if (event.key === 'Escape') { if (this.expandedPanel) this.closePanel(); else if (this.calibrationModalOpen) this.closeCalibrationPreview(); else if (this.demoControlsOpen) this.demoControlsOpen = false; else if (this.viewMode === '3d') this.setViewMode('2d'); else this.chartExpanded = false; }
    };
    window.addEventListener('keydown', this.chartKeyListener);
    this.displayStorageListener = () => { if (!this.accountMode && this.s?.deviceId) this.loadViewConfig(this.s); };
    window.addEventListener('spt-display-change', this.displayStorageListener);
    window.addEventListener('storage', this.displayStorageListener);
  },
  unmounted() {
    this.closePanel();
    this.stopAccountTimers();
    window.removeEventListener('hashchange', this.accountHashListener);
    this.disposeTrends();
    clearInterval(this.demoTimer);
    this.releaseModal();
    this.dispose3d();
    window.removeEventListener('keydown', this.chartKeyListener);
    window.removeEventListener('spt-display-change', this.displayStorageListener);
    window.removeEventListener('storage', this.displayStorageListener);
  },

  computed: {
    accountMode() { return this.page !== 'Demo' && this.msg?.payload?.mode === 'account'; },
    archivedHistory() { return this.page==='History' && !this.accountDevice && this.account?.has_history === true; },
    setupRequired() { return this.accountMode && !!this.account && !this.archivedHistory && !(this.account.role==='admin' && this.adminPreview) && !(this.accountDevice && this.accountState?.setupChecked && this.accountState.personalReferenceReady); },
    showPairing() { return !!this.account && ((this.setupRequired && !this.accountDevice) || (this.page==='Settings' && !this.setupRequired)); },
    demoSetupRequired() { return this.page==='Demo' && (!this.localReference || (this.calibrationModalOpen && this.demoCalibrationSaved)); },
    authScreen() { return this.accountScreen(); },
    accountResendSeconds() { return Math.max(0, Math.ceil((this.accountResendAt - this.authClock) / 1000)); },
    s() {
      if (this.page !== 'Demo') return this.accountMode ? (this.accountState || (this.adminPreview && this.account?.role==='admin' ? {mode:'connected',connection:'offline',session:'idle',valid:false,samples:[],history:[],historyDetails:{},references:[],sensorStatus:[],distances:[]} : null)) : this.msg?.payload;
      const sensorStatus = this.demoOnline ? this.demoSensorStatus : ['offline','offline','offline','offline'];
      const pitch = this.demoPitch.map((value, index) => sensorStatus[index] === 'ok' && this.validDemoPitch(value) ? value : null);
      return { mode:'demo', deviceId:'browser-dashboard-demo', connection:this.demoOnline?'online':'offline',
        valid:pitch.every(Number.isFinite), sensorStatus, pitch,
        distances:this.demoDistances, session:this.demoStarted === null?'idle':'active', started:this.demoStarted,
        updated:this.demoNow, pending:null, notice:this.demoNotice, samples:this.demoSamples, geometryRev:0, calibrationRev:0 };
    },
    page() { return PAGE_NAME; },
    title() {
      return { Dashboard: 'Tổng quan', Tracking: 'Theo dõi chuyển động', History: 'Nhật ký theo dõi', Progress: 'Tiến trình của bạn', Settings: 'Thiết lập cá nhân', Demo: 'Demo tổng quan' }[this.page];
    },
    readySensors() { return (this.s?.sensorStatus || []).filter(status => status === 'ok').length; },
    drawingScale() { return this.viewMath().dimensions(this.s || {}, this.page === 'Demo' ? null : this.displayDistances); },
    curve() { return this.geometry(this.s?.pitch); },
    canSaveSessionReference() {
      const state = this.s;
      if (this.accountMode) return true;
      return state?.mode === 'demo' || (state?.mode === 'connected' && state.referenceSupported && !state.diagnosticOnly);
    },
    sessionReference() {
      const state = this.s;
      if (this.page === 'Demo') return this.localReference;
      if (this.accountMode) return state?.personalReferenceReady ? state.personalReference : null;
      const reference = state?.reference;
      if (!reference || !this.canSaveSessionReference) return null;
      if (state.mode === 'demo') return reference;
      return state.referenceReady && reference.posture === 'seated' ? reference : null;
    },
    sessionReferenceKey() {
      const reference = this.sessionReference;
      return reference ? `${reference.deviceId}/${reference.reference_rev ?? reference.timestamp}` : null;
    },
    referencePitch() {
      if (this.sessionReference) return this.sessionReference.pitch;
      if (this.accountMode) return null;
      const ref = this.localReference;
      if (ref && ref.geometryRev === this.s?.geometryRev && ref.calibrationRev === this.s?.calibrationRev) return ref.pitch;
      return null;
    },
    guideOpen() { return this.page === 'Settings' || !this.referencePitch || this.guideExpanded; },
    referenceStatus() {
      if (this.sessionReference) return 'Phiên kiểm tra dùng tư thế đang lưu để so sánh. Bạn có thể thiết lập lại mục tiêu theo hướng dẫn.';
      if (this.referencePitch) return 'Dùng để so sánh hình lưng trên trình duyệt này. Phiên kiểm tra chỉ ghi góc.';
      if (this.s.diagnosticOnly || this.s.referenceSupported === false) return 'Khi đủ bốn cảm biến, bạn có thể lưu tư thế mục tiêu để so sánh hình lưng trên trình duyệt này.';
      return 'Chỉnh cách ngồi theo hướng dẫn để đặt mục tiêu so sánh cho riêng bạn.';
    },
    referenceBlock() {
      const state = this.s;
      if (this.accountMode && (this.calibrationSubmitting || this.calibrationCapturing)) return 'Giữ yên tư thế để lấy đủ số đo ổn định.';
      if (state.pending?.status === 'unknown') return 'Đang xác minh kết quả lệnh với thiết bị.';
      if (state.pending) return 'Đang chờ thiết bị hoàn tất thao tác.';
      if (state.session !== 'idle') return 'Kết thúc phiên trước khi lưu tư thế mới.';
      if (state.connection !== 'online') return 'Kết nối thiết bị để lưu tư thế.';
      if (this.page === 'Demo' && !this.demoPitch.every(this.validDemoPitch)) return 'Nhập đủ bốn góc từ −90° đến 90° để lưu mốc Demo.';
      if (!state.valid) return 'Cần dữ liệu từ đủ bốn cảm biến để lưu tư thế.';
      if (!this.accountMode && state.mode === 'connected' && this.canSaveSessionReference && !state.mountingConfirmed) return 'Cần xác nhận cách lắp cảm biến trước khi lưu tư thế.';
      return '';
    },
    refCurve() {
      if (this.page === 'Demo' && this.comparisonMode !== 'personal') return null;
      return this.referencePitch ? this.geometry(this.referencePitch) : null;
    },
    differences() { return this.viewMath().differences(this.s?.pitch, (this.accountMode || this.comparisonMode === 'personal') && this.referencePitch ? this.referencePitch : undefined); },
    maxDifference() {
      const values = this.differences.map((value, index) => ({ value: Math.abs(value), index, valid: Number.isFinite(value) })).filter(item => item.valid);
      return values.length ? values.reduce((max, item) => item.value > max.value ? item : max) : null;
    },
    totalBend() { return this.viewMath().differences([this.s?.pitch?.[0]], [this.s?.pitch?.[3]])[0]; },
    comparisonPlot() { return this.viewMath().profileComparison(this.curve, this.refCurve); },
    referenceChangeRms() {
      if (!this.s.valid || !this.referencePitch) return null;
      return this.rmsReferenceDeviation(this.s.pitch, this.referencePitch);
    },
    relativeAngles() { return [0, 1, 2].map(index => this.viewMath().differences([this.s?.pitch?.[index]], [this.s?.pitch?.[index+1]])[0]); },
    chartSamples() { return this.s?.livePreview && this.s.liveSamples?.length ? this.s.liveSamples : this.s?.samples || []; },
    sensorChartScale() { return this.viewMath().chart(this.chartSamples, [0,1,2,3]); },
    chartScale() { return this.viewMath().chart(this.chartSamples, this.selected); },
    visibleChartTicks() { return this.chartExpanded ? Array.from({length:9}, (_, i) => { const value = this.chartScale.limit * (1 - i / 4); return {value, y:this.chartScale.y(value)}; }) : this.chartScale.ticks; },
    chosen() {
      if (!this.chosenId || !this.s) return null;
      return this.s.mode === 'connected' ? this.s.historyDetails?.[this.chosenId] : this.s.history.find(session => session.id === this.chosenId);
    },
    openedHistoryId() { return this.page === 'History' ? this.chosen?.id : null; },
    captureLabel() {
      const labels = { waiting: 'Đang chờ mẫu', stabilizing: 'Giữ yên để lưu tư thế', unstable: 'Phát hiện chuyển động, đang đếm lại',
        invalid: 'Đang chờ đủ bốn cảm biến', ready: 'Đang lưu tư thế', saving: 'Đang lưu mốc cá nhân', saved: 'Đã lưu tư thế chuẩn' };
      return labels[(this.accountMode ? this.s.personalCapture : this.s.referenceCapture)?.status];
    },
    calibrationCapturing() { return this.accountMode && ['waiting','stabilizing','unstable','invalid','ready','saving'].includes(this.s?.personalCapture?.status); },
    calibrationSaved() { return this.calibrationModalOpen && (this.page==='Demo' ? this.demoCalibrationSaved : this.s?.personalCapture?.status==='saved' && !!this.sessionReference && this.sessionReference.reference_rev!==this.calibrationInitialRevision); },
    savedAngles() {
      const stats = this.chosen?.angleStats;
      return stats ? [...stats.pitch, ...stats.relative] : this.names.map(() => null);
    },
    historyPaths() {
      const session = this.chosen;
      if (!session) return [];
      let range = 45;
      for (const stat of session.angleStats?.pitch ?? []) {
        if (Number.isFinite(stat?.min_deg)) range = Math.max(range, Math.abs(stat.min_deg));
        if (Number.isFinite(stat?.max_deg)) range = Math.max(range, Math.abs(stat.max_deg));
      }
      for (const sample of session.samples ?? []) {
        for (const angle of sample.pitch ?? []) {
          if (Number.isFinite(angle)) range = Math.max(range, Math.abs(angle));
        }
      }
      return [0, 1, 2, 3].map(index => this.historyLine(session, index, range));
    },
    periodSummary() {
      if (this.progressPeriod === 'Phiên') return { time: '42 phút', sessions: 1, events: 2, vibrations: 1 };
      if (this.progressPeriod === 'Ngày') return { time: '1 giờ 5 phút', sessions: 2, events: 4, vibrations: 2 };
      return { time: '5 giờ 20 phút', sessions: 7, events: 19, vibrations: 12 };
    },
    visibleRates() { return this.progressPeriod === '7 ngày' ? this.demoRates : this.demoRates.slice(-1); },
    visibleEvents() { return this.progressPeriod === '7 ngày' ? this.demoEvents : this.demoEvents.slice(-1); },
    filtered() {
      return (this.s.history || []).filter(session => {
        const sessionDate = new Date(session.started).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
        return (!this.from || sessionDate >= this.from) && (!this.to || sessionDate <= this.to);
      }).sort((first, second) => second.started - first.started);
    },
    bins() {
      const histogram = [0, 0, 0, 0, 0, 0];
      const session = this.chosen;
      if (this.s.mode === 'connected') return session?.metricLabel ? session.histogram ?? histogram : histogram;
      if (!session?.reference) return histogram;
      for (let index = 1; index < session.samples.length; index++) {
        const previousSample = session.samples[index - 1];
        const currentSample = session.samples[index];
        const elapsedMilliseconds = currentSample.t - previousSample.t;
        if (previousSample.pitch && currentSample.pitch && elapsedMilliseconds > 0 && elapsedMilliseconds <= 2000) {
          const deviationDegrees = this.rmsReferenceDeviation(previousSample.pitch, session.reference.pitch);
          if (deviationDegrees === null) continue;
          const binIndex = Math.min(5, Math.floor(deviationDegrees / 5));
          histogram[binIndex] += elapsedMilliseconds;
        }
      }
      return histogram;
    },
    binTotal() { return this.bins.reduce((total, duration) => total + duration, 0); }
  },

  methods: {
    /* ACCOUNT_METHODS */,
    skipSetupForTesting() {
      if (this.account?.role !== 'admin') return;
      this.adminPreview = true;
      try { sessionStorage.setItem('spt.admin.preview.' + this.account.uid, '1'); } catch (_) {}
      if (this.page === 'History' && !this.accountDevice) this.selectAccountDevice('');
    },
    togglePanel(id,event) { if(this.expandedPanel===id)return this.closePanel(); this.panelTrigger=event.currentTarget;this.panelOverflow=document.body.style.overflow;this.expandedPanel=id;document.body.style.overflow='hidden'; },
    closePanel() { if(!this.expandedPanel)return;this.expandedPanel=null;document.body.style.overflow=this.panelOverflow||'';this.$nextTick(()=>this.panelTrigger?.focus()); },
    rmsReferenceDeviation(pitch, reference) {
      if (!Array.isArray(pitch) || pitch.length !== 4 || !Array.isArray(reference) || reference.length !== 4 ||
        !pitch.every(Number.isFinite) || !reference.every(Number.isFinite)) return null;
      const wrap = angle => ((angle + 180) % 360 + 360) % 360 - 180;
      return Math.sqrt(pitch.reduce((sum, value, index) => {
        const error = wrap(value - reference[index]);
        return sum + error * error;
      }, 0) / 4);
    },
    mountTrends() {
      if (this.setupRequired || this.demoSetupRequired) return;
      // Dashboard contains the full saved-session analysis; Demo stays isolated.
      const host=this.$refs.trendsHost||this.$refs.demoTrendsHost;
      if(!host||host._trendsApp)return;
      const component=/* F04_COMPONENT */;
      const root={render:()=>globalThis.Vue.h(component,this.page==='Demo'?{preview:{sessions:this.demoHistory,generating:this.demoHistoryGenerating,generation:this.demoHistoryGeneration},onGenerateHistory:()=>this.generateDemoHistory()}:{accountUid:this.account?.uid,accountDevice:this.accountDevice})};
      host._trendsApp=globalThis.Vue.createApp(root);this.trendsApp=host._trendsApp;host._trendsApp.mount(host);
      if(this.page==='Dashboard'&&location.hash==='#posture-analysis')this.$nextTick(()=>document.getElementById('posture-analysis')?.scrollIntoView());
    },
    disposeTrends() {
      this.trendsApp?.unmount();
      const host = this.$refs.trendsHost || this.$refs.demoTrendsHost;
      if (host) delete host._trendsApp;
      this.trendsApp = null;
    },
    releaseModal() {
      if (this.savedBodyOverflow !== undefined) { document.body.style.overflow = this.savedBodyOverflow; this.savedBodyOverflow = undefined; this.modalReturnFocus?.focus(); }
    },
    modalKeydown(event) {
      if (event.key !== 'Tab') return;
      const roots = [this.calibrationModalOpen ? this.$refs.calibrationDialog : this.$refs.postureDialog, ...(this.demoControlsOpen ? [document.querySelector('.demo-floating-tools')] : [])];
      const items = roots.flatMap(root => root ? [...root.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href]')].filter(el => el.getClientRects().length) : []);
      const index = items.indexOf(document.activeElement);
      event.preventDefault(); items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    },
    toggleDemoPlayback() { this.demoPlaying = !this.demoPlaying; },
    validDemoPitch(value) { return Number.isFinite(value) && value >= -90 && value <= 90; },
    onDemoPitchInput() { this.demoPlaying = false; this.demoSampleGap = true; this.recordDemoSample(); },
    tickDemo() {
      this.demoNow = Date.now();
      if (!this.demoPlaying) return;
      this.demoPhase += 0.1 * this.demoSpeed;
      const t = this.demoPhase;
      this.demoPitch = [22*Math.sin(t*0.7)+8, 15*Math.sin(t*0.7-0.55)+4, 10*Math.sin(t*0.7-1.1), 6*Math.sin(t*0.7-1.6)].map(v => Math.round(v*10)/10);
      this.recordDemoSample();
    },
    recordDemoSample() {
      const now = Date.now(), pitch = this.s.pitch.slice();
      const relative = this.viewMath().differences(pitch.slice(0,3), pitch.slice(1));
      const sample = {t:now, pitch, relative, gapBefore:this.demoSampleGap};
      this.demoSamples.push(sample);
      if (this.demoSamples.length > 601) this.demoSamples.shift();
      if(this.demoStarted!==null)this.demoSessionRecorder?.record(sample);
      // A pause is unmeasured time, including a short pause below the usual gap limit.
      this.demoSampleGap = !this.demoPlaying;
    },
    demoRecorderClass() { if(!globalThis.DemoSession) { /* F04_DEMO_CORE */ } return globalThis.DemoSession; },
    loadDemoHistory() {
      try { const saved=JSON.parse(localStorage.getItem('spt.demo.sessions.v1')||'[]');this.demoHistory=Array.isArray(saved)?saved.filter(item=>item?.meta?.device_id==='browser_demo'&&item.final).slice(-50):[]; }
      catch { this.demoNotice='Không đọc được lịch sử Demo đã lưu.'; }
    },
    saveDemoHistory(records) {
      const unique=new Map([...this.demoHistory,...records].map(record=>[record.meta.session_id,record]));
      const next=[...unique.values()].sort((a,b)=>a.meta.started_at_ms-b.meta.started_at_ms).slice(-50);
      try { localStorage.setItem('spt.demo.sessions.v1',JSON.stringify(next));this.demoHistory=next; }
      catch { this.demoHistory=next;this.demoNotice='Đã giữ phiên Demo trong bộ nhớ; trình duyệt không lưu được lịch sử local.'; }
    },
    async generateDemoHistory(reveal=false) {
      if(this.demoHistoryGenerating)return;
      this.demoHistoryGenerating=true;
      try {
      const Recorder=this.demoRecorderClass(),now=Date.now(),records=[];
      // Keep one randomized example per calendar day; regenerate without duplicating history.
      const monday=new Date(now+7*3600000);monday.setUTCHours(0,0,0,0);
      monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
      const weekStart=monday.getTime()-7*3600000;
      for(let i=0;i<14;i++) {
        const day=weekStart+(i-14)*86400000,start=day+Math.round((8+Math.random()*10)*3600000);
        const recorder=new Recorder({id:'demo_seed_'+day,start,reference:[0,0,0,0],simulateProlonged:true,simulateVibration:true});
        const fraction=0.12+Math.random()*0.46,offset=Math.random()*(1-fraction),phase=Math.random()*6.28,boutCount=1+Math.floor(Math.random()*4);
        const highAngle=30+Math.random()*14,lowAngle=2+Math.random()*8,direction=Math.random()<0.2?-1:1;
        const ratios=[0.45+Math.random()*0.35,0.18+Math.random()*0.25,0.03+Math.random()*0.15];
        const duration=(18+Math.floor(Math.random()*25))*60000,count=duration/250;
        for(let n=0;n<=count;n++) {
          const position=(n/count*boutCount)%1,high=position>=offset&&position<offset+fraction,p1=direction*((high?highAngle:lowAngle)+2*Math.sin(n/20+phase));
          recorder.record({t:start+n*250,pitch:[p1,p1*ratios[0]+Math.sin(phase),p1*ratios[1],p1*ratios[2]]});
        }
        records.push(recorder.finish(start+duration));
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      this.demoHistoryGeneration++;
      this.saveDemoHistory(records);this.demoNotice='Đã tạo 14 phiên ngẫu nhiên trong lịch sử Demo.';
      if(reveal) {
        this.demoControlsOpen=false;
        if(this.viewMode==='3d')await this.setViewMode('2d');
        await this.$nextTick();document.querySelector('.demo-f04-preview')?.scrollIntoView({behavior:'smooth',block:'start'});
      }
      } finally {this.demoHistoryGenerating=false;}
    },
    sensorTimeline(index) { return this.viewMath().timeline(this.chartSamples, index, this.sensorChartScale.limit); },
    demoPreset(name) { this.demoPitch = ({straight:[0,0,0,0], c:[35,25,15,5], s:[30,10,-15,-5]})[name].slice(); this.onDemoPitchInput(); },
    nextCalibrationStep() {
      if (this.calibrationStep<2) this.calibrationStep++;
      else { this.calibrationStep=3; void this.openCalibrationPreview(); }
    },
    async openCalibrationPreview() {
      if ((this.page!=='Demo' && (!this.account || !this.accountDevice)) || this.calibrationModalOpen) return;
      if (this.viewMode==='3d') await this.setViewMode('2d');
      this.calibrationStep=3;
      this.calibrationInitialRevision=this.sessionReference?.reference_rev ?? null;
      this.targetConfirmed=false;
      this.demoCalibrationSaved=false;
      this.view3dError='';
      this.modalReturnFocus=document.activeElement;
      this.savedBodyOverflow=document.body.style.overflow;
      document.body.style.overflow='hidden';
      this.calibrationModalOpen=true;
      await this.$nextTick();
      this.$refs.calibrationDialog?.focus();
      await this.sync3d();
    },
    closeCalibrationPreview() {
      if (!this.calibrationModalOpen) return;
      this.dispose3d();
      this.calibrationModalOpen=false;
      this.releaseModal();
    },
    async setViewMode(mode) {
      if (this.calibrationModalOpen) this.closeCalibrationPreview();
      if (mode === this.viewMode) return;
      if (mode === '3d') { this.modalReturnFocus = document.activeElement; this.savedBodyOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; }
      else this.releaseModal();
      if (mode !== '3d') this.dispose3d();
      this.viewMode = mode;
      this.view3dError = '';
      if (mode === '3d') { await this.$nextTick(); this.$refs.postureDialog?.focus(); await this.sync3d(); }
    },
    async sync3d() {
      const host = this.calibrationModalOpen ? this.$refs.calibration3dHost : this.$refs.posture3dHost;
      if (!host || (!this.calibrationModalOpen && this.viewMode !== '3d') || !this.curve) return;
      try {
        if (!globalThis.posture3dLoad) {
          const load = src => new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = src; script.onload = resolve; script.onerror = () => reject(new Error('Không tải được mô hình 3D.')); document.head.appendChild(script); });
          const version = globalThis.sptAssetVersion ? '?v=' + encodeURIComponent(globalThis.sptAssetVersion) : '';
          globalThis.posture3dLoad = (globalThis.THREE ? Promise.resolve() : load('/spt/vendor/three.min.js')).then(() => globalThis.createPosture3D ? undefined : load('/spt/vendor/posture-3d.js' + version)).catch(error => { globalThis.posture3dLoad = null; throw error; });
        }
        await globalThis.posture3dLoad;
        const currentHost=this.calibrationModalOpen ? this.$refs.calibration3dHost : this.$refs.posture3dHost;
        if ((!this.calibrationModalOpen && this.viewMode !== '3d') || currentHost !== host || !this.curve) return;
        if (this.active3dHost && this.active3dHost!==host) this.dispose3d();
        if (!host._viewer) host._viewer = globalThis.createPosture3D(host);
        this.active3dHost=host;
        host._viewer.update(this.curve);
        this.view3dError='';
      } catch (error) { this.view3dError = 'Không hiển thị được 3D. Hãy thử lại hoặc xem 2D.'; }
    },
    dispose3d() { for (const host of [this.active3dHost,this.$refs.posture3dHost,this.$refs.calibration3dHost]) if (host?._viewer) { host._viewer.destroy(); host._viewer = null; } this.active3dHost=null; },
    reset3d() { (this.calibrationModalOpen ? this.$refs.calibration3dHost : this.$refs.posture3dHost)?._viewer?.reset(); },
    viewMath() {
      if (!globalThis.Spine2D) { /* F02.1_CORE */ }
      if (!globalThis.PostureView) { /* POSTURE_VIEW_CORE */ }
      return globalThis.PostureView;
    },
    toggleSeries(index) { this.selected = this.selected.includes(index) ? this.selected.filter(value => value !== index) : [...this.selected, index]; },
    sensorQuality(index) { const quality = this.s?.sensorStatus?.[index]; return ({missing:'Không tìm thấy MPU',read_error:'Lỗi đọc I2C',stale:'Mẫu quá cũ',motion:'Dữ liệu gia tốc không hợp lệ',offline:'Mất kết nối'})[quality] || 'Chưa có dữ liệu'; },
    signed(value) { return Number.isFinite(value) ? (value > 0.05 ? '+' : '') + (Math.abs(value) < 0.05 ? '0.0' : value.toFixed(1)) : '—'; },
    loadViewConfig(state) {
      this.viewDeviceId = state.deviceId;
      this.localReference = null;
      this.displayDistances = null;
      if (this.accountMode) {
        this.distanceForm = [...(this.viewMath().validDistances(state.distances) ? state.distances : ['', '', ''])];
        return;
      }
      try {
        const saved = JSON.parse(localStorage.getItem(this.viewConfigKey(state.deviceId)) || '{}');
        if (this.viewMath().validDistances(saved.distances)) this.displayDistances = saved.distances;
        if (saved.reference?.pitch?.length === 4 && saved.reference.pitch.every(Number.isFinite)) this.localReference = saved.reference;
        this.distanceForm = [...(this.displayDistances || (this.viewMath().validDistances(state.distances) ? state.distances : ['', '', '']))];
      } catch (_) { /* Invalid or unavailable browser storage leaves live data intact. */ }
    },
    viewConfigKey(deviceId) {
      return this.accountMode ? 'spt.reference.v1.' + JSON.stringify([this.account.uid, deviceId]) : 'spt.display.v1.' + deviceId;
    },
    persistViewConfig() {
      if (this.page === 'Demo' || this.accountMode) return;
      try {
        localStorage.setItem('spt.display.v1.' + this.s.deviceId, JSON.stringify({ distances: this.displayDistances, reference: this.localReference }));
        window.dispatchEvent(new Event('spt-display-change'));
      }
      catch (_) { this.viewNotice = 'Trình duyệt chưa cho phép lưu. Các lựa chọn chỉ giữ đến khi tải lại trang.'; }
    },
    saveDisplayDistances() {
      if (!this.viewMath().validDistances(this.distanceForm)) { this.viewNotice = 'Nhập đủ ba khoảng cách từ 0 đến 1000 mm (lớn hơn 0).'; return; }
      this.displayDistances = [...this.distanceForm];
      this.viewNotice = this.accountMode ? 'Đã áp dụng khoảng cách cho sơ đồ trên trang này.' : 'Đã lưu khoảng cách cho sơ đồ trên trình duyệt này.';
      this.persistViewConfig();
    },
    captureViewReference() {
      if (!this.s.valid || this.s.pitch?.length !== 4 || !this.s.pitch.every(Number.isFinite)) return false;
      this.localReference = { pitch: [...this.s.pitch], timestamp: Date.now(), geometryRev: this.s.geometryRev, calibrationRev: this.s.calibrationRev };
      this.guideExpanded = false;
      this.showSavedCurve = true;
      if (this.page === 'Demo') this.comparisonMode = 'personal';
      this.viewNotice = this.accountMode ? 'Đã lưu tư thế ngồi để so sánh trên trang này.' : 'Đã lưu tư thế ngồi trên trình duyệt này.';
      this.persistViewConfig();
      return true;
    },
    clearViewReference() {
      this.localReference = null;
      if (this.page === 'Demo') this.comparisonMode = 'zero';
      this.viewNotice = 'Đã xóa tư thế ngồi lưu trên trình duyệt.';
      this.persistViewConfig();
    },
    finite(value) { return Number.isFinite(value); },
    fmt(value) { return Number.isFinite(value) ? value.toFixed(1) : '—'; },
    degrees(value) { return Number.isFinite(value) ? this.fmt(value) + '°' : '—'; },
    postureLabel(value) { return { seated: 'Ngồi', standing: 'Đứng' }[value] || 'Chưa ghi tư thế'; },
    date(timestamp) {
      return timestamp ? new Date(timestamp).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—';
    },
    timeLabel(timestamp, { includeSeconds = true } = {}) {
      return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleTimeString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: includeSeconds ? '2-digit' : undefined
      }) : '--:--';
    },
    sessionTitle({ started, ended }) {
      if (!Number.isFinite(started)) return 'Chưa có giờ bắt đầu';
      const localDate = timestamp => new Date(timestamp).toLocaleDateString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric'
      });
      const startTime = this.timeLabel(started, { includeSeconds: false });
      const startDate = localDate(started);
      if (!Number.isFinite(ended)) return `${startTime} ngày ${startDate} (chưa có giờ kết thúc)`;
      const endTime = this.timeLabel(ended, { includeSeconds: false });
      const endDate = localDate(ended);
      return startDate === endDate ? `${startTime} - ${endTime} ngày ${startDate}` :
        `${startTime} ngày ${startDate} - ${endTime} ngày ${endDate}`;
    },
    duration(milliseconds) {
      if (!Number.isFinite(milliseconds)) return '—';
      const totalSeconds = Math.floor(milliseconds / 1000);
      return Math.floor(totalSeconds / 60) + ' phút ' + totalSeconds % 60 + ' giây';
    },
    elapsed(session) { return session.elapsedMs ?? (session.ended ? session.ended - session.started : null); },
    clockTime(milliseconds) {
      const totalSeconds = Math.floor(Math.max(0, milliseconds || 0) / 1000);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor(totalSeconds / 60) % 60;
      const seconds = totalSeconds % 60;
      const minuteAndSecond = String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
      return hours > 0 ? String(hours).padStart(2, '0') + ':' + minuteAndSecond : minuteAndSecond;
    },
    dispatch(payload) {
      if (this.page === 'Demo') {
        if (payload.kind === 'command' && payload.command === 'START_SESSION' && this.s.valid) {
          if(this.demoStarted!==null)return;
          this.demoStarted = Date.now();
          const Recorder=this.demoRecorderClass();
          this.demoSessionRecorder=new Recorder({id:'demo_'+crypto.randomUUID(),start:this.demoStarted,reference:this.referencePitch,distances:this.demoDistances});
          this.demoSamples=[];this.demoSampleGap=false;this.demoPlaying=true;
          this.recordDemoSample();this.demoNotice = 'Đã bắt đầu phiên demo.';
        } else if (payload.kind === 'command' && payload.command === 'STOP_SESSION') {
          if(this.demoStarted===null)return;
          if(this.demoPlaying)this.recordDemoSample();const record=this.demoSessionRecorder.finish(Date.now());
          this.demoSessionRecorder=null;this.demoStarted = null; this.demoPlaying = false; this.demoNotice = 'Đã lưu phiên vào lịch sử Demo.';
          this.saveDemoHistory([record]);
        }
        return;
      }
      if (this.accountMode) void this.accountDispatch(payload);
      else this.send({ payload: payload });
    },
    command(commandType, payload = {}) {
      this.dispatch({ kind: 'command', command: commandType, payload: payload });
    },
    startSession() {
      if (this.accountMode && (!this.sessionReference || this.calibrationCapturing)) return;
      this.targetConfirmed = false;
      this.command('START_SESSION', { mode: this.sessionReference ? 'reference' : 'measurement_only' });
    },
    toggleSeatedGuide() {
      this.guideExpanded = (this.accountMode || this.page==='Demo') ? !this.guideExpanded : !this.guideOpen;
      this.calibrationStep=0;
      this.targetConfirmed = false;
    },
    saveReference() {
      if (this.referenceBlock || !this.targetConfirmed) return;
      if (this.page === 'Demo') {
        this.demoPlaying = false;
        if (this.captureViewReference()) {
          this.demoCalibrationSaved = true;
          try { localStorage.setItem('spt.demo.reference.v1', JSON.stringify(this.localReference)); }
          catch (_) { this.viewNotice = 'Trình duyệt chưa cho phép lưu. Mốc Demo chỉ giữ đến khi tải lại trang.'; }
        }
        return;
      }
      if (this.accountMode) { void this.savePersonalCalibration(); return; }
      this.targetConfirmed = false;
      if (this.canSaveSessionReference) this.command('SAVE_REFERENCE', { posture: 'seated', guided_confirmation: true });
      else this.captureViewReference();
    },
    async savePersonalCalibration() {
      const uid = this.account?.uid, deviceId = this.accountDevice;
      if (!uid || !deviceId || this.calibrationSubmitting) return;
      this.calibrationSubmitting = true;
      this.calibrationError = '';
      this.guideExpanded = true;
      this.targetConfirmed = false;
      try {
        await this.accountApi(uid).request(`/devices/${encodeURIComponent(deviceId)}/calibration`, {
          method: 'POST', body: { guided_confirmation: true, tolerance_deg: this.calibrationTolerance }
        });
        if (uid === this.account?.uid && deviceId === this.accountDevice) await this.accountDispatch({kind:'tick'});
      } catch (error) {
        if (uid === this.account?.uid && deviceId === this.accountDevice) this.calibrationError = error.message;
      } finally { this.calibrationSubmitting = false; }
    },

    // Chỉ đổi kết quả hình học sang SVG. Toàn bộ công thức dựng cung nằm ở core.
    geometry(pitchDegrees) {
      if (!['demo', 'connected'].includes(this.s?.mode)) return null;
      return this.viewMath().posture(this.s, pitchDegrees, this.page === 'Demo' ? null : this.displayDistances);
    },
    timeline(seriesIndex) {
      return this.viewMath().timeline(this.chartSamples, seriesIndex, this.chartScale.limit);
    },
    chooseSession(session) {
      this.chosenId = session.id;
      this.noteDraft = session.note || '';
      if (this.s.mode === 'connected') this.dispatch({ kind: 'historyDetail', id: session.id });
      this.$nextTick(() => this.showHistoryDetail());
    },
    showHistoryDetail() {
      const detail = this.$refs.historyDetail;
      detail?.focus({ preventScroll: true });
      detail?.scrollIntoView({ block: 'start' });
    },
    loadOlder(more) { this.dispatch({ kind: 'historyDetail', id: this.chosenId, more }); },
    sessionAverage(session, sensorIndex) {
      const samples = session.samples.filter(sample => sample.pitch && Number.isFinite(sample.pitch[sensorIndex]));
      if (!samples.length) return '—';
      const sum = samples.reduce((total, sample) => total + sample.pitch[sensorIndex], 0);
      return this.fmt(sum / samples.length);
    },
    sessionMax(session, sensorIndex) {
      const samples = (session.samples || []).filter(sample => sample.pitch && Number.isFinite(sample.pitch[sensorIndex]));
      return samples.length ? this.fmt(Math.max(...samples.map(sample => sample.pitch[sensorIndex]))) : '—';
    },
    sessionRelative(session, sensorIndex) {
      const samples = (session.samples || []).filter(sample => sample.pitch && Number.isFinite(sample.pitch[sensorIndex]) && Number.isFinite(sample.pitch[sensorIndex + 1]));
      if (!samples.length) return '—';
      const sum = samples.reduce((total, sample) => total + sample.pitch[sensorIndex] - sample.pitch[sensorIndex + 1], 0);
      return this.fmt(sum / samples.length);
    },
    historyLine(session, sensorIndex, range) {
      const samples = session.samples || [];
      const elapsedMs = this.elapsed(session);
      let path = '';
      let previous = null;
      samples.forEach((sample, index) => {
        const angleDegrees = sample.pitch?.[sensorIndex];
        if (!Number.isFinite(angleDegrees)) { previous = null; return; }
        const positionX = elapsedMs > 0 ? Math.max(0, Math.min(600, (sample.t - session.started) * 600 / elapsedMs))
          : samples.length > 1 ? index * 600 / (samples.length - 1) : 0;
        const positionY = 90 - angleDegrees * 80 / range;
        let connects = previous && !sample.gapBefore;
        if (connects) {
          connects = Number.isSafeInteger(sample.firstSeq) && Number.isSafeInteger(previous.seq)
            ? sample.firstSeq === previous.seq + 1
            : !session.gaps?.some(gap => gap.startMono < sample.mono && (gap.endMono ?? Infinity) > previous.mono);
        }
        path += connects ? ` L ${positionX} ${positionY}` : ` M ${positionX} ${positionY} h 0`;
        previous = sample;
      });
      return path;
    },
    dayLabel(dayIndex) {
      const date = new Date(Date.now() - (6 - dayIndex) * 86400000);
      return date.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' });
    },
    demoLine(values) {
      return values.map((value, index) => (index ? 'L ' : 'M ') + index * 100 + ' ' + (150 - value * 7)).join(' ');
    }
  }
};
</script>
