#pragma once

#include <stdint.h>

constexpr uint64_t ClusterReceiptRetryUs = 2000000;

inline bool clusterRetryDue(uint64_t nowUs, uint64_t pendingAttemptUs) {
    return pendingAttemptUs && nowUs >= pendingAttemptUs &&
        nowUs - pendingAttemptUs >= ClusterReceiptRetryUs;
}

inline bool firstClusterPublishDue(uint64_t nowUs, uint64_t lastPublishUs, uint32_t intervalMs) {
    return nowUs >= lastPublishUs && nowUs - lastPublishUs >= uint64_t(intervalMs) * 1000;
}

// A connected socket alone does not prove the backend is receiving data.
inline bool captureBuffered(bool transportOnline, uint64_t pendingSinceUs, uint64_t nowUs) {
    return !transportOnline || (pendingSinceUs && nowUs >= pendingSinceUs &&
        nowUs - pendingSinceUs >= ClusterReceiptRetryUs);
}