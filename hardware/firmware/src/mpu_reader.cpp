
#include "mpu_reader.h"
#include "data_types.h"
#include "sensor_setup.h"
#include "zero_sample_recovery.h"
#include <Wire.h>

constexpr uint8_t ACCEL_XOUT_H = 0x3B;

constexpr float ACCEL_SCALE = 16384.0f;
constexpr float GYRO_SCALE  = 131.0f;
static ZeroSampleRecovery zeroRecovery[MPU_COUNT];

// Read one signed 16-bit value from I2C buffer
static int16_t readInt16() {
    uint16_t high = (uint8_t)Wire.read();
    uint16_t low  = (uint8_t)Wire.read();

    return (int16_t)((high << 8) | low);
}

// Read one MPU6050
static bool readPerMPU(uint8_t index, MPUData *data) {
    data->valid = false;
    data->quality = SensorQuality::Missing;
    if (!sensorReady(index)) {
        static uint32_t lastRetry[MPU_COUNT] = {};
        const uint32_t now = millis();
        if (now - lastRetry[index] < 1000) return false;
        lastRetry[index] = now;
        if (!initializeSensor(index)) return false;
    }

    data->quality = SensorQuality::ReadError;

    // Step 1: Select MPU via TCA9548A
    if (!selectSensor(index)) {
        return false;
    }

    // Step 2: Set register address
    Wire.beginTransmission(sensorAddress());
    Wire.write(ACCEL_XOUT_H);

    if (Wire.endTransmission(false) != 0) {
        return false;
    }

    // Step 3: Read 14 consecutive bytes
    if (Wire.requestFrom(sensorAddress(), (uint8_t)14) != 14) {
        return false;
    }

    // Step 4: Decode raw values
    int16_t rawAX = readInt16();
    int16_t rawAY = readInt16();
    int16_t rawAZ = readInt16();

    readInt16(); // Skip temperature

    int16_t rawGX = readInt16();
    int16_t rawGY = readInt16();
    int16_t rawGZ = readInt16();

    const bool allZero = rawAX == 0 && rawAY == 0 && rawAZ == 0 &&
        rawGX == 0 && rawGY == 0 && rawGZ == 0;
    if (zeroRecovery[index].observe(allZero, millis())) {
        Serial.printf("[DIAG] P%u: repeated all-zero accel/gyro; retrying MPU initialization\n", index + 1);
        invalidateSensor(index);
    }

    // Step 5: Convert to physical units
    data->accelX = rawAX / ACCEL_SCALE;
    data->accelY = rawAY / ACCEL_SCALE;
    data->accelZ = rawAZ / ACCEL_SCALE;

    data->gyroX = rawGX / GYRO_SCALE;
    data->gyroY = rawGY / GYRO_SCALE;
    data->gyroZ = rawGZ / GYRO_SCALE;

    // Step 6: Timestamp and validation
    data->timestamp = micros();
    data->valid = true;
    data->quality = SensorQuality::Ok;

    return true;
}

// Read all four sensors
void readAllMPU(MPUData data[4]) {
    for (uint8_t i = 0; i < MPU_COUNT; i++) {
        if (!readPerMPU(i, &data[i])) {
            zeroRecovery[i].observe(false, millis());
            if (data[i].quality == SensorQuality::ReadError) invalidateSensor(i);
        }
    }
}
