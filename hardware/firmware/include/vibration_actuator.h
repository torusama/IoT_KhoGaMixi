#pragma once

#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <stdint.h>

#include "vibration_controller.h"

enum class VibrationCommandType : uint8_t { Configure, TestPulse, Stop };
enum class VibrationResultType : uint8_t { Applied, Rejected, AutomaticReminderEnded, Stopped };

struct VibrationCommand {
    VibrationCommandType type;
    char commandId[65];
    ReminderConfig config;
    uint32_t durationMs;
};

struct VibrationResult {
    VibrationResultType type;
    char commandId[65];
    char reason[32];
    ReminderConfig config;
    uint64_t startedAtUs;
    uint64_t endedAtUs;
    uint32_t durationMs;
    float peakDeg;
    float thresholdDeg;
};

struct VibrationQueues {
    QueueHandle_t metrics;
    QueueHandle_t commands;
    QueueHandle_t results;
    ReminderConfig initialConfig;
};

bool loadReminderConfig(ReminderConfig &config);
void setupVibrationOutput();
void beginVibrationSession();
bool submitReminderMetric(const VibrationQueues &queues, const ReminderMetric &metric);
void requestVibrationStop(const VibrationQueues &queues);
void vibrationTask(void *argument);
