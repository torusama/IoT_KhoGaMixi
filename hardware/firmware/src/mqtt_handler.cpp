#include "mqtt_handler.h"

#include <ArduinoJson.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <esp_random.h>
#include <esp_timer.h>
#include <math.h>
#include <atomic>

#include "device_config.h"
#include "measurement.h"
#include "sensor_setup.h"

#ifdef SPT_MQTT_CA_CERT
#include <WiFiClientSecure.h>
#include <time.h>
#ifndef SPT_MQTT_NTP_SERVER
#define SPT_MQTT_NTP_SERVER "pool.ntp.org"
#endif
#endif

namespace {
constexpr char DeviceId[] = SPT_DEVICE_ID;
constexpr char StateTopic[] = "posture/" SPT_DEVICE_ID "/state";
constexpr char CommandTopic[] = "posture/" SPT_DEVICE_ID "/cmd";
constexpr char AckTopic[] = "posture/" SPT_DEVICE_ID "/ack";
constexpr char DataTopic[] = "posture/" SPT_DEVICE_ID "/data";
constexpr char SummaryTopic[] = "posture/" SPT_DEVICE_ID "/summary";
constexpr char EventTopic[] = "posture/" SPT_DEVICE_ID "/event";
constexpr char ReceiptTopic[] = "posture/" SPT_DEVICE_ID "/receipt";
constexpr char CalibrationRev[] = "imu_pitch_v1";
constexpr char AlgorithmVersion[] = "arc2d_v1";
constexpr uint64_t HeartbeatUs = 1000000;
constexpr uint64_t RetryUs = 5000000;
constexpr uint64_t ReceiptRetryUs = 2000000;
constexpr uint64_t PreflightStableUs = 200000;
constexpr size_t CommandSize = 640;
constexpr size_t MessageSize = 1400;
constexpr size_t IdSize = 65;

enum class Phase { Idle, Preflight, Running, Stopping };

struct CommandRecord {
    char id[IdSize];
    char session[IdSize];
    char request[CommandSize];
    uint64_t deadline;
    uint64_t ackTime;
    uint64_t startedUs;
    Phase phase;
    const char *status;
    const char *reason;
};

struct PendingMessage {
    const char *topic;
    char id[24];
    char session[IdSize];
    char payload[MessageSize];
    size_t size;
    uint64_t lastAttempt;
};

#ifdef SPT_MQTT_CA_CERT
WiFiClientSecure network;
#else
WiFiClient network;
#endif
PubSubClient mqtt(network);
char bootId[32];
char configRev[32];
char geometryRev[32];
char sessionId[IdSize];
char lastClosedSession[IdSize];
char lastCommandId[IdSize];
char pendingCommand[CommandSize];
CommandRecord commands[16];
CommandRecord *preflightCommand = nullptr;
PendingMessage outbox[10];
size_t outboxCursor = 0;
MeasurementTime measurement;
SensorFrame latestFrame;
SensorFrame sessionFrame;
Phase phase = Phase::Idle;
uint64_t stateSeq = 0;
uint64_t messageSeq = 0;
uint64_t summarySeq = 0;
uint64_t telemetrySeq = 0;
uint64_t commandAt = 0;
uint64_t preflightEnd = 0;
uint64_t stableSince = 0;
uint64_t stableLastTime = 0;
uint64_t stableLastSeq = 0;
uint64_t gapStartedUs = 0;
uint64_t lastStateAt = 0;
uint64_t lastSummaryAt = 0;
uint64_t lastTelemetryAt = 0;
uint64_t lastPublishedSample = 0;
uint64_t nextWifi = 0;
uint64_t nextMqtt = 0;
std::atomic<uint32_t> sampleGeneration{0};
uint32_t runningGeneration = 0;
uint32_t publishIntervalMs = 100;
bool diagnostic = true;
bool credentialsReady = false;
bool hadWifi = false;
bool stateDirty = true;
bool sourceGap = false;

uint64_t monoUs() { return esp_timer_get_time(); }

bool identifier(const char *value) {
    if (!value || !*value || strlen(value) >= IdSize) return false;
    for (const char *p = value; *p; ++p) {
        const bool alphaNumeric = (*p >= 'A' && *p <= 'Z') || (*p >= 'a' && *p <= 'z') || (*p >= '0' && *p <= '9');
        if (!alphaNumeric && (p == value || (*p != '_' && *p != '-'))) return false;
    }
    return strcmp(value, "constructor") && strcmp(value, "prototype");
}

const char *phaseName(Phase value) {
    switch (value) {
        case Phase::Preflight: return "PREFLIGHT";
        case Phase::Running: return "RUNNING";
        case Phase::Stopping: return "STOPPING";
        default: return "IDLE";
    }
}

const char *qualityName(SensorQuality quality) {
    switch (quality) {
        case SensorQuality::Ok: return "OK";
        case SensorQuality::ReadError: return "READ_ERROR";
        case SensorQuality::Motion: return "MOTION";
        case SensorQuality::Stale: return "STALE";
        default: return "MISSING";
    }
}

void envelope(JsonDocument &doc, uint64_t time) {
    doc["schema_version"] = 2;
    doc["device_id"] = DeviceId;
    doc["boot_id"] = bootId;
    doc["t_mono_us"] = time;
    doc["ts_unix_ms"] = nullptr;
#ifdef SPT_WOKWI_BUILD
    doc["simulated"] = true;
#endif
}

void revisions(JsonObject object) {
    object["config_rev"] = configRev;
    object["geometry_rev"] = geometryRev;
    object["calibration_rev"] = CalibrationRev;
    object["reference_rev"] = nullptr;
    object["algorithm_version"] = AlgorithmVersion;
}

void angles(JsonObject object, const SensorFrame &frame) {
    JsonArray pitch = object["pitch_deg"].to<JsonArray>();
    JsonArray relative = object["relative_deg"].to<JsonArray>();
    JsonArray quality = object["sensor_quality"].to<JsonArray>();
    for (uint8_t index = 0; index < 4; ++index) {
        if (frame.quality[index] == SensorQuality::Ok) pitch.add(frame.pitch[index]);
        else pitch.add(nullptr);
        quality.add(qualityName(frame.quality[index]));
    }
    for (uint8_t index = 0; index < 3; ++index) {
        const double value = relativeDegrees(frame, index);
        if (isfinite(value)) relative.add(value);
        else relative.add(nullptr);
    }
}

bool publish(const char *topic, const JsonDocument &doc, bool retained = false) {
    char payload[MessageSize];
    const size_t size = serializeJson(doc, payload, sizeof(payload));
    return !doc.overflowed() && size > 0 && size < sizeof(payload) &&
        mqtt.publish(topic, reinterpret_cast<const uint8_t *>(payload), size, retained);
}

bool fresh(const SensorFrame &frame, uint64_t now) {
    return frame.sampleSeq && now >= frame.timeUs && now - frame.timeUs <= MaxSampleGapUs;
}

void publishState(uint64_t now) {
    if (!mqtt.connected()) return;
    JsonDocument doc;
    envelope(doc, now);
    doc["online"] = true;
    doc["state"] = phaseName(phase);
    doc["state_seq"] = ++stateSeq;
    if (phase == Phase::Idle) doc["session_id"] = nullptr;
    else doc["session_id"] = sessionId;
    if (phase == Phase::Running || phase == Phase::Stopping) doc["started_at_mono_us"] = measurement.startedUs;
    if (*lastCommandId) doc["last_command_id"] = lastCommandId;
    if (*lastClosedSession) doc["last_closed_session_id"] = lastClosedSession;
    doc["sensor_transport"] = usesMultiplexer() ? "tca9548a" : "direct";

    JsonObject config = doc["config"].to<JsonObject>();
    revisions(config);
    config["diagnostic_only"] = diagnostic;
    config["mounting_confirmed"] = !diagnostic;
    config["reference_supported"] = false;
    config["vibration_supported"] = false;
    config["reference"] = nullptr;
    if (diagnostic) config["distances_mm"] = nullptr;
    else {
        JsonArray distances = config["distances_mm"].to<JsonArray>();
        for (float distance : DistancesMm) distances.add(distance);
    }
    JsonArray sensorMap = config["sensor_map"].to<JsonArray>();
    for (uint8_t channel : SensorChannels) sensorMap.add(channel);
    if (phase == Phase::Idle && fresh(latestFrame, now)) {
        JsonObject sample = doc["idle_sample"].to<JsonObject>();
        sample["t_mono_us"] = latestFrame.timeUs;
        angles(sample, latestFrame);
    }
    if (publish(StateTopic, doc, true)) {
        stateDirty = false;
        lastStateAt = now;
    }
}

void publishAck(const CommandRecord &command) {
    JsonDocument doc;
    envelope(doc, command.ackTime);
    doc["command_id"] = command.id;
    if (*command.session) doc["session_id"] = command.session;
    else doc["session_id"] = nullptr;
    doc["status"] = command.status;
    doc["state"] = phaseName(command.phase);
    if (command.reason) doc["reason"] = command.reason;
    if (command.startedUs) doc["started_at_mono_us"] = command.startedUs;
    publish(AckTopic, doc);
}

void acknowledge(CommandRecord &command, const char *status, const char *reason = nullptr, uint64_t start = 0) {
    command.ackTime = monoUs();
    command.status = status;
    command.reason = reason;
    command.phase = phase;
    command.startedUs = start;
    if (!strcmp(status, "applied")) strcpy(lastCommandId, command.id);
    publishAck(command);
}

size_t outboxFree() {
    size_t result = 0;
    for (const auto &entry : outbox) if (!entry.topic) ++result;
    return result;
}

bool enqueue(const char *topic, JsonDocument &doc, bool final = false) {
    // Reserve one slot for the final summary of the current session.
    if (outboxFree() <= (final ? 0 : 1)) return false;
    for (auto &entry : outbox) {
        if (entry.topic) continue;
        snprintf(entry.id, sizeof(entry.id), "msg_%llu", static_cast<unsigned long long>(++messageSeq));
        strcpy(entry.session, sessionId);
        doc["message_id"] = entry.id;
        doc["session_id"] = entry.session;
        entry.size = serializeJson(doc, entry.payload, sizeof(entry.payload));
        if (doc.overflowed() || !entry.size || entry.size >= sizeof(entry.payload)) return false;
        entry.lastAttempt = 0;
        entry.topic = topic;
        return true;
    }
    return false;
}

void sendOutbox(uint64_t now) {
    for (size_t tries = 0; tries < sizeof(outbox) / sizeof(outbox[0]); ++tries) {
        PendingMessage &entry = outbox[outboxCursor];
        outboxCursor = (outboxCursor + 1) % (sizeof(outbox) / sizeof(outbox[0]));
        if (!entry.topic || (entry.lastAttempt && now - entry.lastAttempt < ReceiptRetryUs)) continue;
        entry.lastAttempt = now;
        mqtt.publish(entry.topic, reinterpret_cast<const uint8_t *>(entry.payload), entry.size, false);
        return;
    }
}

void receipt(const uint8_t *payload, unsigned int length) {
    JsonDocument doc;
    if (deserializeJson(doc, payload, length) || doc["schema_version"].as<JsonVariantConst>() != 2 ||
        doc["device_id"] != DeviceId || doc["boot_id"] != bootId || doc["status"] != "stored") return;
    for (auto &entry : outbox) {
        if (entry.topic && doc["session_id"] == entry.session && doc["message_id"] == entry.id) {
            entry.topic = nullptr;
            return;
        }
    }
}

void summary(uint64_t end, bool final) {
    JsonDocument doc;
    envelope(doc, monoUs());
    const uint64_t elapsed = measurement.elapsedMs(end);
    doc["summary_seq"] = ++summarySeq;
    doc["last_sample_seq"] = measurement.previousSeq;
    doc["coverage_start_mono_us"] = measurement.startedUs;
    doc["coverage_end_mono_us"] = end;
    doc["elapsed_ms"] = elapsed;
    doc["valid_measurement_ms"] = measurement.validMs;
    doc["valid_metric_ms"] = 0;
    doc["invalid_ms"] = elapsed - measurement.validMs;
    doc["is_final"] = final;
    JsonArray histogram = doc["histogram_ms"].to<JsonArray>();
    for (uint8_t index = 0; index < 6; ++index) histogram.add(0);
    if (!enqueue(SummaryTopic, doc, final)) Serial.println(final ? "Final summary queue failure" : "Skipped intermediate summary: outbox full");
    lastSummaryAt = end;
}

void closeGap(uint64_t ended, const char *reason) {
    if (!gapStartedUs) return;
    JsonDocument doc;
    envelope(doc, monoUs());
    char eventId[24];
    snprintf(eventId, sizeof(eventId), "gap_%llu", static_cast<unsigned long long>(messageSeq + 1));
    doc["event_id"] = eventId;
    doc["event_seq"] = 1;
    doc["type"] = "data_gap";
    doc["metric"] = "measurement_quality";
    doc["started_at_mono_us"] = gapStartedUs;
    doc["ended_at_mono_us"] = ended;
    doc["ended_reason"] = reason;
    doc["duration_ms"] = measurement.elapsedMs(ended) - measurement.elapsedMs(gapStartedUs);
    doc["peak_deg"] = 0;
    doc["vibrated"] = false;
    doc["notification_requested"] = false;
    if (!enqueue(EventTopic, doc)) Serial.println("Skipped gap event: outbox full");
    gapStartedUs = 0;
}

void sendTelemetry(uint64_t now) {
    if (sessionFrame.sampleSeq == lastPublishedSample || !fresh(sessionFrame, now) ||
        now - lastTelemetryAt < uint64_t(publishIntervalMs) * 1000) return;
    JsonDocument doc;
    envelope(doc, sessionFrame.timeUs);
    doc["session_id"] = sessionId;
    doc["sample_seq"] = sessionFrame.sampleSeq;
    doc["telemetry_seq"] = telemetrySeq + 1;
    doc["sample_gap_before"] = sourceGap;
    JsonObject root = doc.as<JsonObject>();
    revisions(root);
    angles(root, sessionFrame);
    SpineCurve curve;
    const bool curveValid = !diagnostic && buildSpineCurve(sessionFrame, DistancesMm, curve);
    doc["curve_valid"] = curveValid;
    doc["metric_valid"] = false;
    if (!curveValid) doc["curve"] = nullptr;
    else {
        JsonObject geometry = doc["curve"].to<JsonObject>();
        JsonArray order = geometry["order"].to<JsonArray>();
        for (const char *name : {"P4", "P3", "P2", "P1"}) order.add(name);
        JsonArray nodes = geometry["nodes_mm"].to<JsonArray>();
        for (const auto &point : curve.nodesMm) {
            JsonArray pair = nodes.add<JsonArray>();
            pair.add(point[0]);
            pair.add(point[1]);
        }
        JsonArray kappa = geometry["kappa_per_mm"].to<JsonArray>();
        for (double value : curve.kappaPerMm) kappa.add(value);
    }
    lastTelemetryAt = now;
    if (publish(DataTopic, doc)) {
        ++telemetrySeq;
        lastPublishedSample = sessionFrame.sampleSeq;
        sourceGap = false;
    }
}

void executeCommand(CommandRecord &command, const JsonDocument &doc, uint64_t now) {
    if (now > command.deadline) return acknowledge(command, "rejected", "COMMAND_EXPIRED");
    if (doc["expected_config_rev"] != configRev) return acknowledge(command, "rejected", "CONFIG_MISMATCH");
    if (phase == Phase::Preflight) return acknowledge(command, "rejected", "COMMAND_PENDING");
    const char *kind = doc["command"] | "";
    if (!strcmp(kind, "START")) {
        if (phase != Phase::Idle || !*command.session || !strcmp(command.session, lastClosedSession))
            return acknowledge(command, "rejected", "SESSION_CONFLICT");
        if (doc["mode"] != "measurement_only") return acknowledge(command, "rejected", "REFERENCE_REQUIRED");
        if (!outboxFree()) return acknowledge(command, "rejected", "OUTBOX_FULL");
        const uint32_t timeout = doc["preflight_timeout_ms"] | 5000u;
        if (timeout < 250 || timeout > 5000) return acknowledge(command, "rejected", "INVALID_COMMAND");

        strcpy(sessionId, command.session);
        commandAt = now;
        preflightEnd = min(command.deadline, now + uint64_t(timeout) * 1000);
        stableSince = 0;
        stableLastTime = 0;
        stableLastSeq = 0;
        preflightCommand = &command;
        phase = Phase::Preflight;
        stateDirty = true;
        acknowledge(command, "accepted");
    } else if (!strcmp(kind, "STOP")) {
        if (phase != Phase::Running || strcmp(command.session, sessionId))
            return acknowledge(command, "rejected", "SESSION_MISMATCH");
        phase = Phase::Stopping;
        sampleGeneration.store(0);
        publishState(now);
        if (!gapStartedUs && (!measurement.previousComplete || now - measurement.previousUs > MaxSampleGapUs))
            gapStartedUs = measurement.previousUs ? measurement.previousUs : measurement.startedUs;
        closeGap(now, "session_stop");
        summary(now, true);
        strcpy(lastClosedSession, sessionId);
        *sessionId = '\0';
        phase = Phase::Idle;
        stateDirty = true;
        acknowledge(command, "applied");
    } else if (!strcmp(kind, "CONFIG")) {
        const uint32_t interval = doc["publish_interval_ms"] | 0u;
        if (!doc["publish_interval_ms"].is<uint32_t>() || interval < 50 || interval > 5000)
            return acknowledge(command, "rejected", "INVALID_CONFIG");
        publishIntervalMs = interval;
        acknowledge(command, "applied");
    } else if (!strcmp(kind, "SET_REMINDER") && doc["enabled"] == false) {
        acknowledge(command, "applied");
    } else if (!strcmp(kind, "SET_REMINDER") || !strcmp(kind, "TEST_VIBRATION") || !strcmp(kind, "SET_REFERENCE")) {
        acknowledge(command, "rejected", "FEATURE_UNAVAILABLE");
    } else {
        acknowledge(command, "rejected", "UNKNOWN_COMMAND");
    }
}

void processCommand(uint64_t now) {
    JsonDocument doc;
    if (deserializeJson(doc, static_cast<const char *>(pendingCommand)) || doc["schema_version"].as<JsonVariantConst>() != 2 ||
        doc["device_id"] != DeviceId || doc["target_boot_id"] != bootId || !doc["not_after_mono_us"].is<uint64_t>()) return;
    const char *id = doc["command_id"] | "";
    const char *session = doc["session_id"] | "";
    if (!identifier(id) || (*session && !identifier(session))) return;

    CommandRecord *available = nullptr;
    for (auto &record : commands) {
        if (!strcmp(record.id, id)) {
            if (!strcmp(record.request, pendingCommand)) publishAck(record);
            else {
                CommandRecord conflict = {};
                strcpy(conflict.id, id);
                strcpy(conflict.session, session);
                acknowledge(conflict, "rejected", "COMMAND_CONFLICT");
            }
            return;
        }
        if (&record == preflightCommand) continue;
        if (!*record.id) available = &record;
        else if (now > record.deadline && (!available || (*available->id && record.deadline < available->deadline))) available = &record;
    }
    if (!available) {
        CommandRecord busy = {};
        strcpy(busy.id, id);
        strcpy(busy.session, session);
        acknowledge(busy, "rejected", "COMMAND_CACHE_FULL");
        return;
    }
    strcpy(available->id, id);
    strcpy(available->session, session);
    strcpy(available->request, pendingCommand);
    available->deadline = doc["not_after_mono_us"].as<uint64_t>();
    executeCommand(*available, doc, now);
}

void receiveMQTT(char *topic, uint8_t *payload, unsigned int length) {
    if (!strcmp(topic, ReceiptTopic)) receipt(payload, length);
    else if (!strcmp(topic, CommandTopic) && !*pendingCommand && length < sizeof(pendingCommand) && !memchr(payload, 0, length)) {
        memcpy(pendingCommand, payload, length);
        pendingCommand[length] = '\0';
    }
}

void connectMQTT(uint64_t now) {
    if (!credentialsReady) return;
    if (WiFi.status() != WL_CONNECTED) {
        if (hadWifi) {
            hadWifi = false;
            Serial.println("Wi-Fi disconnected");
        }
        if (now >= nextWifi) {
            nextWifi = now + RetryUs;
            WiFi.reconnect();
        }
        return;
    }
    if (!hadWifi) {
        hadWifi = true;
        nextMqtt = 0;
        Serial.println("Wi-Fi connected");
#ifdef SPT_MQTT_CA_CERT
        configTime(0, 0, SPT_MQTT_NTP_SERVER);
#endif
    }
    if (mqtt.connected() || now < nextMqtt) return;
    nextMqtt = now + RetryUs;
#ifdef SPT_MQTT_CA_CERT
    if (time(nullptr) < 1700000000) {
        Serial.println("MQTT TLS waiting for time synchronization");
        return;
    }
#endif
    JsonDocument offline;
    offline["schema_version"] = 2;
    offline["device_id"] = DeviceId;
    offline["boot_id"] = bootId;
    offline["online"] = false;
    char will[192];
    serializeJson(offline, will, sizeof(will));
    if (!mqtt.connect(DeviceId, DeviceId, SPT_DEVICE_MQTT_PASSWORD, StateTopic, 0, true, will)) {
        Serial.printf("MQTT failed: %d\n", mqtt.state());
        return;
    }
    if (!mqtt.subscribe(CommandTopic, 1) || !mqtt.subscribe(ReceiptTopic, 1)) {
        mqtt.disconnect();
        return;
    }
    stateDirty = true;
    Serial.println("MQTT connected (v2)");
}
} // namespace

