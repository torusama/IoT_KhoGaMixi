#include "cluster_processor.h"
#include "measurement.h"

#include <math.h>

namespace {
constexpr double DegreesToRadians = 0.017453292519943295;
constexpr double RadiansToDegrees = 57.29577951308232;

SensorQuality worse(SensorQuality left, SensorQuality right) {
    const uint8_t order[] = {0, 3, 4, 2, 1};
    return order[static_cast<uint8_t>(left)] >= order[static_cast<uint8_t>(right)] ? left : right;
}
}

void ClusterProcessor::reset() {
    active_ = false;
    count_ = 0;
    capturedOffline_ = false;
    for (uint8_t i = 0; i < 4; ++i) {
        sinSum_[i] = 0;
        cosSum_[i] = 0;
        validCount_[i] = 0;
        worstQuality_[i] = SensorQuality::Missing;
    }
}

void ClusterProcessor::discardPartial() {
    if (count_) ++partialDrops_;
    reset();
    gapBefore_ = true;
}

bool ClusterProcessor::add(const SensorFrame &frame, SensorCluster &cluster) {
    const bool sequenceGap = active_ && frame.sampleSeq != previousSeq_ + 1;
    const bool timeGap = active_ && (frame.timeUs <= previousUs_ || frame.timeUs - previousUs_ > MaxSampleGapUs);
    const bool generationChange = active_ && frame.sessionGeneration != generation_;
    const bool broken = sequenceGap || timeGap || generationChange;
    if (broken) {
        ++gaps_;
        if (count_) ++partialDrops_;
        reset();
        gapBefore_ = true;
    }
    if (!active_) {
        active_ = true;
        startUs_ = frame.timeUs;
        firstSeq_ = frame.sampleSeq;
        generation_ = frame.sessionGeneration;
    }
    if (!count_) startUs_ = frame.timeUs;

    for (uint8_t i = 0; i < 4; ++i) {
        if (frame.quality[i] == SensorQuality::Ok && isfinite(frame.pitch[i])) {
            const double radians = frame.pitch[i] * DegreesToRadians;
            sinSum_[i] += sin(radians);
            cosSum_[i] += cos(radians);
            ++validCount_[i];
        } else {
            worstQuality_[i] = worse(worstQuality_[i], frame.quality[i]);
        }
    }
    capturedOffline_ = capturedOffline_ || frame.capturedOffline;
    ++count_;
    previousUs_ = frame.timeUs;
    previousSeq_ = frame.sampleSeq;
    if (count_ < ClusterSampleCount) return false;

    cluster = {};
    cluster.startUs = startUs_;
    cluster.timeUs = frame.timeUs;
    cluster.firstSampleSeq = firstSeq_;
    cluster.sampleSeq = frame.sampleSeq;
    cluster.sampleCount = count_;
    cluster.sessionGeneration = generation_;
    cluster.gapBefore = gapBefore_;
    cluster.capturedOffline = capturedOffline_;
    for (uint8_t i = 0; i < 4; ++i) {
        cluster.validCount[i] = validCount_[i];
        if (validCount_[i] == ClusterSampleCount) {
            double degrees = atan2(sinSum_[i], cosSum_[i]) * RadiansToDegrees;
            if (degrees >= 180) degrees -= 360;
            cluster.pitch[i] = static_cast<float>(degrees);
            cluster.quality[i] = SensorQuality::Ok;
        } else {
            cluster.pitch[i] = NAN;
            cluster.quality[i] = worstQuality_[i];
        }
    }
    gapBefore_ = false;
    reset();
    return true;
}
