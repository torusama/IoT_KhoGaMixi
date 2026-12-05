#pragma once

#include <stdint.h>

#include "data_types.h"

constexpr char RmsReferenceDeviationMetric[] = "rms_reference_deviation";
constexpr uint8_t RmsReferenceDeviationVersion = 1;

bool calculateRmsReferenceDeviation(const SensorFrame &frame, const float referencePitch[4], float &deviationDeg);
