#include "vibration_actuator.h"

#include <Arduino.h>
#include <Preferences.h>
#include <esp_timer.h>
#include <atomic>
#include <string.h>

#include "device_config.h"

namespace {
constexpr uint32_t StoredConfigMagic = 0x53505456;
constexpr uint16_t StoredConfigVersion = 4;
constexpr TickType_t MaxCommandWait = pdMS_TO_TICKS(5);
std::atomic<bool> metricQueueOverflow{false};
std::atomic<bool> forcedStop{false};

struct StoredReminderConfig {
    uint32_t magic;
    uint16_t version;
    uint8_t enabled;
    uint8_t reserved;
    float triggerDeg;
    float releaseDeg;
    uint32_t holdMs;
    uint32_t cooldownMs;
    uint32_t pulseMs;
};

bool saveReminderConfig(const ReminderConfig &config) {
    if (!validReminderConfig(config)) return false;
    StoredReminderConfig stored = {};
    stored.magic = StoredConfigMagic;
    stored.version = StoredConfigVersion;
    stored.enabled = config.enabled ? 1 : 0;
    stored.triggerDeg = config.triggerDeg;
    stored.releaseDeg = config.releaseDeg;
    stored.holdMs = config.holdMs;
    stored.cooldownMs = config.cooldownMs;
    stored.pulseMs = config.pulseMs;
    Preferences preferences;
    if (!preferences.begin("spt", false)) return false;
    const size_t written = preferences.putBytes("reminder", &stored, sizeof(stored));
    StoredReminderConfig check = {};
    const size_t read = preferences.getBytes("reminder", &check, sizeof(check));
    preferences.end();
    return written == sizeof(stored) && read == sizeof(check) && memcmp(&stored, &check, sizeof(stored)) == 0;
}

void setMotor(bool on) {
#if SPT_VIBRATION_ENABLED
    const bool level = SPT_VIBRATION_ACTIVE_HIGH ? on : !on;
    digitalWrite(SPT_VIBRATION_PIN, level ? HIGH : LOW);
#else
    (void)on;
#endif
}

void reportResult(const VibrationQueues &queues, const VibrationCommand &command,
    VibrationResultType type, const char *reason, const ReminderConfig &config) {
    VibrationResult result = {};
    result.type = type;
    strcpy(result.commandId, command.commandId);
    if (reason) strcpy(result.reason, reason);
    result.config = config;
    if (xQueueSend(queues.results, &result, 0) != pdTRUE)
        Serial.println("Vibration result queue full; command result unavailable");
}

void reportReminderEnded(const VibrationQueues &queues, uint64_t startedAtUs, uint64_t endedAtUs,
    uint32_t durationMs, float peakDeg, float thresholdDeg) {
    VibrationResult result = {};
    result.type = VibrationResultType::AutomaticReminderEnded;
    result.startedAtUs = startedAtUs;
    result.endedAtUs = endedAtUs;
    result.durationMs = durationMs;
    result.peakDeg = peakDeg;
    result.thresholdDeg = thresholdDeg;
    if (xQueueSend(queues.results, &result, 0) != pdTRUE)
        Serial.println("Vibration event queue full; automatic reminder event unavailable");
}
}

bool loadReminderConfig(ReminderConfig &config) {
    config = DefaultReminderConfig;
    Preferences preferences;
    if (!preferences.begin("spt", true)) return false;
    const size_t size = preferences.getBytesLength("reminder");
    if (!size) {
        preferences.end();
        return true;
    }
    StoredReminderConfig stored = {};
    const size_t read = size == sizeof(stored) ? preferences.getBytes("reminder", &stored, sizeof(stored)) : 0;
    preferences.end();
    if (read == sizeof(stored) && stored.magic == StoredConfigMagic && stored.version == 1) {
        config = DefaultReminderConfig;
        return saveReminderConfig(config);
    }
    ReminderConfig loaded = {stored.enabled == 1, stored.triggerDeg, stored.releaseDeg,
        stored.holdMs, stored.cooldownMs, stored.pulseMs};
    if (read != sizeof(stored) || stored.magic != StoredConfigMagic || stored.version < 2 || stored.version > StoredConfigVersion ||
        stored.enabled > 1 || !validReminderConfig(loaded)) return false;
    if (stored.version == 2) {
        loaded.triggerDeg = 5.0f;
        loaded.releaseDeg = 4.0f;
    }
    if (stored.version < StoredConfigVersion) {
        loaded.holdMs = DefaultReminderConfig.holdMs;
        loaded.cooldownMs = DefaultReminderConfig.cooldownMs;
        loaded.pulseMs = DefaultReminderConfig.pulseMs;
        if (!saveReminderConfig(loaded)) Serial.println("Reminder timing migration could not save to NVS");
    }
    config = loaded;
    return true;
}

