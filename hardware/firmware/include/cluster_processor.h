#pragma once

#include "data_types.h"

constexpr uint8_t ClusterSampleCount = 5;

inline bool shouldQueueCluster(uint32_t generation, bool preflight) {
    return generation != 0 || preflight;
}

class ClusterProcessor {
public:
    bool add(const SensorFrame &frame, SensorCluster &cluster);
    void discardPartial();
    uint32_t partialDrops() const { return partialDrops_; }
    uint32_t gaps() const { return gaps_; }

private:
    void reset();
    bool active_ = false;
    bool gapBefore_ = false;
    bool capturedOffline_ = false;
    uint8_t count_ = 0;
    uint32_t generation_ = 0;
    uint64_t startUs_ = 0;
    uint64_t previousUs_ = 0;
    uint64_t firstSeq_ = 0;
    uint64_t previousSeq_ = 0;
    double sinSum_[4] = {};
    double cosSum_[4] = {};
    uint8_t validCount_[4] = {};
    SensorQuality worstQuality_[4] = {};
    uint32_t partialDrops_ = 0;
    uint32_t gaps_ = 0;
};