uint32_t currentSessionGeneration() { return sampleGeneration.load(); }

void setupMQTT() {
    diagnostic = !SPT_MOUNTING_CONFIRMED || !usesMultiplexer();
    uint32_t geometryHash = 2166136261u;
    for (uint8_t channel : SensorChannels) geometryHash = (geometryHash ^ channel) * 16777619u;
    if (!diagnostic) {
        for (float distance : DistancesMm) {
            uint32_t bits;
            memcpy(&bits, &distance, sizeof(bits));
            geometryHash = (geometryHash ^ bits) * 16777619u;
        }
    } else geometryHash = (geometryHash ^ (usesMultiplexer() ? 8 : DirectSensorIndex)) * 16777619u;
    snprintf(geometryRev, sizeof(geometryRev), "geometry_%08lx", static_cast<unsigned long>(geometryHash));
    snprintf(configRev, sizeof(configRev), "cfg_%s_%08lx", diagnostic ? "bench" : "mounted", static_cast<unsigned long>(geometryHash));
    snprintf(bootId, sizeof(bootId), "boot_%08lx%08lx", static_cast<unsigned long>(esp_random()), static_cast<unsigned long>(esp_random()));

    credentialsReady = *SPT_WIFI_SSID && *SPT_MQTT_HOST && *SPT_DEVICE_MQTT_PASSWORD && identifier(DeviceId);
    if (!credentialsReady) {
        Serial.println("Set Wi-Fi and device MQTT credentials in include/device_config.local.h");
        return;
    }
    mqtt.setServer(SPT_MQTT_HOST, SPT_MQTT_PORT);
    mqtt.setCallback(receiveMQTT);
#ifdef SPT_MQTT_CA_CERT
    network.setCACert(SPT_MQTT_CA_CERT);
    network.setHandshakeTimeout(5);
#endif
    if (!mqtt.setBufferSize(2048)) {
        credentialsReady = false;
        Serial.println("MQTT buffer allocation failed");
        return;
    }
    mqtt.setKeepAlive(15);
    mqtt.setSocketTimeout(2);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(SPT_WIFI_SSID, SPT_WIFI_PASSWORD);
    nextWifi = monoUs() + RetryUs;
}

