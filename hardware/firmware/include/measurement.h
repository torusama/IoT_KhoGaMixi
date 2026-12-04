#pragma once

#include "data_types.h"

constexpr uint64_t MaxSampleGapUs = 250000;

bool hasValidSensor(const SensorFrame &frame);
bool hasCompleteMeasurement(const SensorFrame &frame);
double wrapDegrees(double angle);
double relativeDegrees(const SensorFrame &frame, uint8_t index);

struct ReferenceCapture {
    static constexpr uint64_t WindowUs = 5000000;
    static constexpr double MaxSpreadDeg = 2.0;

    const char *status = "waiting";
    uint64_t stableUs = 0;
    bool add(const SensorFrame &frame, float (&result)[4]);

private:
    void beginWindow(const SensorFrame &frame);

    uint64_t firstUs = 0;
    uint64_t lastUs = 0;
    uint64_t lastSeq = 0;
    bool tracking = false;
    float anchor[4] = {};
    double minOffset[4] = {};
    double maxOffset[4] = {};
    double sumSin[4] = {};
    double sumCos[4] = {};
};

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
    bool previousComplete = false;

    uint64_t elapsedMs(uint64_t atUs) const;
    bool record(const SensorFrame &frame, bool &gapBefore);
};
