#include "measurement.h"

#include <math.h>

constexpr double DegreesToRadians = 0.017453292519943295;

static bool valid(const SensorFrame &frame, uint8_t index) {
    return frame.quality[index] == SensorQuality::Ok && isfinite(frame.pitch[index]);
}

bool hasValidSensor(const SensorFrame &frame) {
    for (uint8_t i = 0; i < 4; ++i) if (valid(frame, i)) return true;
    return false;
}

bool hasCompleteMeasurement(const SensorFrame &frame) {
    for (uint8_t i = 0; i < 4; ++i) if (!valid(frame, i)) return false;
    return true;
}

double relativeDegrees(const SensorFrame &frame, uint8_t index) {
    if (!valid(frame, index) || !valid(frame, index + 1)) return NAN;
    double angle = static_cast<double>(frame.pitch[index]) - frame.pitch[index + 1];
    if (angle >= 180) angle -= 360;
    if (angle < -180) angle += 360;
    return angle;
}

bool buildSpineCurve(const SensorFrame &frame, const float distancesMm[3], SpineCurve &curve) {
    if (!hasCompleteMeasurement(frame)) return false;
    curve = {};
    for (uint8_t segment = 0; segment < 3; ++segment) {
        const uint8_t index = 2 - segment;
        const double distance = distancesMm[index];
        const double delta = relativeDegrees(frame, index);
        if (!(distance > 0 && distance <= 1000) || fabs(delta) > 90) return false;

        const bool straight = fabs(delta) <= 0.3;
        const double turn = delta * DegreesToRadians;
        const double heading = frame.pitch[index + 1] * DegreesToRadians;
        const double middle = heading + (straight ? 0 : turn / 2);
        const double chord = straight ? distance : distance * sin(turn / 2) / (turn / 2);
        curve.nodesMm[segment + 1][0] = curve.nodesMm[segment][0] + chord * sin(middle);
        curve.nodesMm[segment + 1][1] = curve.nodesMm[segment][1] + chord * cos(middle);
        curve.kappaPerMm[segment] = straight ? 0 : turn / distance;
    }
    return true;
}

uint64_t MeasurementTime::elapsedMs(uint64_t atUs) const {
    return atUs >= startedUs ? (atUs - startedUs) / 1000 : 0;
}

bool MeasurementTime::record(const SensorFrame &frame, bool &gapBefore) {
    if (frame.timeUs < startedUs || (previousSeq && (frame.sampleSeq <= previousSeq || frame.timeUs <= previousUs))) return false;
    const bool complete = hasCompleteMeasurement(frame);
    gapBefore = previousSeq && (frame.sampleSeq != previousSeq + 1 || frame.timeUs - previousUs > MaxSampleGapUs);
    if (previousSeq && previousComplete && complete && !gapBefore) validMs += elapsedMs(frame.timeUs) - elapsedMs(previousUs);
    previousUs = frame.timeUs;
    previousSeq = frame.sampleSeq;
    previousComplete = complete;
    return true;
}
