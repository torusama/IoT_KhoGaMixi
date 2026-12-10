#pragma once

#include "data_types.h"

constexpr uint64_t MaxSampleGapUs = 250000;

bool hasValidSensor(const SensorFrame &frame);
bool hasCompleteMeasurement(const SensorFrame &frame);
double relativeDegrees(const SensorFrame &frame, uint8_t index);

struct SpineCurve {
    double nodesMm[4][2];
    double kappaPerMm[3];
};

bool buildSpineCurve(const SensorFrame &frame, const float distancesMm[3], SpineCurve &curve);

struct MeasurementTime {
    uint64_t startedUs = 0;
    uint64_t previousUs = 0;
    uint64_t previousSeq = 0;
    uint64_t validMs = 0;
    uint64_t validMetricMs = 0;
    uint64_t histogramMs[6] = {};
    uint64_t aboveThresholdMs = 0;
    uint64_t postureEventCount = 0;
    float thresholdDeg = 15;
    double previousDeviation = 0;
    bool previousMetricValid = false;
    bool previousComplete = false;
    bool previousIntervalAboveThreshold = false;

    uint64_t elapsedMs(uint64_t atUs) const;
    bool record(const SensorFrame &frame, bool &gapBefore);
    bool record(const SensorCluster &cluster, bool &gapBefore);
};
