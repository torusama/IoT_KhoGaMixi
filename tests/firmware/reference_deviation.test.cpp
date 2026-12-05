#include <cassert>
#include <cmath>
#include <cstdio>
#include <limits>

#include "reference_deviation.h"

static float deviationFor(const float pitch[4], const float reference[4]) {
    SensorFrame frame = {};
    for (uint8_t index = 0; index < 4; ++index) {
        frame.pitch[index] = pitch[index];
        frame.quality[index] = SensorQuality::Ok;
    }
    float deviation = -1;
    assert(calculateRmsReferenceDeviation(frame, reference, deviation));
    return deviation;
}

void runReferenceDeviationTests() {
    const float zero[4] = {0, 0, 0, 0};
    const float cases[][4] = {
        {0, 0, 0, 0}, {5, 0, 0, 0}, {0, 5, 0, 0},
        {5, 5, 0, 0}, {5, 5, 5, 5}, {5, -5, 5, -5}
    };
    const float expected[] = {0, 2.5f, 2.5f, 3.5355339f, 5, 5};
    for (uint8_t index = 0; index < 6; ++index)
        assert(std::fabs(deviationFor(cases[index], zero) - expected[index]) < 0.001f);
    std::puts("PASS: four-sensor RMS vector cases");

    const float wrapPositive[4] = {179, 0, 0, 0};
    const float wrapNegativeReference[4] = {-179, 0, 0, 0};
    const float wrapNegative[4] = {-179, 0, 0, 0};
    const float wrapPositiveReference[4] = {179, 0, 0, 0};
    assert(std::fabs(deviationFor(wrapPositive, wrapNegativeReference) - 1) < 0.001f);
    assert(std::fabs(deviationFor(wrapNegative, wrapPositiveReference) - 1) < 0.001f);
    std::puts("PASS: RMS angular wrapping across both 180-degree boundaries");

    const float reference[4] = {0, 0, 0, 0};
    for (uint8_t invalid = 0; invalid < 4; ++invalid) {
        SensorFrame frame = {};
        for (uint8_t index = 0; index < 4; ++index) frame.quality[index] = SensorQuality::Ok;
        frame.quality[invalid] = SensorQuality::Missing;
        float deviation = 123;
        assert(!calculateRmsReferenceDeviation(frame, reference, deviation));
    }
    SensorFrame missingCurrent = {};
    for (uint8_t index = 0; index < 4; ++index) missingCurrent.quality[index] = SensorQuality::Ok;
    missingCurrent.pitch[2] = std::numeric_limits<float>::quiet_NaN();
    float deviation = 123;
    assert(!calculateRmsReferenceDeviation(missingCurrent, reference, deviation));
    for (uint8_t index = 0; index < 4; ++index) missingCurrent.pitch[index] = 0;
    const float missingReference[4] = {0, 0, std::numeric_limits<float>::quiet_NaN(), 0};
    assert(!calculateRmsReferenceDeviation(missingCurrent, missingReference, deviation));
    std::puts("PASS: any invalid sensor, missing current value, or missing reference invalidates RMS");
}
