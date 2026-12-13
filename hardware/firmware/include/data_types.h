#pragma once
#include <stdint.h>

enum class SensorQuality : uint8_t { Missing, ReadError, Motion, Stale, Ok };

// Raw data from one MPU6050
struct MPUData {
    float accelX, accelY, accelZ;
    float gyroX, gyroY, gyroZ;
    uint32_t timestamp;
    bool valid;
    SensorQuality quality;
};

// Processed data from four MPU6050
struct ProcessedMPUData {
    uint32_t timestamp;
    float pitch[4];
    float relative[3];
    uint8_t status[4];
};

struct SensorFrame {
    uint64_t timeUs;
    uint64_t sampleSeq;
    float pitch[4];
    SensorQuality quality[4];
    uint32_t sessionGeneration = 0;
    bool capturedOffline = false;
};

struct SensorCluster : SensorFrame {
    uint64_t startUs = 0;
    uint64_t firstSampleSeq = 0;
    uint8_t sampleCount = 0;
    uint8_t validCount[4] = {};
    bool gapBefore = false;
    bool metricValid = false;
    float deviation = 0;
};