void handleSensorFrame(const SensorFrame &frame) {
    latestFrame = frame;
    if (phase == Phase::Preflight) {
        const uint64_t now = monoUs();
        if (frame.timeUs < commandAt || now >= preflightEnd || !fresh(frame, now)) return;
        const bool valid = diagnostic ? hasValidSensor(frame) : hasCompleteMeasurement(frame);
        if (!valid) {
            stableSince = 0;
            return;
        }
        if (!stableSince || frame.sampleSeq != stableLastSeq + 1 || frame.timeUs - stableLastTime > MaxSampleGapUs) stableSince = frame.timeUs;
        stableLastSeq = frame.sampleSeq;
        stableLastTime = frame.timeUs;
        if (frame.timeUs - stableSince < PreflightStableUs) return;
        measurement = {};
        measurement.startedUs = monoUs();
        gapStartedUs = 0;
        lastSummaryAt = measurement.startedUs;
        lastPublishedSample = 0;
        telemetrySeq = 0;
        sourceGap = false;
        sessionFrame = {};
        sampleGeneration.store(++runningGeneration);
        phase = Phase::Running;
        stateDirty = true;
        acknowledge(*preflightCommand, "applied", nullptr, measurement.startedUs);
        preflightCommand = nullptr;
    }
    if (phase != Phase::Running || frame.sessionGeneration != runningGeneration) return;
    const uint64_t previousUs = measurement.previousUs;
    const bool previousComplete = measurement.previousComplete;
    bool newGap = false;
    if (!measurement.record(frame, newGap)) return;
    sessionFrame = frame;
    sourceGap = sourceGap || newGap;
    if (newGap || !measurement.previousComplete) {
        if (!gapStartedUs) gapStartedUs = previousUs ? previousUs : measurement.startedUs;
    } else if (previousComplete) closeGap(previousUs, "recovered");
}

void loopMQTT() {
    connectMQTT(monoUs());
    if (mqtt.connected()) mqtt.loop();
    uint64_t now = monoUs();
    if (*pendingCommand) {
        processCommand(now);
        *pendingCommand = '\0';
        now = monoUs();
    }
    if (phase == Phase::Preflight && now >= preflightEnd) {
        phase = Phase::Idle;
        *sessionId = '\0';
        stateDirty = true;
        acknowledge(*preflightCommand, "rejected", "SENSOR_INVALID");
        preflightCommand = nullptr;
    }
    if (phase == Phase::Running && now - lastSummaryAt >= 5000000 && measurement.previousUs > lastSummaryAt)
        summary(measurement.previousUs, false);
    if (!mqtt.connected()) return;
    if (stateDirty || now - lastStateAt >= HeartbeatUs) publishState(now);
    if (phase == Phase::Running) sendTelemetry(now);
    sendOutbox(now);
}
