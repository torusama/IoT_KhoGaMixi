
#pragma once

#include "data_types.h"
#include "processing_task.h"

void setupMQTT(const ProcessingQueues &queues);
void loopMQTT();
void handleSensorCluster(const SensorCluster &cluster);
uint32_t currentSessionGeneration();
void noteLiveSensorFrame(const SensorFrame &frame);
