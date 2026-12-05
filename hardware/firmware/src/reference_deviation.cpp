#include "reference_deviation.h"

#include <math.h>

bool calculateRmsReferenceDeviation(const SensorFrame &frame, const float referencePitch[4], float &deviationDeg) {
    double squaredErrorSum = 0;
    for (uint8_t index = 0; index < 4; ++index) {
        if (frame.quality[index] != SensorQuality::Ok ||
            !isfinite(frame.pitch[index]) || frame.pitch[index] < -180 || frame.pitch[index] >= 180 ||
            !isfinite(referencePitch[index]) || referencePitch[index] < -180 || referencePitch[index] >= 180) return false;
        double error = static_cast<double>(frame.pitch[index]) - referencePitch[index];
        while (error >= 180) error -= 360;
        while (error < -180) error += 360;
        squaredErrorSum += error * error;
    }
    deviationDeg = static_cast<float>(sqrt(squaredErrorSum / 4));
    return isfinite(deviationDeg);
}
