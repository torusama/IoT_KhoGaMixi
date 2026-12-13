
#include "sensor_setup.h"
#include "device_config.h"

// MPU6050 registers
constexpr uint8_t PWR_MGMT_1  = 0x6B;
constexpr uint8_t WHO_AM_I    = 0x75;
constexpr uint8_t GYRO_CONFIG = 0x1B;
constexpr uint8_t ACCEL_CONFIG = 0x1C;
constexpr uint8_t CONFIG_REG  = 0x1A;

static bool multiplexerPresent = false;
static uint32_t tcaWriteOk = 0;
static uint32_t tcaWriteFailed = 0;

void takeTcaWriteCounts(uint32_t &ok, uint32_t &failed) {
    ok = tcaWriteOk;
    failed = tcaWriteFailed;
    tcaWriteOk = tcaWriteFailed = 0;
}
static bool initialized[MPU_COUNT] = {};
static uint8_t selectedAddress = MPU_ADDR;
#ifdef SPT_WOKWI_MPU_ADDRESSES
static constexpr uint8_t wokwiAddresses[MPU_COUNT] = SPT_WOKWI_MPU_ADDRESSES;
#endif

bool usesMultiplexer() { return multiplexerPresent; }
uint8_t sensorAddress() { return selectedAddress; }
bool sensorReady(uint8_t index) { return initialized[index]; }

// Write one byte to an MPU register
static bool writeMPURegister(uint8_t reg, uint8_t value) {
    Wire.beginTransmission(selectedAddress);
    Wire.write(reg);
    Wire.write(value);

    return Wire.endTransmission() == 0;
}

// Read one MPU register
static bool readMPURegister(uint8_t reg, uint8_t &value) {
    Wire.beginTransmission(selectedAddress);
    Wire.write(reg);

    if (Wire.endTransmission(false) != 0) {
        return false;
    }

    if (Wire.requestFrom(selectedAddress, (uint8_t)1) != 1) {
        return false;
    }

    value = Wire.read();
    return true;
}

static bool writeMultiplexerMask(uint8_t mask) {
    Wire.beginTransmission(TCA_ADDR);
    Wire.write(mask);
    const bool ok = Wire.endTransmission() == 0;
    if (ok) ++tcaWriteOk; else ++tcaWriteFailed;
    return ok;
}

// Select one TCA9548A channel
bool selectSensor(uint8_t index) {
    if (!multiplexerPresent) return index == DirectSensorIndex;
#ifdef SPT_WOKWI_MPU_ADDRESSES
    selectedAddress = wokwiAddresses[index];
#else
    selectedAddress = MPU_ADDR;
#endif
    return writeMultiplexerMask(1u << SensorChannels[index]);
}

// Initialize one MPU6050
static bool setupMPU() {
    uint8_t id;

    // Check sensor identity
    if (!readMPURegister(WHO_AM_I, id)) {
        return false;
    }

    if (id != 0x68) {
        return false;
    }

    // Wake up MPU6050, select PLL clock
    if (!writeMPURegister(PWR_MGMT_1, 0x01)) {
        return false;
    }

    delay(30);

    // Gyroscope: +/- 250 degrees/second
    if (!writeMPURegister(GYRO_CONFIG, 0x00)) {
        return false;
    }

    // Accelerometer: +/- 2g
    if (!writeMPURegister(ACCEL_CONFIG, 0x00)) {
        return false;
    }

    // Digital low-pass filter configuration
    if (!writeMPURegister(CONFIG_REG, 0x03)) {
        return false;
    }

    return true;
}

// Initialize I2C and four sensors
bool initializeSensor(uint8_t index) {
    initialized[index] = false;
    selectedAddress = MPU_ADDR;
    if (!selectSensor(index)) return false;
    bool ready = setupMPU();
    if (!ready && !multiplexerPresent) {
        selectedAddress = MPU_ADDR + 1;
        ready = setupMPU();
    }
    initialized[index] = ready;
    return ready;
}

void invalidateSensor(uint8_t index) { initialized[index] = false; }

void setupSensors() {
    Wire.begin(SDA_PIN, SCL_PIN);
    Wire.setClock(100000);
    Wire.setTimeOut(20);

    // Reset the channel mask using a write with data, leaving every branch disconnected.
    multiplexerPresent = writeMultiplexerMask(0);
    Serial.println(multiplexerPresent ? "Sensor bus: TCA9548A" : "Sensor bus: direct MPU diagnostic");

    for (uint8_t i = 0; i < MPU_COUNT; i++) {
        bool ready = initializeSensor(i);

        Serial.printf(
            "MPU %u: %s\n",
            i,
            ready ? "READY" : "FAILED"
        );

    }
}