void setupVibrationOutput() {
#if SPT_VIBRATION_ENABLED
    pinMode(SPT_VIBRATION_PIN, OUTPUT);
    setMotor(false);
#endif
}

bool submitReminderMetric(const VibrationQueues &queues, const ReminderMetric &metric) {
    if (forcedStop.load()) return false;
    if (xQueueSend(queues.metrics, &metric, 0) == pdTRUE) return true;
    metricQueueOverflow.store(true);
    return false;
}

void beginVibrationSession() { forcedStop.store(false); }

void requestVibrationStop(const VibrationQueues &queues) {
    forcedStop.store(true);
    VibrationCommand stop = {};
    stop.type = VibrationCommandType::Stop;
    if (xQueueSendToFront(queues.commands, &stop, 0) != pdTRUE) metricQueueOverflow.store(true);
}

void vibrationTask(void *argument) {
    const VibrationQueues queues = *static_cast<VibrationQueues *>(argument);
    VibrationController controller(queues.initialConfig);
    ReminderConfig controllerConfig = queues.initialConfig;
    bool motorState = false;
    setMotor(false);
    VibrationCommand command = {};
    bool commandReady = false;
    uint64_t automaticReminderStartUs = 0;
    float automaticReminderPeakDeg = 0;
    float automaticReminderThresholdDeg = 0;
    VibrationCommand pendingStopResult = {};
    bool stopResultPending = false;

    for (;;) {
        if (!commandReady) commandReady = xQueueReceive(queues.commands, &command, 0) == pdTRUE;
        if (commandReady) {
            commandReady = false;
            const uint64_t now = esp_timer_get_time();
            if (command.type == VibrationCommandType::Configure) {
                ReminderMetric stale = {};
                while (xQueueReceive(queues.metrics, &stale, 0) == pdTRUE) {}
                if (!validReminderConfig(command.config)) {
                    reportResult(queues, command, VibrationResultType::Rejected, "INVALID_CONFIG", controllerConfig);
                } else if (!saveReminderConfig(command.config)) {
                    reportResult(queues, command, VibrationResultType::Rejected, "CONFIG_STORAGE_FAILED", controllerConfig);
                } else {
                    controller.configure(command.config);
                    controllerConfig = command.config;
                    reportResult(queues, command, VibrationResultType::Applied, nullptr, controllerConfig);
                }
            } else if (command.type == VibrationCommandType::TestPulse) {
                if (!controller.testPulse(command.durationMs, now))
                    reportResult(queues, command, VibrationResultType::Rejected, "MOTOR_BUSY", controllerConfig);
                else {
                    if (!motorState) setMotor(true);
                    motorState = true;
                    reportResult(queues, command, VibrationResultType::Applied, nullptr, controllerConfig);
                }
            } else {
                ReminderMetric stale = {};
                while (xQueueReceive(queues.metrics, &stale, 0) == pdTRUE) {}
                controller.stop();
                if (*command.commandId) {
                    pendingStopResult = command;
                    stopResultPending = true;
                }
            }
        }

        ReminderMetric metric = {};
        while (xQueueReceive(queues.metrics, &metric, 0) == pdTRUE)
            if (!forcedStop.load()) controller.observe(metric, esp_timer_get_time());
        if (metricQueueOverflow.exchange(false)) controller.stop();

        const uint64_t now = esp_timer_get_time();
        controller.expire(now);
        const bool automaticReminderActive = controller.automaticReminderActive(now);
        if (automaticReminderActive) {
            if (!automaticReminderStartUs) {
                automaticReminderStartUs = controller.automaticReminderStartedUs();
                automaticReminderThresholdDeg = controllerConfig.triggerDeg;
            }
            automaticReminderPeakDeg = controller.automaticPeakDeg();
        }
        const bool nextMotorState = controller.motorOn(now);
        if (nextMotorState != motorState) {
            setMotor(nextMotorState);
            motorState = nextMotorState;
        }
        if (automaticReminderStartUs && !automaticReminderActive) {
            const uint64_t duration = (now - automaticReminderStartUs) / 1000;
            reportReminderEnded(queues, automaticReminderStartUs, now, static_cast<uint32_t>(duration),
                automaticReminderPeakDeg, automaticReminderThresholdDeg);
            automaticReminderStartUs = 0;
        }
        if (stopResultPending) {
            reportResult(queues, pendingStopResult, VibrationResultType::Stopped, nullptr, controllerConfig);
            stopResultPending = false;
        }

        const uint64_t deadline = controller.nextDeadlineUs(now);
        TickType_t wait = MaxCommandWait;
        if (deadline > now) {
            const uint64_t remainingMs = (deadline - now + 999) / 1000;
            const TickType_t untilDeadline = pdMS_TO_TICKS(remainingMs);
            if (untilDeadline < wait) wait = untilDeadline;
        } else if (deadline) wait = 0;
        commandReady = xQueueReceive(queues.commands, &command, wait) == pdTRUE;
    }
}
