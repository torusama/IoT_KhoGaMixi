#include "usb_pairing.h"

#include <Arduino.h>
#include <mbedtls/md.h>

#include "device_config.h"

#ifndef SPT_WOKWI_BUILD
namespace {
constexpr char Prefix[] = "SPT_USB_PAIR_V1 ";
constexpr size_t NonceLength = 64;
constexpr size_t RequestLength = sizeof(Prefix) - 1 + NonceLength;
constexpr char Hex[] = "0123456789abcdef";

void reply(const char *request) {
    if (!*SPT_DEVICE_MQTT_PASSWORD || strncmp(request, Prefix, sizeof(Prefix) - 1) != 0) return;
    const char *nonce = request + sizeof(Prefix) - 1;
    if (strspn(nonce, Hex) != NonceLength) return;

    char message[RequestLength + sizeof(SPT_DEVICE_ID) + 1];
    const int length = snprintf(message, sizeof(message), "%s %s", request, SPT_DEVICE_ID);
    const auto *algorithm = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    const auto *key = reinterpret_cast<const unsigned char *>(SPT_DEVICE_MQTT_PASSWORD);
    unsigned char signature[32];
    if (mbedtls_md_hmac(algorithm, key, strlen(SPT_DEVICE_MQTT_PASSWORD),
        reinterpret_cast<const unsigned char *>(message), length, signature) != 0) return;
    char hexSignature[65];
    for (size_t index = 0; index < sizeof(signature); ++index) {
        hexSignature[2 * index] = Hex[signature[index] >> 4];
        hexSignature[2 * index + 1] = Hex[signature[index] & 15];
    }
    hexSignature[64] = '\0';
    Serial.printf("\n%s%s %s\n", Prefix, SPT_DEVICE_ID, hexSignature);
}
}
#endif

void pollUsbPairing() {
#ifndef SPT_WOKWI_BUILD
    static char request[RequestLength + 1];
    static size_t length = 0;
    static bool overflow = false;
    for (int count = 0; count < 128 && Serial.available(); ++count) {
        const int byte = Serial.read();
        if (byte == '\n') {
            if (!overflow && length == RequestLength) {
                request[length] = '\0';
                reply(request);
            }
            length = 0;
            overflow = false;
        } else if (byte != '\r' && !overflow) {
            if (length < RequestLength) request[length++] = static_cast<char>(byte);
            else overflow = true;
        }
    }
#endif
}
