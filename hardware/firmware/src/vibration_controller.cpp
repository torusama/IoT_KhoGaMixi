#include "vibration_controller.h"

#include <math.h>

namespace {
constexpr uint64_t MaxMetricGapUs = 250000;
constexpr uint32_t MaxReminderDurationMs = 3600000;
}

bool validReminderConfig(const ReminderConfig &config) {
    return isfinite(config.triggerDeg) && isfinite(config.releaseDeg) &&
        config.triggerDeg > 0 && config.triggerDeg <= 180 &&
        config.releaseDeg >= 0 && config.releaseDeg < config.triggerDeg &&
        config.holdMs <= MaxReminderDurationMs &&
        config.cooldownMs >= config.pulseMs && config.cooldownMs <= MaxReminderDurationMs &&
        config.pulseMs >= MinTestPulseMs && config.pulseMs <= MaxTestPulseMs;
}

VibrationController::VibrationController(const ReminderConfig &config)
    : config_(validReminderConfig(config) ? config : DefaultReminderConfig) {}

bool VibrationController::configure(const ReminderConfig &config, uint64_t nowUs) {
    if (!validReminderConfig(config)) return false;
    config_ = config;
    stop(nowUs);
    return true;
}

void VibrationController::observe(const ReminderMetric &metric, uint64_t actuationUs) {
    if (!metric.sessionActive || !metric.metricValid || metric.gap || !isfinite(metric.deviationDeg) ||
        metric.deviationDeg < 0 || metric.deviationDeg > 180) {
        badSinceUs_ = 0;
        lastMetricUs_ = 0;
        trackingBad_ = false;
        automaticPulseUntilUs_ = 0;
        automaticPulseStartedUs_ = 0;
        automaticPeakDeg_ = 0;
        testPulseUntilUs_ = 0;
        return;
    }

    if (lastMetricUs_ && (metric.timeUs <= lastMetricUs_ || metric.timeUs - lastMetricUs_ >= MaxMetricGapUs)) {
        badSinceUs_ = 0;
        trackingBad_ = false;
        automaticPulseUntilUs_ = 0;
        automaticPulseStartedUs_ = 0;
        automaticPeakDeg_ = 0;
    }
    lastMetricUs_ = metric.timeUs;

    if (!config_.enabled) {
        badSinceUs_ = 0;
        trackingBad_ = false;
        automaticPulseUntilUs_ = 0;
        automaticPulseStartedUs_ = 0;
        automaticPeakDeg_ = 0;
        return;
    }

    if (metric.deviationDeg <= config_.releaseDeg) {
        badSinceUs_ = 0;
        trackingBad_ = false;
        automaticPulseUntilUs_ = 0;
        automaticPulseStartedUs_ = 0;
        automaticPeakDeg_ = 0;
        return;
    }

    if (!trackingBad_ && metric.deviationDeg >= config_.triggerDeg) {
        trackingBad_ = true;
        badSinceUs_ = metric.timeUs;
    }
    if (!trackingBad_ || metric.timeUs < badSinceUs_ ||
        metric.timeUs - badSinceUs_ < uint64_t(config_.holdMs) * 1000) return;

    const uint64_t nowUs = actuationUs ? actuationUs : metric.timeUs;
    if (automaticPulseActive(nowUs)) automaticPeakDeg_ = fmaxf(automaticPeakDeg_, metric.deviationDeg);
    const bool cooldownElapsed = !lastPulseUs_ ||
        (nowUs >= lastPulseUs_ && nowUs - lastPulseUs_ >= uint64_t(config_.cooldownMs) * 1000);
    if (cooldownElapsed && nowUs >= automaticPulseUntilUs_ && nowUs >= testPulseUntilUs_) {
        automaticPulseStartedUs_ = nowUs;
        automaticPulseUntilUs_ = nowUs + uint64_t(config_.pulseMs) * 1000;
        automaticPeakDeg_ = metric.deviationDeg;
        lastPulseUs_ = nowUs;
    }
}

bool VibrationController::testPulse(uint32_t durationMs, uint64_t nowUs) {
    if (durationMs < MinTestPulseMs || durationMs > MaxTestPulseMs || motorOn(nowUs)) return false;
    testPulseUntilUs_ = nowUs + uint64_t(durationMs) * 1000;
    return true;
}

void VibrationController::stop(uint64_t) {
    badSinceUs_ = 0;
    lastMetricUs_ = 0;
    lastPulseUs_ = 0;
    automaticPulseUntilUs_ = 0;
    automaticPulseStartedUs_ = 0;
    testPulseUntilUs_ = 0;
    automaticPeakDeg_ = 0;
    trackingBad_ = false;
}

void VibrationController::expire(uint64_t nowUs) {
    if (automaticPulseUntilUs_ && nowUs >= automaticPulseUntilUs_) automaticPulseUntilUs_ = 0;
    if (testPulseUntilUs_ && nowUs >= testPulseUntilUs_) testPulseUntilUs_ = 0;
}

bool VibrationController::motorOn(uint64_t nowUs) const {
    return nowUs < automaticPulseUntilUs_ || nowUs < testPulseUntilUs_;
}

bool VibrationController::automaticPulseActive(uint64_t nowUs) const {
    return nowUs < automaticPulseUntilUs_;
}

uint64_t VibrationController::automaticPulseStartedUs() const { return automaticPulseStartedUs_; }
float VibrationController::automaticPeakDeg() const { return automaticPeakDeg_; }

uint64_t VibrationController::nextDeadlineUs() const {
    if (!automaticPulseUntilUs_) return testPulseUntilUs_;
    if (!testPulseUntilUs_) return automaticPulseUntilUs_;
    return automaticPulseUntilUs_ < testPulseUntilUs_ ? automaticPulseUntilUs_ : testPulseUntilUs_;
}
