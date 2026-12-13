
#pragma once

#include "data_types.h"
#include "processing_task.h"

void setupMQTT(const ProcessingQueues &queues);
void loopMQTT();
uint32_t currentSessionGeneration();
bool telemetryTransportOnline();
void noteLiveSensorFrame(const SensorFrame &frame);
