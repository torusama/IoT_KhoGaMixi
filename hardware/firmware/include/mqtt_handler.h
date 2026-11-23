
#pragma once

#include "data_types.h"
void setupMQTT();
void loopMQTT();
void handleSensorFrame(const SensorFrame &frame);
uint32_t currentSessionGeneration();
