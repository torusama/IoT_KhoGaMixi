#include "reference_capture.h"
#include "measurement.h"

#include <math.h>

namespace {
constexpr double DegreesToRadians = 0.017453292519943295;
constexpr double RadiansToDegrees = 57.29577951308232;

float wrap(float value) {
    while (value >= 180) value -= 360;
    while (value < -180) value += 360;
    return value;
}
}

void ReferenceCapture::reset() {
    active_ = false;
    startUs_ = previousUs_ = previousSeq_ = 0;
}

void ReferenceCapture::begin(const SensorFrame &frame) {
    active_ = true;
    startUs_ = previousUs_ = frame.timeUs;
    previousSeq_ = frame.sampleSeq;
    generation_ = frame.sessionGeneration;
    for (uint8_t i = 0; i < 4; ++i) {
        previous_[i] = unwrapped_[i] = minimum_[i] = maximum_[i] = frame.pitch[i];
        const double radians = frame.pitch[i] * DegreesToRadians;
        sinSum_[i] = sin(radians);
        cosSum_[i] = cos(radians);
    }
}

ReferenceCaptureProgress ReferenceCapture::add(const SensorFrame &frame, uint64_t startedAtUs, float result[4]) {
    if (frame.timeUs < startedAtUs) return {};
    bool complete = true;
    for (uint8_t i = 0; i < 4; ++i)
        complete = complete && frame.quality[i] == SensorQuality::Ok && isfinite(frame.pitch[i]);
    if (!complete) {
        reset();
        return {ReferenceCaptureStatus::Invalid, 0};
    }

    const bool gap = active_ && (frame.sampleSeq != previousSeq_ + 1 || frame.timeUs <= previousUs_ ||
        frame.timeUs - previousUs_ > MaxSampleGapUs || frame.sessionGeneration != generation_);
    if (!active_ || gap) {
        reset();
        begin(frame);
        return {gap ? ReferenceCaptureStatus::Unstable : ReferenceCaptureStatus::Stabilizing, 0};
    }

    bool unstable = false;
    for (uint8_t i = 0; i < 4; ++i) {
        const float delta = wrap(frame.pitch[i] - previous_[i]);
        unwrapped_[i] += delta;
        previous_[i] = frame.pitch[i];
        if (unwrapped_[i] < minimum_[i]) minimum_[i] = unwrapped_[i];
        if (unwrapped_[i] > maximum_[i]) maximum_[i] = unwrapped_[i];
        unstable = unstable || maximum_[i] - minimum_[i] > ReferenceMaxSpreadDegrees;
    }
    if (unstable) {
        reset();
        begin(frame);
        return {ReferenceCaptureStatus::Unstable, 0};
    }
    for (uint8_t i = 0; i < 4; ++i) {
        const double radians = frame.pitch[i] * DegreesToRadians;
        sinSum_[i] += sin(radians);
        cosSum_[i] += cos(radians);
    }
    previousUs_ = frame.timeUs;
    previousSeq_ = frame.sampleSeq;
    const uint32_t stableMs = static_cast<uint32_t>((frame.timeUs - startUs_) / 1000);
    if (frame.timeUs - startUs_ < ReferenceStableWindowUs)
        return {ReferenceCaptureStatus::Stabilizing, stableMs};

    for (uint8_t i = 0; i < 4; ++i) {
        result[i] = wrap(static_cast<float>(atan2(sinSum_[i], cosSum_[i]) * RadiansToDegrees));
    }
    return {ReferenceCaptureStatus::Ready, stableMs};
}
