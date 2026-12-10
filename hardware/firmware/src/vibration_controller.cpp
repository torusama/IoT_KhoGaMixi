#include "vibration_controller.h"

#include <math.h>

namespace {
constexpr uint64_t MaxMetricGapUs = 250000;
constexpr uint32_t MaxReminderDurationMs = 3600000;
constexpr uint64_t ReminderPulseGapUs = 120000;
constexpr uint8_t ReminderPulseCount = 5;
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
    const uint64_t nowUs = actuationUs ? actuationUs : metric.timeUs;
    if (!metric.sessionActive || !metric.metricValid || metric.gap || !isfinite(metric.deviationDeg) ||
        metric.deviationDeg < 0 || metric.deviationDeg > 180) {
        clearAutomaticReminder(nowUs);
        lastMetricUs_ = 0;
        testPulseUntilUs_ = 0;
        return;
    }

    if (lastMetricUs_ && (metric.timeUs <= lastMetricUs_ || metric.timeUs - lastMetricUs_ >= MaxMetricGapUs))
        clearAutomaticReminder(nowUs);
    lastMetricUs_ = metric.timeUs;

    if (!config_.enabled || metric.deviationDeg <= config_.releaseDeg) {
        clearAutomaticReminder(nowUs);
        return;
    }

    if (!trackingBad_ && metric.deviationDeg >= config_.triggerDeg) {
        trackingBad_ = true;
        badSinceUs_ = metric.timeUs;
    }
    if (!trackingBad_ || metric.timeUs < badSinceUs_ ||
        metric.timeUs - badSinceUs_ < uint64_t(config_.holdMs) * 1000) return;

    if (automaticReminderActive(nowUs)) automaticPeakDeg_ = fmaxf(automaticPeakDeg_, metric.deviationDeg);
    if (nowUs >= nextReminderUs_ && nowUs >= testPulseUntilUs_) {
        const uint64_t pulseUs = uint64_t(config_.pulseMs) * 1000;
        const uint64_t seriesDurationUs = ReminderPulseCount * pulseUs + (ReminderPulseCount - 1) * ReminderPulseGapUs;
        automaticReminderStartedUs_ = nowUs;
        automaticReminderUntilUs_ = nowUs + seriesDurationUs;
        automaticPeakDeg_ = metric.deviationDeg;
        nextReminderUs_ = automaticReminderUntilUs_ + reminderRestUs();
    }
}

bool VibrationController::testPulse(uint32_t durationMs, uint64_t nowUs) {
    if (durationMs < MinTestPulseMs || durationMs > MaxTestPulseMs ||
        automaticReminderActive(nowUs) || nowUs < testPulseUntilUs_) return false;
    testPulseUntilUs_ = nowUs + uint64_t(durationMs) * 1000;
    return true;
}

void VibrationController::clearAutomaticReminder(uint64_t nowUs) {
    if (automaticReminderActive(nowUs)) nextReminderUs_ = nowUs + reminderRestUs();
    badSinceUs_ = 0;
    automaticReminderUntilUs_ = 0;
    automaticReminderStartedUs_ = 0;
    automaticPeakDeg_ = 0;
    trackingBad_ = false;
}

void VibrationController::stop(uint64_t nowUs) {
    clearAutomaticReminder(nowUs);
    lastMetricUs_ = 0;
    nextReminderUs_ = 0;
    testPulseUntilUs_ = 0;
}

void VibrationController::expire(uint64_t nowUs) {
    if (automaticReminderUntilUs_ && nowUs >= automaticReminderUntilUs_) {
        automaticReminderUntilUs_ = 0;
        nextReminderUs_ = nowUs + reminderRestUs();
    }
    if (automaticReminderActive(nowUs) && nowUs >= lastMetricUs_ + MaxMetricGapUs) clearAutomaticReminder(nowUs);
    if (testPulseUntilUs_ && nowUs >= testPulseUntilUs_) testPulseUntilUs_ = 0;
}

uint64_t VibrationController::reminderRestUs() const {
    const uint64_t cooldownUs = uint64_t(config_.cooldownMs) * 1000;
    return cooldownUs > ReminderPulseGapUs ? cooldownUs : ReminderPulseGapUs;
}

bool VibrationController::motorOn(uint64_t nowUs) const {
    if (nowUs < testPulseUntilUs_) return true;
    if (!automaticReminderActive(nowUs)) return false;
    const uint64_t pulseUs = uint64_t(config_.pulseMs) * 1000;
    return (nowUs - automaticReminderStartedUs_) % (pulseUs + ReminderPulseGapUs) < pulseUs;
}

bool VibrationController::automaticReminderActive(uint64_t nowUs) const {
    return nowUs >= automaticReminderStartedUs_ && nowUs < automaticReminderUntilUs_;
}

uint64_t VibrationController::automaticReminderStartedUs() const { return automaticReminderStartedUs_; }
float VibrationController::automaticPeakDeg() const { return automaticPeakDeg_; }

uint64_t VibrationController::nextDeadlineUs(uint64_t nowUs) const {
    if (!automaticReminderActive(nowUs)) return testPulseUntilUs_;
    const uint64_t pulseUs = uint64_t(config_.pulseMs) * 1000;
    const uint64_t periodUs = pulseUs + ReminderPulseGapUs;
    const uint64_t phaseUs = (nowUs - automaticReminderStartedUs_) % periodUs;
    const uint64_t nextEdgeUs = nowUs - phaseUs + (phaseUs < pulseUs ? pulseUs : periodUs);
    const uint64_t freshnessDeadlineUs = lastMetricUs_ + MaxMetricGapUs;
    return freshnessDeadlineUs < nextEdgeUs ? freshnessDeadlineUs : nextEdgeUs;
}
