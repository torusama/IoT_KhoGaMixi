'use strict';
const { randomUUID } = require('node:crypto');
const { assert } = require('./errors');
const { ReferenceCapture, completeFrame, relativeAngles } = require('./reference');

// Idle heartbeats carry the latest actual MPU sample about once per second.
const maxHeartbeatGapUs = 1500000;
const timeoutMs = 45000;
class PostureCalibration {
  constructor({ store, service, now = Date.now }) {
    Object.assign(this, { store, service, now });
    this.captures = new Map();
    this.references = new Map();
  }
  async current(deviceId) {
    if (!this.references.has(deviceId)) this.references.set(deviceId, await this.store.get(`posture_calibrations/${deviceId}/current`) || null);
    return this.references.get(deviceId);
  }
  matches(reference, device) {
    const config = device?.state?.config;
    // A saved setup still unlocks history while a device is offline or not yet announced.
    return !!reference && (!config || reference.calibration_rev === config.calibration_rev && reference.geometry_rev === config.geometry_rev);
  }
  async view(deviceId) {
    const device = this.service.devices.has(deviceId) ? this.service.device(deviceId) : null;
    const reference = await this.current(deviceId);
    const capture = this.captures.get(deviceId);
    if (capture?.active && !capture.saving && (this.now() - capture.startedAt > timeoutMs || device?.connection !== 'online')) {
      capture.active = false;
      capture.progress = { ...capture.progress, status: 'error', message: device?.connection !== 'online'
        ? 'Mất kết nối thiết bị. Kết nối lại rồi thử hiệu chỉnh.' : 'Chưa ghi được tư thế ổn định. Giữ yên rồi thử lại.' };
    }
    return { reference, ready: this.matches(reference, device), capture: capture?.progress || null };
  }
  async start(deviceId, confirmed, toleranceDeg = 10) {
    assert(confirmed === true, 'GUIDANCE_REQUIRED', 'Xác nhận đã chỉnh cách ngồi theo hướng dẫn.');
    assert(Number.isFinite(toleranceDeg) && toleranceDeg >= 1 && toleranceDeg <= 45,
      'INVALID_TOLERANCE', 'Ngưỡng so sánh cần từ 1° đến 45°.');
    const device = this.service.device(deviceId);
    assert(device.connection === 'online' && device.state_age_ms <= 1500, 'DEVICE_OFFLINE', 'Đang chờ số đo mới từ ESP32.', 409);
    this.service.synchronizedDevice(deviceId);
    assert(device.state.state === 'IDLE' && !device.pending_command_id, 'SESSION_LOCKED',
      'Phiên chưa kết thúc hoặc còn lệnh đang chờ. Kết thúc phiên và chờ lệnh hoàn tất trước khi hiệu chỉnh.', 409);
    assert(this.freshFrame(device.state) && completeFrame(device.state.idle_sample), 'SENSOR_INVALID', 'Cần số đo hợp lệ từ đủ bốn MPU để hiệu chỉnh.', 409);
    if (this.captures.get(deviceId)?.active) return this.view(deviceId);
    const collector = new ReferenceCapture({ maxGapUs: maxHeartbeatGapUs });
    this.captures.set(deviceId, { collector, active: true, toleranceDeg, startedAt: this.now(), bootId: device.state.boot_id,
      geometryRev: device.state.config.geometry_rev, calibrationRev: device.state.config.calibration_rev,
      afterSampleUs: device.state.idle_sample.t_mono_us, progress: { ...collector.progress } });
    return this.view(deviceId);
  }
  freshFrame(wire) {
    return !!wire?.idle_sample && Number.isSafeInteger(wire.t_mono_us) &&
      wire.t_mono_us >= wire.idle_sample.t_mono_us && wire.t_mono_us - wire.idle_sample.t_mono_us <= 250000;
  }
  async observe(deviceId) {
    const capture = this.captures.get(deviceId);
    if (!capture?.active || capture.saving) return;
    await this.view(deviceId);
    if (!capture.active) return;
    const device = this.service.device(deviceId), wire = device.state;
    if (!wire) {
      capture.active = false;
      capture.progress = { ...capture.progress, status: 'error', message: 'Thiết bị đang đồng bộ trạng thái. Vui lòng bắt đầu hiệu chỉnh lại.' };
      return;
    }
    if (wire.boot_id !== capture.bootId || wire.config.geometry_rev !== capture.geometryRev ||
        wire.config.calibration_rev !== capture.calibrationRev || wire.state !== 'IDLE') {
      capture.active = false;
      capture.progress = { ...capture.progress, status: 'error', message: 'Thiết bị hoặc cách lắp đã thay đổi. Vui lòng hiệu chỉnh lại.' };
      return;
    }
    if (!this.freshFrame(wire)) {
      capture.collector.frames = [];
      capture.collector.update('invalid', 0);
      capture.progress = { ...capture.collector.progress };
      return;
    }
    const frame = wire.idle_sample;
    if (frame.t_mono_us <= capture.afterSampleUs) return;
    const angles = capture.collector.add(frame);
    capture.progress = { ...capture.collector.progress };
    if (!angles) return;
    capture.saving = true;
    capture.progress = { ...capture.progress, status: 'saving' };
    const reference = { reference_rev: 'personal_' + randomUUID().replaceAll('-', ''), device_id: deviceId,
      posture: 'seated', pitch_deg: angles, relative_deg: relativeAngles(angles),
      calibration_rev: capture.calibrationRev, geometry_rev: capture.geometryRev,
      captured_at_unix_ms: this.now(), captured_at_mono_us: frame.t_mono_us, boot_id: capture.bootId,
      sample_count: capture.collector.frames.length, stable_ms: capture.progress.stable_ms, tolerance_deg: capture.toleranceDeg,
      source: 'mpu_idle_samples', simulated: wire.simulated === true };
    try {
      // Replace the current reference and preserve history in one durable write.
      await this.store.update({ [`posture_calibrations/${deviceId}/current`]: reference,
        [`posture_calibrations/${deviceId}/history/${reference.reference_rev}`]: reference });
      this.references.set(deviceId, reference);
      capture.progress = { ...capture.progress, status: 'saved' };
    } catch {
      capture.progress = { ...capture.progress, status: 'error', message: 'Chưa lưu được mốc vào cơ sở dữ liệu. Mốc cũ vẫn được giữ; vui lòng thử lại.' };
    }
    capture.active = false;
  }
}
module.exports = { PostureCalibration };
