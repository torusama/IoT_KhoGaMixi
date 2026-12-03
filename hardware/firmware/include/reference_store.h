#pragma once

#include <stdint.h>

struct StoredReference {
    uint32_t magic;
    uint16_t version;
    char referenceRev[65];
    char configRev[32];
    char posture[16];
    char calibrationRev[32];
    char geometryRev[32];
    float pitch[4];
    uint64_t capturedAtUs;
};

constexpr uint32_t StoredReferenceMagic = 0x53505452;
constexpr uint16_t StoredReferenceVersion = 1;

bool loadReference(StoredReference &reference);
bool saveReference(const StoredReference &reference);
