#include <Arduino.h>
#include <Wire.h>

// ESP32 classic: thay doi neu ban dau SDA/SCL vao chan khac.
constexpr int SDA_PIN = 21;
constexpr int SCL_PIN = 22;
constexpr uint8_t WHO_AM_I = 0x75;

bool probe(uint8_t address) {
  Wire.beginTransmission(address);
  return Wire.endTransmission() == 0;
}

bool selectChannels(uint8_t tca, uint8_t mask) {
  Wire.beginTransmission(tca);
  Wire.write(mask);
  return Wire.endTransmission() == 0;
}

void scanBus(int excludedAddress = -1) {
  int count = 0;
  for (uint8_t address = 1; address < 127; ++address) {
    if (address == excludedAddress || !probe(address)) continue;
    ++count;
    Serial.printf("  Tim thay 0x%02X", address);
    if (address == 0x68 || address == 0x69) {
      Wire.beginTransmission(address);
      Wire.write(WHO_AM_I);
      if (Wire.endTransmission(false) == 0 && Wire.requestFrom(address, (uint8_t)1) == 1) {
        uint8_t id = Wire.read();
        Serial.printf(" | WHO_AM_I=0x%02X%s", id, id == 0x68 ? " (phu hop MPU6050)" : " (khong khop MPU6050)");
      } else {
        Serial.print(" | khong doc duoc WHO_AM_I");
      }
    }
    Serial.println();
  }
  if (!count) Serial.println("  Khong tim thay thiet bi.");
}

void setup() {
  Serial.begin(115200);
  delay(1500);
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);
  Wire.setTimeOut(20);
}

void loop() {
  Serial.println("\n=== QUET I2C: SDA GPIO21, SCL GPIO22 ===");
  Serial.println("Tim TCA tai 0x70..0x77 (co the la thiet bi khac):");
  int found = 0;
  for (uint8_t tca = 0x70; tca <= 0x77; ++tca) {
    if (!probe(tca)) continue;
    ++found;
    Serial.printf("\nDia chi 0x%02X phan hoi. Thu chon cac kenh TCA...\n", tca);
    if (!selectChannels(tca, 0)) {
      Serial.println("  Khong ghi duoc mat na kenh; kiem tra TCA/day/nguon.");
      continue;
    }
    Serial.println("Bus chinh (tat cac kenh):");
    scanBus(tca);
    for (uint8_t channel = 0; channel < 8; ++channel) {
      Serial.printf("Kenh %u (SD%u/SC%u):\n", channel, channel, channel);
      if (!selectChannels(tca, 1U << channel)) {
        Serial.println("  Khong chon duoc kenh.");
        continue;
      }
      delay(10);
      scanBus(tca);
    }
    if (!selectChannels(tca, 0)) Serial.println("Khong tat duoc cac kenh TCA.");
  }
  if (!found) {
    Serial.println("Khong thay dia chi TCA. Quet bus chinh:");
    scanBus();
  }
  Serial.println("Quet lai sau 10 giay...");
  delay(10000);
}