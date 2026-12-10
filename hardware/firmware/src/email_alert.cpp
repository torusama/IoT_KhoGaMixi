#include "email_alert.h"
#include "measurement.h"

void EmailAlertEpisode::startSession(uint16_t thresholdDeg, uint32_t holdSeconds) {
    thresholdDeg_ = thresholdDeg;
    holdUs_ = uint64_t(holdSeconds) * 1000000;
    tracking_ = false;
}

bool EmailAlertEpisode::update(const SensorCluster &cluster, ProlongedDeviationEvent &event) {
    if (!holdUs_ || !cluster.metricValid || !(cluster.deviation >= thresholdDeg_)) {
        tracking_ = false;
        return false;
    }
    const bool continuous = tracking_ && !cluster.gapBefore && cluster.firstSampleSeq == previousSample_ + 1 &&
        cluster.startUs > previousEndUs_ && cluster.startUs - previousEndUs_ <= MaxSampleGapUs;
    if (!continuous) {
        tracking_ = true;
        notified_ = false;
        startedUs_ = cluster.startUs;
        peakDeg_ = cluster.deviation;
    }
    previousEndUs_ = cluster.timeUs;
    previousSample_ = cluster.sampleSeq;
    if (cluster.deviation > peakDeg_) peakDeg_ = cluster.deviation;
    if (notified_ || cluster.timeUs < startedUs_ || cluster.timeUs - startedUs_ < holdUs_) return false;
    event.startedUs = startedUs_;
    event.qualifiedUs = cluster.timeUs;
    event.peakDeg = peakDeg_;
    notified_ = true;
    return true;
}
