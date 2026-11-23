#pragma once

// Copy to device_config.local.h and set the values for this board.
#define SPT_WIFI_SSID ""
#define SPT_WIFI_PASSWORD ""
#define SPT_MQTT_HOST ""
#define SPT_MQTT_PORT 1883
#define SPT_DEVICE_ID "esp32_01"
#define SPT_DEVICE_MQTT_PASSWORD ""

// For a TLS listener, set SPT_MQTT_PORT to its port and define
// SPT_MQTT_CA_CERT as a PEM root CA string in device_config.local.h.
// Use the broker DNS name covered by the certificate in SPT_MQTT_HOST.
// Optionally define SPT_MQTT_NTP_SERVER for the clock used by TLS.

// Keep false for bench tests. For a mounted device, enter the measured
// P1–P2, P2–P3 and P3–P4 distances in millimetres before enabling it.
#define SPT_MOUNTING_CONFIRMED false
#define SPT_DISTANCES_MM {0, 0, 0}
#define SPT_TCA_CHANNELS {0, 1, 2, 3}
// When no TCA is detected, a direct MPU is reported as P4 (index 3).
#define SPT_DIRECT_SENSOR_INDEX 3
