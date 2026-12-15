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

constexpr uint32_t MaxAutomaticReminderMs = 5000;
constexpr ReminderConfig DefaultReminderConfig = {true, 5.0f, 4.0f, 0, 25000, MaxAutomaticReminderMs};
constexpr uint32_t MinTestPulseMs = 20;
constexpr uint32_t MaxTestPulseMs = 2000;

bool validReminderConfig(const ReminderConfig &config);

class VibrationController {
public:
    explicit VibrationController(const ReminderConfig &config = DefaultReminderConfig);
    bool configure(const ReminderConfig &config);
    void observe(const ReminderMetric &metric, uint64_t actuationUs = 0);
    bool testPulse(uint32_t durationMs, uint64_t nowUs);
    void stop();
    void expire(uint64_t nowUs);
    bool motorOn(uint64_t nowUs) const;
    bool automaticReminderActive(uint64_t nowUs) const;
    uint64_t automaticReminderStartedUs() const;
    float automaticPeakDeg() const;
    uint64_t nextDeadlineUs(uint64_t nowUs) const;

private:
    void clearAutomaticReminder();
    ReminderConfig config_;
    uint64_t badSinceUs_ = 0;
    uint64_t lastMetricUs_ = 0;
    uint64_t nextReminderUs_ = 0;
    uint64_t automaticReminderUntilUs_ = 0;
    uint64_t automaticReminderStartedUs_ = 0;
    uint64_t testPulseUntilUs_ = 0;
    float automaticPeakDeg_ = 0;
    bool trackingBad_ = false;
};
