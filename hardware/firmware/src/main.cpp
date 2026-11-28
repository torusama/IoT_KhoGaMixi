#include <Arduino.h>
#include <esp_timer.h>

#include "angle_calculator.h"
#include "mpu_reader.h"
#include "mqtt_handler.h"
#include "sensor_setup.h"

static QueueHandle_t frameQueue;
constexpr uint32_t MaxSensorSkewUs = 20000;

static void sensorTask(void *) {
    MPUData raw[4] = {};
    ProcessedMPUData filtered = {};
    uint64_t sampleSeq = 0;

    TickType_t wake = xTaskGetTickCount();
    while (true) {
        SensorFrame frame = {};
        frame.timeUs = esp_timer_get_time();
        frame.sampleSeq = ++sampleSeq;
        frame.sessionGeneration = currentSessionGeneration();
        readAllMPU(raw);
        const uint32_t acquisitionEnd = micros();
        for (auto &reading : raw) {
            if (reading.valid && acquisitionEnd - reading.timestamp > MaxSensorSkewUs) {
                reading.valid = false;
                reading.quality = SensorQuality::Stale;
            }
        }
        filterMPUData(raw, &filtered);

        for (uint8_t index = 0; index < 4; ++index) {
            frame.pitch[index] = filtered.pitch[index];
            frame.quality[index] = raw[index].valid && !filtered.status[index] ? SensorQuality::Motion : raw[index].quality;
        }
#ifdef SPT_WOKWI_BUILD
        if (sampleSeq % 50 == 0) {
            Serial.printf("Pitch: P1=%.1f P2=%.1f P3=%.1f P4=%.1f deg\n",
                frame.pitch[0], frame.pitch[1], frame.pitch[2], frame.pitch[3]);
        }
#endif
        xQueueSend(frameQueue, &frame, 0);
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(20));
    }
}

static void mqttTask(void *) {
    SensorFrame frame;
    while (true) {
        for (uint8_t index = 0; index < 16 && xQueueReceive(frameQueue, &frame, 0) == pdTRUE; ++index) handleSensorFrame(frame);
        loopMQTT();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

void setup() {
    Serial.begin(115200);
    setupSensors();
    resetAngleFilter();
    frameQueue = xQueueCreate(64, sizeof(SensorFrame));
    if (!frameQueue) {
        Serial.println("Sensor queue creation failed");
        return;
    }
    setupMQTT();
    xTaskCreatePinnedToCore(sensorTask, "SensorTask", 4096, nullptr, 2, nullptr, 1);
    xTaskCreatePinnedToCore(mqttTask, "MQTTTask", 8192, nullptr, 1, nullptr, 0);
}

void loop() { vTaskDelay(pdMS_TO_TICKS(1000)); }
