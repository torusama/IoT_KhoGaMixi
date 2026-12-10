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
    if (previousSeq && previousMetricValid && complete && !gapBefore) {
        const uint64_t interval = elapsedMs(frame.timeUs) - elapsedMs(previousUs);
        validMetricMs += interval;
        const uint8_t bin = previousDeviation < 5 ? 0 : previousDeviation < 10 ? 1 :
            previousDeviation < 15 ? 2 : previousDeviation < 20 ? 3 : previousDeviation < 25 ? 4 : 5;
        histogramMs[bin] += interval;
    }
    previousUs = frame.timeUs;
    previousSeq = frame.sampleSeq;
    previousComplete = complete;
    previousMetricValid = false;
    previousIntervalAboveThreshold = false;
    return true;
}

bool MeasurementTime::record(const SensorCluster &cluster, bool &gapBefore) {
    if (cluster.timeUs < startedUs || (previousSeq && (cluster.sampleSeq <= previousSeq || cluster.timeUs <= previousUs))) return false;
    const bool complete = hasCompleteMeasurement(cluster);
    gapBefore = cluster.gapBefore || (previousSeq &&
        (cluster.firstSampleSeq != previousSeq + 1 || cluster.timeUs - previousUs > MaxSampleGapUs));
    if (previousSeq && previousComplete && complete && !gapBefore)
        validMs += elapsedMs(cluster.timeUs) - elapsedMs(previousUs);
    bool intervalAboveThreshold = false;
    if (previousSeq && previousMetricValid && complete && cluster.metricValid && !gapBefore) {
        const uint64_t interval = elapsedMs(cluster.timeUs) - elapsedMs(previousUs);
        validMetricMs += interval;
        const uint8_t bin = previousDeviation < 5 ? 0 : previousDeviation < 10 ? 1 :
            previousDeviation < 15 ? 2 : previousDeviation < 20 ? 3 : previousDeviation < 25 ? 4 : 5;
        histogramMs[bin] += interval;
        intervalAboveThreshold = interval > 0 && previousDeviation >= thresholdDeg;
        if (intervalAboveThreshold) {
            aboveThresholdMs += interval;
            if (!previousIntervalAboveThreshold) ++postureEventCount;
        }
    }
    previousIntervalAboveThreshold = intervalAboveThreshold;
    previousUs = cluster.timeUs;
    previousSeq = cluster.sampleSeq;
    previousComplete = complete;
    previousMetricValid = cluster.metricValid && complete;
    previousDeviation = cluster.deviation;
    return true;
}
