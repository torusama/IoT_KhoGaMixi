#pragma once

#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>

#include "data_types.h"
#include "email_alert.h"
#include "reference_capture.h"
#include "vibration_actuator.h"

enum class ProcessingControlType : uint8_t {
    StartReferenceCapture,
    CancelReferenceCapture,
    FlushSession,
    SetSessionMetric,
    StopSessionMetric
};
enum class ProcessingResultType : uint8_t { ReferenceCapture, SessionFlushed };

struct ProcessingControl {
    ProcessingControlType type;
    uint64_t barrierSequence;
    char commandId[65];
    char referenceRev[65];
    char posture[16];
    uint64_t startedAtUs;
    uint32_t sessionGeneration;
    bool metricEnabled;
    float referencePitch[4];
    uint16_t emailThresholdDeg;
    uint32_t emailHoldSeconds;
};

struct ProcessingResult {
    ProcessingResultType type;
    uint64_t barrierSequence;
    char commandId[65];
    char referenceRev[65];
    char posture[16];
    ReferenceCaptureStatus status;
    uint32_t stableMs;
    uint64_t startUs;
    uint64_t endUs;
    float pitch[4];
};

struct ProcessingQueues {
    QueueHandle_t samples;
    QueueHandle_t controls;
    QueueHandle_t results;
    QueueHandle_t emailAlerts;
    VibrationQueues vibration;
};

void processingTask(void *argument);
void setPreflightClusterCollection(bool enabled);
bool peekProcessedCluster(SensorCluster &cluster, uint32_t offset = 0);
void acknowledgeProcessedClusters(uint32_t count = 1);
bool processedClustersEmpty();
void noteSensorQueueDrop();
void noteSensorFrameProduced(uint64_t sampleSeq);
uint32_t sensorQueueDropCount();
uint64_t latestSensorSequence();
uint64_t processedSensorSequence();
uint32_t clusterOverflowCount();
uint32_t clusterGapCount();
uint32_t partialClusterDropCount();
