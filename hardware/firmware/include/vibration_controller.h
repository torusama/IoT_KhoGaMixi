#pragma once

#include <stdint.h>

struct ReminderConfig {
    bool enabled;
    float triggerDeg;
    float releaseDeg;
    uint32_t holdMs;
    uint32_t cooldownMs;
    uint32_t pulseMs;
};

struct ReminderMetric {
    uint64_t timeUs;
    float deviationDeg;
    bool sessionActive;
    bool metricValid;
    bool gap;
};

// These values were calibrated for P1-only deviation; they are not validated RMS thresholds.
constexpr ReminderConfig DefaultReminderConfig = {true, 0.1f, 0.005f, 0, 2000, 2000};
constexpr uint32_t MinTestPulseMs = 20;
constexpr uint32_t MaxTestPulseMs = 2000;

bool validReminderConfig(const ReminderConfig &config);

class VibrationController {
public:
    explicit VibrationController(const ReminderConfig &config = DefaultReminderConfig);
    bool configure(const ReminderConfig &config, uint64_t nowUs);
    void observe(const ReminderMetric &metric, uint64_t actuationUs = 0);
    bool testPulse(uint32_t durationMs, uint64_t nowUs);
    void stop(uint64_t nowUs);
    void expire(uint64_t nowUs);
    bool motorOn(uint64_t nowUs) const;
    bool automaticPulseActive(uint64_t nowUs) const;
    uint64_t automaticPulseStartedUs() const;
    float automaticPeakDeg() const;
    uint64_t nextDeadlineUs() const;

private:
    ReminderConfig config_;
    uint64_t badSinceUs_ = 0;
    uint64_t lastMetricUs_ = 0;
    uint64_t lastPulseUs_ = 0;
    uint64_t automaticPulseUntilUs_ = 0;
    uint64_t automaticPulseStartedUs_ = 0;
    uint64_t testPulseUntilUs_ = 0;
    float automaticPeakDeg_ = 0;
    bool trackingBad_ = false;
};
