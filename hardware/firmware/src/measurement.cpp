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

double wrapDegrees(double angle) {
    if (angle >= 180) angle -= 360;
    if (angle < -180) angle += 360;
    return angle;
}

double relativeDegrees(const SensorFrame &frame, uint8_t index) {
    if (!valid(frame, index) || !valid(frame, index + 1)) return NAN;
    return wrapDegrees(static_cast<double>(frame.pitch[index]) - frame.pitch[index + 1]);
}

void ReferenceCapture::beginWindow(const SensorFrame &frame) {
    tracking = true;
    firstUs = frame.timeUs;
    stableUs = 0;
    for (uint8_t i = 0; i < 4; ++i) {
        anchor[i] = frame.pitch[i];
        minOffset[i] = maxOffset[i] = sumSin[i] = sumCos[i] = 0;
    }
}

bool ReferenceCapture::add(const SensorFrame &frame, float (&result)[4]) {
    if (!frame.sampleSeq || (lastSeq && (frame.sampleSeq <= lastSeq || frame.timeUs <= lastUs))) return false;
    const bool gap = lastSeq && (frame.sampleSeq != lastSeq + 1 || frame.timeUs - lastUs > MaxSampleGapUs);
    lastUs = frame.timeUs;
    lastSeq = frame.sampleSeq;
    if (!hasCompleteMeasurement(frame)) {
        tracking = false;
        stableUs = 0;
        status = "invalid";
        return false;
    }
    if (!tracking || gap) beginWindow(frame);
    status = "stabilizing";
    for (uint8_t i = 0; i < 4; ++i) {
        const double offset = wrapDegrees(static_cast<double>(frame.pitch[i]) - anchor[i]);
        minOffset[i] = fmin(minOffset[i], offset);
        maxOffset[i] = fmax(maxOffset[i], offset);
        if (maxOffset[i] - minOffset[i] > MaxSpreadDeg) {
            beginWindow(frame);
            status = "unstable";
            break;
        }
    }
    for (uint8_t i = 0; i < 4; ++i) {
        const double radians = frame.pitch[i] * DegreesToRadians;
        sumSin[i] += sin(radians);
        sumCos[i] += cos(radians);
    }
    stableUs = frame.timeUs - firstUs;
    if (stableUs < WindowUs) return false;
    stableUs = WindowUs;
    status = "ready";
    for (uint8_t i = 0; i < 4; ++i) {
        result[i] = wrapDegrees(static_cast<float>(atan2(sumSin[i], sumCos[i]) / DegreesToRadians));
    }
    return true;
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
