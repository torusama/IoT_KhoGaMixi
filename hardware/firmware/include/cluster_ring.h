#pragma once

#include <atomic>
#include <stdint.h>

#include "data_types.h"

constexpr uint32_t ClusterRingCapacity = 256;

// Single producer and consumer; the head stays queued until the MQTT receipt advances the tail.
class ClusterRing {
public:
    bool push(const SensorCluster &cluster) {
        const uint32_t head = head_.load(std::memory_order_relaxed);
        const uint32_t tail = tail_.load(std::memory_order_acquire);
        if (head - tail >= ClusterRingCapacity) return false;
        entries_[head % ClusterRingCapacity] = cluster;
        head_.store(head + 1, std::memory_order_release);
        return true;
    }

    bool peek(SensorCluster &cluster, uint32_t offset = 0) const {
        const uint32_t tail = tail_.load(std::memory_order_relaxed);
        if (offset >= head_.load(std::memory_order_acquire) - tail) return false;
        cluster = entries_[(tail + offset) % ClusterRingCapacity];
        return true;
    }

    bool acknowledge(uint32_t count = 1) {
        const uint32_t tail = tail_.load(std::memory_order_relaxed);
        if (!count || count > head_.load(std::memory_order_acquire) - tail) return false;
        tail_.store(tail + count, std::memory_order_release);
        return true;
    }

    bool empty() const {
        return tail_.load(std::memory_order_acquire) == head_.load(std::memory_order_acquire);
    }

private:
    SensorCluster entries_[ClusterRingCapacity] = {};
    std::atomic<uint32_t> head_{0};
    std::atomic<uint32_t> tail_{0};
};
