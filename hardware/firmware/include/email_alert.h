#pragma once

#include "data_types.h"

struct ProlongedDeviationEvent {
    uint64_t startedUs = 0;
    uint64_t qualifiedUs = 0;
    float peakDeg = 0;
};

class EmailAlertEpisode {
public:
    void startSession(uint16_t thresholdDeg, uint32_t holdSeconds);
    bool update(const SensorCluster &cluster, ProlongedDeviationEvent &event);

private:
    uint16_t thresholdDeg_ = 0;
    uint64_t holdUs_ = 0;
    uint64_t startedUs_ = 0;
    uint64_t previousEndUs_ = 0;
    uint64_t previousSample_ = 0;
    float peakDeg_ = 0;
    bool tracking_ = false;
    bool notified_ = false;
};
