#pragma once

#include <stdint.h>

#if defined(SPT_WOKWI_BUILD)
#include "device_config.wokwi.h"
#elif __has_include("device_config.local.h")
#include "device_config.local.h"
#else
#include "device_config.example.h"
#endif

#ifndef SPT_MQTT_PORT
#define SPT_MQTT_PORT 1883
#endif
#ifndef SPT_MOUNTING_CONFIRMED
#define SPT_MOUNTING_CONFIRMED true
#endif
#ifndef SPT_REFERENCE_SUPPORTED
#define SPT_REFERENCE_SUPPORTED true
#endif
#ifndef SPT_DISTANCES_MM
#define SPT_DISTANCES_MM {0, 0, 0}
#endif
#ifndef SPT_TCA_CHANNELS
#define SPT_TCA_CHANNELS {0, 1, 2, 3}
#endif
#ifndef SPT_DIRECT_SENSOR_INDEX
#define SPT_DIRECT_SENSOR_INDEX 3
#endif
#ifndef SPT_VIBRATION_ENABLED
#define SPT_VIBRATION_ENABLED 1
#endif
#ifndef SPT_VIBRATION_PIN
#define SPT_VIBRATION_PIN 25
#endif
#ifndef SPT_VIBRATION_ACTIVE_HIGH
#define SPT_VIBRATION_ACTIVE_HIGH 1
#endif

constexpr uint8_t SensorChannels[4] = SPT_TCA_CHANNELS;
constexpr float DistancesMm[3] = SPT_DISTANCES_MM;
constexpr bool HasMeasuredDistances = DistancesMm[0] > 0 && DistancesMm[0] <= 1000 &&
    DistancesMm[1] > 0 && DistancesMm[1] <= 1000 && DistancesMm[2] > 0 && DistancesMm[2] <= 1000;
constexpr uint8_t DirectSensorIndex = SPT_DIRECT_SENSOR_INDEX;
static_assert(DirectSensorIndex < 4, "Direct MPU slot must be 0–3");
static_assert(!SPT_VIBRATION_ENABLED || (SPT_VIBRATION_PIN < 34), "Vibration output must use an output-capable ESP32 GPIO");
static_assert(SensorChannels[0] < 8 && SensorChannels[1] < 8 && SensorChannels[2] < 8 && SensorChannels[3] < 8 &&
    SensorChannels[0] != SensorChannels[1] && SensorChannels[0] != SensorChannels[2] && SensorChannels[0] != SensorChannels[3] &&
    SensorChannels[1] != SensorChannels[2] && SensorChannels[1] != SensorChannels[3] && SensorChannels[2] != SensorChannels[3],
    "Use four distinct TCA9548A channels (0–7)");
static_assert(!SPT_MOUNTING_CONFIRMED || HasMeasuredDistances ||
    (DistancesMm[0] == 0 && DistancesMm[1] == 0 && DistancesMm[2] == 0),
    "Use three measured distances in millimetres or {0, 0, 0} for equal spacing");
