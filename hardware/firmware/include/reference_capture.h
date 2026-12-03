#pragma once

#include "data_types.h"

constexpr uint64_t ReferenceStableWindowUs = 5000000;
constexpr float ReferenceMaxSpreadDegrees = 2.0f;

enum class ReferenceCaptureStatus : uint8_t { Waiting, Stabilizing, Unstable, Invalid, Ready };

struct ReferenceCaptureProgress {
    ReferenceCaptureProgress() : status(ReferenceCaptureStatus::Waiting), stableMs(0) {}
    ReferenceCaptureProgress(ReferenceCaptureStatus value, uint32_t elapsedMs) : status(value), stableMs(elapsedMs) {}
    ReferenceCaptureStatus status;
    uint32_t stableMs;
};

class ReferenceCapture {
public:
    ReferenceCaptureProgress add(const SensorFrame &frame, uint64_t startedAtUs, float result[4]);
    void reset();

private:
    void begin(const SensorFrame &frame);
    bool active_ = false;
    uint64_t startUs_ = 0;
    uint64_t previousUs_ = 0;
    uint64_t previousSeq_ = 0;
    uint32_t generation_ = 0;
    float previous_[4] = {};
    float unwrapped_[4] = {};
    float minimum_[4] = {};
    float maximum_[4] = {};
    double sinSum_[4] = {};
    double cosSum_[4] = {};
};
