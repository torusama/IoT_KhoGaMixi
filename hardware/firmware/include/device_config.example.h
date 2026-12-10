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

// Use false for bench tests. A wearable with four sensors can save and use
// a reference with equal spacing. Enter all three distances only for geometry in mm.
#define SPT_MOUNTING_CONFIRMED true
#define SPT_DISTANCES_MM {0, 0, 0}
#define SPT_TCA_CHANNELS {0, 1, 2, 3}
// When no TCA is detected, a direct MPU is reported as P4 (index 3).
#define SPT_DIRECT_SENSOR_INDEX 3
