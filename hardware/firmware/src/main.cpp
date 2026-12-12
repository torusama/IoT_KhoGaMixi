#include <Arduino.h>
#include <esp_timer.h>

#include "angle_calculator.h"
#include "mpu_reader.h"
#include "mqtt_handler.h"
#include "sensor_setup.h"
#include "usb_pairing.h"

static ProcessingQueues queues;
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
        noteSensorFrameProduced(frame.sampleSeq);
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
        noteLiveSensorFrame(frame);
        if (xQueueSend(queues.samples, &frame, 0) != pdTRUE) noteSensorQueueDrop();
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(20));
    }
}

static void mqttTask(void *) {
    while (true) {
        loopMQTT();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

void setup() {
    Serial.begin(115200);
    setupVibrationOutput();
    setupSensors();
    resetAngleFilter();
    queues.samples = xQueueCreate(64, sizeof(SensorFrame));
    queues.controls = xQueueCreate(8, sizeof(ProcessingControl));
    queues.results = xQueueCreate(16, sizeof(ProcessingResult));
    queues.emailAlerts = xQueueCreate(4, sizeof(ProlongedDeviationEvent));
    queues.vibration.metrics = xQueueCreate(16, sizeof(ReminderMetric));
    queues.vibration.commands = xQueueCreate(8, sizeof(VibrationCommand));
    queues.vibration.results = xQueueCreate(8, sizeof(VibrationResult));
    if (!loadReminderConfig(queues.vibration.initialConfig)) {
        Serial.println("Reminder config unavailable or invalid; using safe defaults");
        queues.vibration.initialConfig = DefaultReminderConfig;
    }
    if (!queues.samples || !queues.controls || !queues.results || !queues.emailAlerts || !queues.vibration.metrics ||
        !queues.vibration.commands || !queues.vibration.results) {
        Serial.println("Processing queue creation failed");
        return;
    }
    setupMQTT(queues);
    xTaskCreatePinnedToCore(vibrationTask, "VibrationTask", 4096, &queues.vibration, 1, nullptr, 1);
    xTaskCreatePinnedToCore(processingTask, "ProcessingTask", 6144, &queues, 2, nullptr, 1);
    xTaskCreatePinnedToCore(sensorTask, "SensorTask", 4096, nullptr, 2, nullptr, 1);
    xTaskCreatePinnedToCore(mqttTask, "MQTTTask", 8192, nullptr, 1, nullptr, 0);
}

void loop() {
    pollUsbPairing();
    vTaskDelay(pdMS_TO_TICKS(20));
}
