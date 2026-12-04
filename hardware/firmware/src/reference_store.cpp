#include "reference_store.h"

#include <Arduino.h>
#include <Preferences.h>
#include <math.h>
#include <string.h>

bool loadReference(StoredReference &reference) {
    Preferences preferences;
    if (!preferences.begin("spt", true)) return false;
    const size_t size = preferences.getBytesLength("reference");
    const bool loaded = size == sizeof(reference) && preferences.getBytes("reference", &reference, sizeof(reference)) == sizeof(reference);
    preferences.end();
    if (!loaded || reference.magic != StoredReferenceMagic || reference.version != StoredReferenceVersion ||
        !memchr(reference.referenceRev, '\0', sizeof(reference.referenceRev)) ||
        !memchr(reference.configRev, '\0', sizeof(reference.configRev)) ||
        !memchr(reference.posture, '\0', sizeof(reference.posture)) ||
        !memchr(reference.calibrationRev, '\0', sizeof(reference.calibrationRev)) ||
        !memchr(reference.geometryRev, '\0', sizeof(reference.geometryRev))) return false;
    for (float pitch : reference.pitch) if (!isfinite(pitch) || pitch < -180 || pitch >= 180) return false;
    return true;
}

bool saveReference(const StoredReference &reference) {
    if (reference.magic != StoredReferenceMagic || reference.version != StoredReferenceVersion) return false;
    Preferences preferences;
    if (!preferences.begin("spt", false)) return false;
    const size_t written = preferences.putBytes("reference", &reference, sizeof(reference));
    StoredReference check = {};
    const size_t read = preferences.getBytes("reference", &check, sizeof(check));
    preferences.end();
    return written == sizeof(reference) && read == sizeof(check) && memcmp(&reference, &check, sizeof(check)) == 0;
}
