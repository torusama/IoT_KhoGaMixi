#pragma once

#include <Arduino.h>
#include <Wire.h>

// I2C addresses
constexpr uint8_t TCA_ADDR = 0x70;
constexpr uint8_t MPU_ADDR = 0x68;

// ESP32 I2C pins
constexpr uint8_t SDA_PIN = 21;
constexpr uint8_t SCL_PIN = 22;

constexpr uint8_t MPU_COUNT = 4;

void setupSensors();
bool usesMultiplexer();
bool selectSensor(uint8_t index);
uint8_t sensorAddress();
bool sensorReady(uint8_t index);
bool initializeSensor(uint8_t index);
void invalidateSensor(uint8_t index);
void takeTcaWriteCounts(uint32_t &ok, uint32_t &failed);
