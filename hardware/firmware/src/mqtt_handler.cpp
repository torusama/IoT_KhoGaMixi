#include "mqtt_handler.h"

#include <ArduinoJson.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <esp_random.h>
#include <esp_timer.h>
#include <math.h>
#include <atomic>

#include "device_config.h"
#include "cluster_retry.h"
#include "measurement.h"
#include "reference_deviation.h"
#include "reference_store.h"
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
constexpr char LiveTopic[] = "posture/" SPT_DEVICE_ID "/live";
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
constexpr uint64_t ReceiptRetryUs = ClusterReceiptRetryUs;
constexpr uint64_t PreflightStableUs = 200000;
constexpr size_t CommandSize = 1024;
constexpr size_t OutboxMessageSize = 1400;
constexpr uint8_t TelemetryBatchMax = 10;
constexpr uint64_t TelemetryBatchWaitUs = 900000;
constexpr size_t MqttPayloadSize = TelemetryBatchMax * OutboxMessageSize + 512;
constexpr size_t IdSize = 65;

enum class Phase { Idle, Preflight, Running, Stopping };

struct CommandRecord {
    char id[IdSize];
    char session[IdSize];
    char kind[24];
    char request[CommandSize];
    uint64_t deadline;
    uint64_t ackTime;
    uint64_t startedUs;
    Phase phase;
    const char *status;
    const char *reason;
    bool includeConfig;
    bool includeReminder;
    ReminderConfig reminder;
};

struct PendingMessage {
    const char *topic;
    char id[24];
    char session[IdSize];
    char payload[OutboxMessageSize];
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
CommandRecord *referenceCommand = nullptr;
CommandRecord *stopCommand = nullptr;
CommandRecord *actuatorCommand = nullptr;
PendingMessage outbox[10];
size_t outboxCursor = 0;
ProcessingQueues processingQueues = {};
MeasurementTime measurement;
ProlongedDeviationEvent pendingEmailEvent;
uint16_t emailThresholdDeg = 0;
uint32_t emailHoldSeconds = 0;
SensorFrame latestFrame;
SensorFrame liveFrame;
portMUX_TYPE liveFrameMux = portMUX_INITIALIZER_UNLOCKED;
uint64_t lastLiveAt = 0;
uint64_t lastLiveSequence = 0;
SensorCluster pendingTelemetryClusters[TelemetryBatchMax];
char mqttPayload[MqttPayloadSize];
StoredReference storedReference = {};
StoredReference personalSessionReference = {};
bool personalSessionReferenceActive = false;
ReminderConfig reminderConfig = DefaultReminderConfig;
ProcessingResult referenceProgress = {};
Phase phase = Phase::Idle;
uint64_t stateSeq = 0;
uint64_t messageSeq = 0;
uint64_t summarySeq = 0;
uint64_t telemetrySeq = 0;
uint64_t reminderEventSeq = 0;
uint64_t pendingTelemetrySeq = 0;
uint64_t commandAt = 0;
uint64_t preflightEnd = 0;
uint64_t stableSince = 0;
uint64_t stableLastTime = 0;
uint64_t stableLastSeq = 0;
uint64_t gapStartedUs = 0;
uint64_t lastStateAt = 0;
uint64_t lastSummaryAt = 0;
uint64_t lastTelemetryAt = 0;
uint64_t pendingTelemetryAttempt = 0;
#ifdef SPT_TELEMETRY_DIAGNOSTICS
uint64_t telemetryFirstPublishUs = 0;
uint32_t telemetryPublishAttempts = 0;
#endif
uint64_t stopBarrierSequence = 0;
uint64_t stopRequestedUs = 0;
uint64_t lastStopDiagnosticUs = 0;
uint64_t nextWifi = 0;
uint64_t nextMqtt = 0;
std::atomic<uint32_t> sampleGeneration{0};
std::atomic<bool> sampleTransportOnline{false};
std::atomic<uint64_t> telemetryPendingSinceUs{0};
uint32_t runningGeneration = 0;
uint32_t publishIntervalMs = 100;
char pendingTelemetryId[64] = {};
char pendingTelemetrySession[IdSize] = {};
bool referenceAvailable = false;
bool referenceCaptureActive = false;
bool referenceMode = false;
uint8_t pendingTelemetryCount = 0;
bool stopFlushSent = false;
bool stopFlushDone = false;
bool vibrationStopDone = true;
bool stopVibrationCommandSent = false;
bool pendingReminderEvent = false;
VibrationResult queuedReminderEvent = {};
bool diagnostic = true;
bool credentialsReady = false;
bool hadWifi = false;
bool stateDirty = true;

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

template <typename Json>
void envelope(Json &doc, uint64_t time) {
    doc["schema_version"] = 2;
    doc["device_id"] = DeviceId;
    doc["boot_id"] = bootId;
    doc["t_mono_us"] = time;
    doc["ts_unix_ms"] = nullptr;
#ifdef SPT_WOKWI_BUILD
    doc["simulated"] = true;
#endif
}

const StoredReference *activeReference() {
    if (personalSessionReferenceActive && phase != Phase::Idle) return &personalSessionReference;
    return referenceAvailable ? &storedReference : nullptr;
}

bool activeReferenceMatches() {
    const StoredReference *reference = activeReference();
    return reference && (personalSessionReferenceActive || !diagnostic) &&
        !strcmp(reference->calibrationRev, CalibrationRev) && !strcmp(reference->geometryRev, geometryRev);
}

void revisions(JsonObject object) {
    object["config_rev"] = configRev;
    object["geometry_rev"] = geometryRev;
    object["calibration_rev"] = CalibrationRev;
    if (activeReference()) object["reference_rev"] = activeReference()->referenceRev;
    else object["reference_rev"] = nullptr;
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
    const size_t expectedSize = measureJson(doc);
    if (doc.overflowed() || expectedSize == 0 || expectedSize >= sizeof(mqttPayload)) {
        Serial.printf("MQTT payload too large for %s: %u bytes (capacity %u)\n",
            topic, static_cast<unsigned>(expectedSize), static_cast<unsigned>(sizeof(mqttPayload)));
        return false;
    }
    const size_t size = serializeJson(doc, mqttPayload, sizeof(mqttPayload));
    if (size != expectedSize) {
        Serial.printf("MQTT payload serialization truncated for %s: expected %u bytes, wrote %u\n",
            topic, static_cast<unsigned>(expectedSize), static_cast<unsigned>(size));
        return false;
    }
    return mqtt.publish(topic, reinterpret_cast<const uint8_t *>(mqttPayload), size, retained);
}

bool fresh(const SensorFrame &frame, uint64_t now) {
    return frame.sampleSeq && now >= frame.timeUs && now - frame.timeUs <= MaxSampleGapUs;
}

const char *captureStatusName(ReferenceCaptureStatus status) {
    switch (status) {
        case ReferenceCaptureStatus::Stabilizing: return "stabilizing";
        case ReferenceCaptureStatus::Unstable: return "unstable";
        case ReferenceCaptureStatus::Invalid: return "invalid";
        case ReferenceCaptureStatus::Ready: return "ready";
        default: return "waiting";
    }
}

void addReminderConfig(JsonObject object, const ReminderConfig &config) {
    object["enabled"] = config.enabled;
    object["trigger_deg"] = config.triggerDeg;
    object["release_deg"] = config.releaseDeg;
    object["hold_ms"] = config.holdMs;
    object["cooldown_ms"] = config.cooldownMs;
    object["pulse_ms"] = config.pulseMs;
}

bool readReminderConfig(const JsonDocument &doc, ReminderConfig &config) {
    config = reminderConfig;
    config.enabled = doc["enabled"].as<bool>();
    if (doc["trigger_deg"].is<float>()) config.triggerDeg = doc["trigger_deg"].as<float>();
    else if (!doc["trigger_deg"].isUnbound()) return false;
    if (doc["release_deg"].is<float>()) config.releaseDeg = doc["release_deg"].as<float>();
    else if (!doc["release_deg"].isUnbound()) return false;
    if (doc["hold_ms"].is<uint32_t>()) config.holdMs = doc["hold_ms"].as<uint32_t>();
    else if (!doc["hold_ms"].isUnbound()) return false;
    if (doc["cooldown_ms"].is<uint32_t>()) config.cooldownMs = doc["cooldown_ms"].as<uint32_t>();
    else if (!doc["cooldown_ms"].isUnbound()) return false;
    if (doc["pulse_ms"].is<uint32_t>()) config.pulseMs = doc["pulse_ms"].as<uint32_t>();
    else if (!doc["pulse_ms"].isUnbound()) return false;
    return validReminderConfig(config);
}

void addConfigSnapshot(JsonObject config) {
    revisions(config);
    config["diagnostic_only"] = diagnostic;
    config["mounting_confirmed"] = !diagnostic;
    config["reference_supported"] = SPT_REFERENCE_SUPPORTED && !diagnostic;
    config["personal_reference_supported"] = true;
    config["email_events_supported"] = SPT_REFERENCE_SUPPORTED && !diagnostic;
    config["vibration_supported"] = SPT_VIBRATION_ENABLED != 0;
    if (diagnostic || !HasMeasuredDistances) config["distances_mm"] = nullptr;
    else {
        JsonArray distances = config["distances_mm"].to<JsonArray>();
        for (float distance : DistancesMm) distances.add(distance);
    }
    JsonArray sensorMap = config["sensor_map"].to<JsonArray>();
    for (uint8_t channel : SensorChannels) sensorMap.add(channel);
    const StoredReference *active = activeReference();
    if (!active) {
        config["reference"] = nullptr;
        return;
    }
    JsonObject reference = config["reference"].to<JsonObject>();
    reference["reference_rev"] = active->referenceRev;
    if (personalSessionReferenceActive && phase != Phase::Idle) reference["source"] = "personal_calibration";
    JsonArray pitch = reference["pitch_deg"].to<JsonArray>();
    for (float value : active->pitch) pitch.add(value);
    JsonArray relative = reference["relative_deg"].to<JsonArray>();
    for (uint8_t i = 0; i < 3; ++i) {
        double delta = static_cast<double>(active->pitch[i]) - active->pitch[i + 1];
        if (delta >= 180) delta -= 360;
        if (delta < -180) delta += 360;
        relative.add(delta);
    }
    reference["posture"] = active->posture;
    reference["calibration_rev"] = active->calibrationRev;
    reference["geometry_rev"] = active->geometryRev;
    JsonObject calibration = reference["calibration"].to<JsonObject>();
    calibration["profile"] = "imu_pitch_v1";
    JsonArray offsets = calibration["pitch_offsets_deg"].to<JsonArray>();
    for (uint8_t i = 0; i < 4; ++i) offsets.add(0);
    JsonObject stability = reference["stability"].to<JsonObject>();
    stability["window_ms"] = ReferenceStableWindowUs / 1000;
    stability["max_spread_deg"] = ReferenceMaxSpreadDegrees;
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
    doc["reminder_enabled"] = reminderConfig.enabled;
    addReminderConfig(doc["reminder_config"].to<JsonObject>(), reminderConfig);

    JsonObject config = doc["config"].to<JsonObject>();
    addConfigSnapshot(config);
    doc["sensor_queue_drops"] = sensorQueueDropCount();
    doc["cluster_overflows"] = clusterOverflowCount();
    doc["cluster_gaps"] = clusterGapCount();
    doc["partial_cluster_drops"] = partialClusterDropCount();
    if (phase == Phase::Idle) {
        // Idle samples bypass the durable cluster ring; use the synchronized
        // sensor preview so dashboard and calibration still receive fresh data.
        SensorFrame idleFrame;
        portENTER_CRITICAL(&liveFrameMux);
        idleFrame = liveFrame;
        portEXIT_CRITICAL(&liveFrameMux);
        if (fresh(idleFrame, now)) {
            JsonObject sample = doc["idle_sample"].to<JsonObject>();
            sample["t_mono_us"] = idleFrame.timeUs;
            angles(sample, idleFrame);
        }
    }
    if (referenceCaptureActive && referenceCommand) {
        JsonObject capture = doc["reference_capture"].to<JsonObject>();
        capture["command_id"] = referenceCommand->id;
        capture["status"] = captureStatusName(referenceProgress.status);
        capture["stable_ms"] = referenceProgress.stableMs;
        capture["required_ms"] = ReferenceStableWindowUs / 1000;
    }
    if (publish(StateTopic, doc, true)) {
        stateDirty = false;
        lastStateAt = now;
    }
}

void publishLivePose(uint64_t now) {
    if (now - lastLiveAt < 50000) return;
    SensorFrame frame;
    portENTER_CRITICAL(&liveFrameMux);
    frame = liveFrame;
    portEXIT_CRITICAL(&liveFrameMux);
    if (!fresh(frame, now) || frame.sampleSeq == lastLiveSequence) return;
    JsonDocument doc;
    envelope(doc, frame.timeUs);
    doc["sample_seq"] = frame.sampleSeq;
    doc["state"] = phaseName(phase);
    if (phase == Phase::Idle) doc["session_id"] = nullptr;
    else doc["session_id"] = sessionId;
    doc["config_rev"] = configRev;
    doc["geometry_rev"] = geometryRev;
    doc["calibration_rev"] = CalibrationRev;
    angles(doc.as<JsonObject>(), frame);
    // Preview is QoS 0, never retained or retried: slow readers must see the latest sample.
    if (publish(LiveTopic, doc)) { lastLiveAt = now; lastLiveSequence = frame.sampleSeq; }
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
    if (command.includeConfig) addConfigSnapshot(doc["config"].to<JsonObject>());
    if (command.includeReminder) addReminderConfig(doc["reminder_config"].to<JsonObject>(), command.reminder);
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
#ifdef SPT_TELEMETRY_DIAGNOSTICS
    const uint64_t receivedUs = monoUs();
#endif
    JsonDocument doc;
    if (deserializeJson(doc, payload, length) || doc["schema_version"].as<JsonVariantConst>() != 2 ||
        doc["device_id"] != DeviceId || doc["boot_id"] != bootId || doc["status"] != "stored") return;
    if (pendingTelemetryCount && doc["session_id"] == pendingTelemetrySession && doc["message_id"] == pendingTelemetryId) {
        acknowledgeProcessedClusters(pendingTelemetryCount);
#ifdef SPT_TELEMETRY_DIAGNOSTICS
        if (telemetryPublishAttempts) {
            Serial.printf("[TELEMETRY_RECEIPT] {\"message_id\":\"%s\",\"receipt_us\":%llu,\"retry_attempts\":%lu}\n",
                pendingTelemetryId, static_cast<unsigned long long>(receivedUs - telemetryFirstPublishUs),
                static_cast<unsigned long>(telemetryPublishAttempts - 1));
        }
#endif
        pendingTelemetryCount = 0;
        telemetryPendingSinceUs.store(0);
        pendingTelemetryAttempt = 0;
        pendingTelemetryId[0] = '\0';
        stateDirty = true;
        return;
    }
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
    doc["metric"] = RmsReferenceDeviationMetric;
    doc["metric_version"] = RmsReferenceDeviationVersion;
    doc["valid_measurement_ms"] = measurement.validMs;
    doc["valid_metric_ms"] = measurement.validMetricMs;
    doc["invalid_ms"] = elapsed - measurement.validMs;
    doc["is_final"] = final;
    JsonArray histogram = doc["histogram_ms"].to<JsonArray>();
    for (uint8_t index = 0; index < 6; ++index) histogram.add(measurement.histogramMs[index]);
    if (referenceMode && measurement.validMetricMs > 0) {
        JsonObject stats = doc["deviation_stats"].to<JsonObject>();
        stats["metric"] = RmsReferenceDeviationMetric;
        stats["metric_version"] = RmsReferenceDeviationVersion;
        stats["reference_rev"] = activeReference()->referenceRev;
        stats["threshold_deg"] = measurement.thresholdDeg;
        stats["above_threshold_ms"] = measurement.aboveThresholdMs;
        stats["posture_event_count"] = measurement.postureEventCount;
    }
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

void queuePendingEmailEvent() {
    if (!pendingEmailEvent.qualifiedUs) xQueueReceive(processingQueues.emailAlerts, &pendingEmailEvent, 0);
    if (!pendingEmailEvent.qualifiedUs || outboxFree() <= 1) return;
    JsonDocument doc;
    envelope(doc, monoUs());
    char eventId[40];
    snprintf(eventId, sizeof(eventId), "email_%llu", static_cast<unsigned long long>(pendingEmailEvent.startedUs));
    doc["event_id"] = eventId;
    doc["event_seq"] = 1;
    doc["type"] = "prolonged";
    doc["metric"] = RmsReferenceDeviationMetric;
    doc["metric_version"] = RmsReferenceDeviationVersion;
    doc["started_at_mono_us"] = pendingEmailEvent.startedUs;
    doc["ended_at_mono_us"] = pendingEmailEvent.qualifiedUs;
    doc["ended_reason"] = "hold_met";
    doc["duration_ms"] = (pendingEmailEvent.qualifiedUs - pendingEmailEvent.startedUs) / 1000;
    doc["peak_deg"] = pendingEmailEvent.peakDeg;
    doc["vibrated"] = false;
    doc["notification_requested"] = true;
    doc["origin"] = "automatic";
    doc["reference_rev"] = activeReference()->referenceRev;
    doc["threshold_deg"] = emailThresholdDeg;
    if (enqueue(EventTopic, doc)) pendingEmailEvent = {};
}

bool enqueueReminderEvent(const VibrationResult &result) {
    if ((phase != Phase::Running && phase != Phase::Stopping) || !*sessionId) return true;
    JsonDocument doc;
    envelope(doc, result.endedAtUs);
    char eventId[64];
    snprintf(eventId, sizeof(eventId), "rem_%s_%llu", bootId,
        static_cast<unsigned long long>(++reminderEventSeq));
    doc["event_id"] = eventId;
    doc["event_seq"] = 1;
    doc["type"] = "reminder";
    doc["metric"] = RmsReferenceDeviationMetric;
    doc["metric_version"] = RmsReferenceDeviationVersion;
    doc["started_at_mono_us"] = result.startedAtUs;
    doc["ended_at_mono_us"] = result.endedAtUs;
    doc["duration_ms"] = result.durationMs;
    doc["peak_deg"] = result.peakDeg;
    doc["vibrated"] = true;
    doc["vibrated_at_mono_us"] = result.startedAtUs;
    doc["notification_requested"] = false;
    doc["origin"] = "automatic";
    doc["reference_rev"] = activeReference()->referenceRev;
    doc["threshold_deg"] = result.thresholdDeg;
    if (!enqueue(EventTopic, doc)) return false;
    return true;
}

void ensureVibrationStopCommand() {
    if (!stopCommand || stopVibrationCommandSent) return;
    VibrationCommand stop = {};
    stop.type = VibrationCommandType::Stop;
    strcpy(stop.commandId, stopCommand->id);
    stopVibrationCommandSent = xQueueSend(processingQueues.vibration.commands, &stop, 0) == pdTRUE;
}

void telemetryFrame(JsonObject doc, const SensorCluster &cluster, uint64_t sequence) {
    envelope(doc, cluster.timeUs);
    doc["session_id"] = pendingTelemetrySession;
    char frameId[64];
    snprintf(frameId, sizeof(frameId), "cl_%s_%llu", bootId, static_cast<unsigned long long>(cluster.sampleSeq));
    doc["message_id"] = String(frameId);
    doc["sample_seq"] = cluster.sampleSeq;
    doc["sample_seq_first"] = cluster.firstSampleSeq;
    doc["telemetry_seq"] = sequence;
    doc["cluster_start_mono_us"] = cluster.startUs;
    doc["cluster_end_mono_us"] = cluster.timeUs;
    doc["sample_count"] = cluster.sampleCount;
    doc["sample_gap_before"] = cluster.gapBefore;
    doc["delivery_mode"] = cluster.capturedOffline ? "offline_cache" : "live";
    doc["captured_at_mono_us"] = cluster.timeUs;
    JsonArray validCounts = doc["sensor_valid_count"].to<JsonArray>();
    for (uint8_t count : cluster.validCount) validCounts.add(count);
    revisions(doc);
    angles(doc, cluster);
    SpineCurve curve;
    const bool measurementValid = hasCompleteMeasurement(cluster);
    const bool curveValid = !diagnostic && HasMeasuredDistances && buildSpineCurve(cluster, DistancesMm, curve);
    doc["curve_valid"] = curveValid;
    doc["measurement_valid"] = measurementValid;
    doc["metric_valid"] = cluster.metricValid && measurementValid;
    if (cluster.metricValid && measurementValid) {
        JsonObject deviation = doc["deviation"].to<JsonObject>();
        deviation["metric"] = RmsReferenceDeviationMetric;
        deviation["metric_version"] = RmsReferenceDeviationVersion;
        deviation["value_deg"] = cluster.deviation;
    } else doc["deviation"] = nullptr;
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
}

void sendTelemetry(uint64_t now) {
    if (!pendingTelemetryCount || !mqtt.connected()) return;
    if (pendingTelemetryAttempt) {
        if (!clusterRetryDue(now, pendingTelemetryAttempt)) return;
    } else if (phase != Phase::Stopping && !firstClusterPublishDue(now, lastTelemetryAt, publishIntervalMs)) return;
    pendingTelemetryAttempt = now;
    JsonDocument batch;
    envelope(batch, pendingTelemetryClusters[pendingTelemetryCount - 1].timeUs);
    batch["session_id"] = pendingTelemetrySession;
    batch["message_id"] = pendingTelemetryId;
    JsonArray frames = batch["frames"].to<JsonArray>();
    for (uint8_t offset = 0; offset < pendingTelemetryCount; ++offset) {
        telemetryFrame(frames.add<JsonObject>(), pendingTelemetryClusters[offset], pendingTelemetrySeq + offset);
    }
#ifdef SPT_TELEMETRY_DIAGNOSTICS
    if (!telemetryPublishAttempts) telemetryFirstPublishUs = monoUs();
    ++telemetryPublishAttempts;
#endif
    const bool sent = publish(DataTopic, batch);
    if (sent) lastTelemetryAt = now;
#ifdef SPT_TELEMETRY_DIAGNOSTICS
    Serial.printf("[TELEMETRY_SEND] {\"message_id\":\"%s\",\"attempt\":%lu,\"sent\":%s}\n",
        pendingTelemetryId, static_cast<unsigned long>(telemetryPublishAttempts), sent ? "true" : "false");
#endif
}

void executeCommand(CommandRecord &command, const JsonDocument &doc, uint64_t now) {
    if (now > command.deadline) return acknowledge(command, "rejected", "COMMAND_EXPIRED");
    if (doc["expected_config_rev"] != configRev) return acknowledge(command, "rejected", "CONFIG_MISMATCH");
    if (phase == Phase::Preflight) return acknowledge(command, "rejected", "COMMAND_PENDING");
    if (referenceCommand && &command != referenceCommand) return acknowledge(command, "rejected", "COMMAND_PENDING");
    const char *kind = doc["command"] | "";
    if (!strcmp(kind, "START")) {
        if (phase != Phase::Idle || !*command.session || !strcmp(command.session, lastClosedSession))
            return acknowledge(command, "rejected", "SESSION_CONFLICT");
        const char *mode = doc["mode"] | "";
        if (strcmp(mode, "measurement_only") && strcmp(mode, "reference"))
            return acknowledge(command, "rejected", "INVALID_COMMAND");
        StoredReference personal = {};
        const JsonVariantConst personalInput = doc["personal_reference"];
        const bool usePersonal = !personalInput.isNull();
        if (usePersonal) {
            const char *revision = personalInput["reference_rev"] | "";
            if (strcmp(mode, "reference") || !identifier(revision) ||
                strcmp(personalInput["calibration_rev"] | "", CalibrationRev) ||
                strcmp(personalInput["geometry_rev"] | "", geometryRev) ||
                strcmp(personalInput["posture"] | "", "seated") ||
                strcmp(personalInput["source"] | "", "personal_calibration"))
                return acknowledge(command, "rejected", "REFERENCE_STALE");
            const JsonArrayConst pitch = personalInput["pitch_deg"].as<JsonArrayConst>();
            if (pitch.size() != 4) return acknowledge(command, "rejected", "INVALID_COMMAND");
            for (uint8_t index = 0; index < 4; ++index) {
                if (!pitch[index].is<float>()) return acknowledge(command, "rejected", "INVALID_COMMAND");
                const float value = pitch[index].as<float>();
                if (!isfinite(value) || value < -180 || value >= 180) return acknowledge(command, "rejected", "INVALID_COMMAND");
                personal.pitch[index] = value;
            }
            strcpy(personal.referenceRev, revision);
            strcpy(personal.calibrationRev, CalibrationRev);
            strcpy(personal.geometryRev, geometryRev);
            strcpy(personal.posture, "seated");
        }
        if (!strcmp(mode, "reference") && !usePersonal && (!referenceAvailable || diagnostic ||
            strcmp(storedReference.calibrationRev, CalibrationRev) || strcmp(storedReference.geometryRev, geometryRev)))
            return acknowledge(command, "rejected", "REFERENCE_REQUIRED");
        if (pendingTelemetryCount || !outboxFree()) return acknowledge(command, "rejected", "OUTBOX_FULL");
        const uint32_t timeout = doc["preflight_timeout_ms"] | 5000u;
        if (timeout < 250 || timeout > 5000) return acknowledge(command, "rejected", "INVALID_COMMAND");
        const JsonVariantConst email = doc["email_alert"];
        const uint16_t threshold = email["threshold_deg"] | uint16_t(0);
        const uint32_t hold = email["hold_seconds"] | 0u;
        if (!email.isNull() && (strcmp(mode, "reference") || threshold < 1 || threshold > 90 || hold < 30 || hold > 3600))
            return acknowledge(command, "rejected", "INVALID_COMMAND");

        strcpy(sessionId, command.session);
        personalSessionReference = personal;
        personalSessionReferenceActive = usePersonal;
        referenceMode = !strcmp(mode, "reference");
        emailThresholdDeg = threshold;
        emailHoldSeconds = hold;
        commandAt = now;
        preflightEnd = min(command.deadline, now + uint64_t(timeout) * 1000);
        stableSince = 0;
        stableLastTime = 0;
        stableLastSeq = 0;
        preflightCommand = &command;
        setPreflightClusterCollection(true);
        phase = Phase::Preflight;
        stateDirty = true;
        acknowledge(command, "accepted");
    } else if (!strcmp(kind, "STOP")) {
        if (phase != Phase::Running || strcmp(command.session, sessionId))
            return acknowledge(command, "rejected", "SESSION_MISMATCH");
        setPreflightClusterCollection(false);
        phase = Phase::Stopping;
        stopRequestedUs = now;
        sampleGeneration.store(0);
        ProcessingControl stopMetric = {};
        stopMetric.type = ProcessingControlType::StopSessionMetric;
        xQueueSendToFront(processingQueues.controls, &stopMetric, 0);
        requestVibrationStop(processingQueues.vibration);
        stopCommand = &command;
        vibrationStopDone = false;
        stopVibrationCommandSent = false;
        ensureVibrationStopCommand();
        stopBarrierSequence = latestSensorSequence();
        stopFlushSent = false;
        stopFlushDone = false;
        stateDirty = true;
        acknowledge(command, "accepted");
    } else if (!strcmp(kind, "CONFIG")) {
        const uint32_t interval = doc["publish_interval_ms"] | 0u;
        if (!doc["publish_interval_ms"].is<uint32_t>() || interval < 50 || interval > 5000)
            return acknowledge(command, "rejected", "INVALID_CONFIG");
        publishIntervalMs = interval;
        acknowledge(command, "applied");
    } else if (!strcmp(kind, "SET_REFERENCE")) {
        if (!SPT_REFERENCE_SUPPORTED) return acknowledge(command, "rejected", "FEATURE_UNAVAILABLE");
        const char *revision = doc["reference_rev"] | "";
        const char *posture = doc["posture"] | "";
        if (phase != Phase::Idle) return acknowledge(command, "rejected", "SESSION_LOCKED");
        if (diagnostic) return acknowledge(command, "rejected", "MOUNTING_NOT_CONFIRMED");
        if (!identifier(revision) || strcmp(doc["capture"] | "", "current_stable") ||
            (strcmp(posture, "seated") && strcmp(posture, "standing")))
            return acknowledge(command, "rejected", "INVALID_COMMAND");
        ProcessingControl control = {};
        control.type = ProcessingControlType::StartReferenceCapture;
        strcpy(control.commandId, command.id);
        strcpy(control.referenceRev, revision);
        strcpy(control.posture, posture);
        control.startedAtUs = now;
        if (xQueueSend(processingQueues.controls, &control, 0) != pdTRUE)
            return acknowledge(command, "rejected", "PROCESSOR_BUSY");
        referenceProgress = {};
        referenceCommand = &command;
        referenceCaptureActive = true;
        stateDirty = true;
        acknowledge(command, "accepted");
    } else if (!strcmp(kind, "SET_REMINDER")) {
#if !SPT_VIBRATION_ENABLED
        acknowledge(command, "rejected", "FEATURE_UNAVAILABLE");
#else
        if (!doc["enabled"].is<bool>()) return acknowledge(command, "rejected", "INVALID_COMMAND");
        ReminderConfig next = {};
        if (!readReminderConfig(doc, next)) return acknowledge(command, "rejected", "INVALID_CONFIG");
        if (next.enabled && !activeReferenceMatches())
            return acknowledge(command, "rejected", "REFERENCE_REQUIRED");
        if (actuatorCommand) return acknowledge(command, "rejected", "COMMAND_PENDING");
        VibrationCommand request = {};
        request.type = VibrationCommandType::Configure;
        strcpy(request.commandId, command.id);
        request.config = next;
        if (xQueueSend(processingQueues.vibration.commands, &request, 0) != pdTRUE)
            return acknowledge(command, "rejected", "VIBRATION_BUSY");
        actuatorCommand = &command;
        acknowledge(command, "accepted");
#endif
    } else if (!strcmp(kind, "TEST_VIBRATION")) {
#if !SPT_VIBRATION_ENABLED
        acknowledge(command, "rejected", "FEATURE_UNAVAILABLE");
#else
        const uint32_t durationMs = doc["duration_ms"] | 0u;
        if (!doc["duration_ms"].is<uint32_t>() || durationMs < MinTestPulseMs || durationMs > MaxTestPulseMs)
            return acknowledge(command, "rejected", "INVALID_COMMAND");
        if (actuatorCommand) return acknowledge(command, "rejected", "COMMAND_PENDING");
        VibrationCommand request = {};
        request.type = VibrationCommandType::TestPulse;
        strcpy(request.commandId, command.id);
        request.durationMs = durationMs;
        if (xQueueSend(processingQueues.vibration.commands, &request, 0) != pdTRUE)
            return acknowledge(command, "rejected", "VIBRATION_BUSY");
        actuatorCommand = &command;
        acknowledge(command, "accepted");
#endif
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
        if (&record == preflightCommand || &record == referenceCommand || &record == stopCommand) continue;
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
    snprintf(available->kind, sizeof(available->kind), "%s", doc["command"] | "");
    strcpy(available->request, pendingCommand);
    available->deadline = doc["not_after_mono_us"].as<uint64_t>();
    executeCommand(*available, doc, now);
}

uint32_t referenceConfigHash(const char *referenceRev) {
    uint32_t hash = 2166136261u;
    const char *values[] = {referenceRev, CalibrationRev, geometryRev};
    for (const char *value : values) {
        for (const char *cursor = value; *cursor; ++cursor) hash = (hash ^ static_cast<uint8_t>(*cursor)) * 16777619u;
    }
    return hash;
}

void processProcessingResults() {
    ProcessingResult result;
    while (xQueueReceive(processingQueues.results, &result, 0) == pdTRUE) {
        if (result.type == ProcessingResultType::SessionFlushed) {
            if (stopCommand && result.barrierSequence == stopBarrierSequence) {
                stopFlushDone = true;
                stateDirty = true;
            }
            continue;
        }
        if (!referenceCaptureActive || !referenceCommand || strcmp(result.commandId, referenceCommand->id)) continue;
        if (result.status != ReferenceCaptureStatus::Ready) {
            referenceProgress = result;
            stateDirty = true;
            continue;
        }
        if (monoUs() > referenceCommand->deadline) {
            ProcessingControl cancel = {};
            cancel.type = ProcessingControlType::CancelReferenceCapture;
            strcpy(cancel.commandId, referenceCommand->id);
            xQueueSend(processingQueues.controls, &cancel, 0);
            referenceCaptureActive = false;
            referenceCommand->includeConfig = false;
            acknowledge(*referenceCommand, "rejected", "COMMAND_EXPIRED");
            referenceCommand = nullptr;
            stateDirty = true;
            continue;
        }
        StoredReference next = {};
        next.magic = StoredReferenceMagic;
        next.version = StoredReferenceVersion;
        strcpy(next.referenceRev, result.referenceRev);
        strcpy(next.posture, result.posture);
        strcpy(next.calibrationRev, CalibrationRev);
        strcpy(next.geometryRev, geometryRev);
        memcpy(next.pitch, result.pitch, sizeof(next.pitch));
        next.capturedAtUs = result.endUs;
        snprintf(next.configRev, sizeof(next.configRev), "cfg_ref_%08lx",
            static_cast<unsigned long>(referenceConfigHash(next.referenceRev)));
        if (!saveReference(next)) {
            referenceCaptureActive = false;
            acknowledge(*referenceCommand, "rejected", "REFERENCE_STORAGE_FAILED");
            referenceCommand = nullptr;
            stateDirty = true;
            continue;
        }
        storedReference = next;
        referenceAvailable = true;
        strcpy(configRev, storedReference.configRev);
        referenceCaptureActive = false;
        referenceCommand->includeConfig = true;
        acknowledge(*referenceCommand, "applied");
        referenceCommand = nullptr;
        stateDirty = true;
    }
}

void processVibrationResults() {
    if (pendingReminderEvent) {
        if (!enqueueReminderEvent(queuedReminderEvent)) return;
        pendingReminderEvent = false;
        queuedReminderEvent = {};
    }

    VibrationResult result = {};
    while (xQueueReceive(processingQueues.vibration.results, &result, 0) == pdTRUE) {
        if (result.type == VibrationResultType::AutomaticReminderEnded) {
            if (!enqueueReminderEvent(result)) {
                queuedReminderEvent = result;
                pendingReminderEvent = true;
                return;
            }
            continue;
        }
        if (result.type == VibrationResultType::Stopped) {
            if (stopCommand && !strcmp(result.commandId, stopCommand->id)) {
                vibrationStopDone = true;
                stateDirty = true;
            }
            continue;
        }
        if (!actuatorCommand || strcmp(result.commandId, actuatorCommand->id)) continue;
        CommandRecord *command = actuatorCommand;
        actuatorCommand = nullptr;
        if (result.type == VibrationResultType::Rejected) {
            acknowledge(*command, "rejected", *result.reason ? result.reason : "VIBRATION_FAILED");
            continue;
        }
        if (!strcmp(command->kind, "SET_REMINDER")) {
            reminderConfig = result.config;
            command->reminder = result.config;
            command->includeReminder = true;
        }
        acknowledge(*command, "applied");
        stateDirty = true;
    }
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
    network.setNoDelay(true);
    Serial.println("MQTT connected (v2)");
}
} // namespace

uint32_t currentSessionGeneration() { return sampleGeneration.load(); }
bool telemetryTransportOnline() {
    return !captureBuffered(sampleTransportOnline.load() && WiFi.status() == WL_CONNECTED,
        telemetryPendingSinceUs.load(), monoUs());
}
void noteLiveSensorFrame(const SensorFrame &frame) {
    portENTER_CRITICAL(&liveFrameMux);
    liveFrame = frame;
    portEXIT_CRITICAL(&liveFrameMux);
}

void setupMQTT(const ProcessingQueues &queues) {
    processingQueues = queues;
    reminderConfig = queues.vibration.initialConfig;
    diagnostic = !SPT_MOUNTING_CONFIRMED || !usesMultiplexer();
    uint32_t geometryHash = 2166136261u;
    for (uint8_t channel : SensorChannels) geometryHash = (geometryHash ^ channel) * 16777619u;
    if (!diagnostic && HasMeasuredDistances) {
        for (float distance : DistancesMm) {
            uint32_t bits;
            memcpy(&bits, &distance, sizeof(bits));
            geometryHash = (geometryHash ^ bits) * 16777619u;
        }
    } else {
        // Keep reference revisions distinct for diagnostic and equal-spacing layouts.
        const uint8_t layout = !diagnostic ? 9 : usesMultiplexer() ? 8 : DirectSensorIndex;
        geometryHash = (geometryHash ^ layout) * 16777619u;
    }
    snprintf(geometryRev, sizeof(geometryRev), "geometry_%08lx", static_cast<unsigned long>(geometryHash));
    snprintf(configRev, sizeof(configRev), "cfg_%s_%08lx", diagnostic ? "bench" : "mounted", static_cast<unsigned long>(geometryHash));
    referenceAvailable = false;
    if (SPT_REFERENCE_SUPPORTED && !diagnostic && loadReference(storedReference) && identifier(storedReference.referenceRev) &&
        identifier(storedReference.configRev) &&
        (!strcmp(storedReference.posture, "seated") || !strcmp(storedReference.posture, "standing")) &&
        !strcmp(storedReference.calibrationRev, CalibrationRev) &&
        !strcmp(storedReference.geometryRev, geometryRev)) {
        referenceAvailable = true;
        strcpy(configRev, storedReference.configRev);
    }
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
    if (!mqtt.setBufferSize(MqttPayloadSize + 96)) {
        credentialsReady = false;
        Serial.println("MQTT buffer allocation failed");
        return;
    }
    mqtt.setKeepAlive(15);
    mqtt.setSocketTimeout(2);
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false);
    WiFi.setAutoReconnect(true);
    WiFi.begin(SPT_WIFI_SSID, SPT_WIFI_PASSWORD);
    nextWifi = monoUs() + RetryUs;
}

bool handleSensorCluster(const SensorCluster &cluster, SensorCluster &processed) {
    latestFrame = static_cast<const SensorFrame &>(cluster);
    const SensorFrame &frame = cluster;
    if (phase == Phase::Preflight) {
        const uint64_t now = monoUs();
        if (cluster.startUs < commandAt || now >= preflightEnd || !fresh(frame, now)) return false;
        const bool requireComplete = referenceMode || (!diagnostic && HasMeasuredDistances);
        const bool valid = requireComplete ? hasCompleteMeasurement(frame) : hasValidSensor(frame);
        if (!valid) {
            stableSince = 0;
            return false;
        }
        if (!stableSince || cluster.gapBefore || cluster.firstSampleSeq != stableLastSeq + 1 ||
            frame.timeUs - stableLastTime > MaxSampleGapUs) stableSince = cluster.startUs;
        stableLastSeq = frame.sampleSeq;
        stableLastTime = frame.timeUs;
        if (frame.timeUs - stableSince < PreflightStableUs) return false;
        measurement = {};
        measurement.startedUs = frame.timeUs;
        measurement.thresholdDeg = reminderConfig.triggerDeg;
        gapStartedUs = 0;
        lastSummaryAt = measurement.startedUs;
        telemetrySeq = 0;
        lastTelemetryAt = 0;
        const uint32_t nextGeneration = runningGeneration + 1;
        ProcessingControl activate = {};
        activate.type = ProcessingControlType::SetSessionMetric;
        activate.sessionGeneration = nextGeneration;
        activate.metricEnabled = referenceMode && activeReferenceMatches();
        activate.emailThresholdDeg = emailThresholdDeg;
        activate.emailHoldSeconds = emailHoldSeconds;
        if (activate.metricEnabled) memcpy(activate.referencePitch, activeReference()->pitch, sizeof(activate.referencePitch));
        if (xQueueSend(processingQueues.controls, &activate, 0) != pdTRUE) {
            setPreflightClusterCollection(false);
            phase = Phase::Idle;
            *sessionId = '\0';
            sampleGeneration.store(0);
            stateDirty = true;
            acknowledge(*preflightCommand, "rejected", "PROCESSOR_BUSY");
            preflightCommand = nullptr;
            return false;
        }
        runningGeneration = nextGeneration;
        sampleGeneration.store(runningGeneration);
        setPreflightClusterCollection(false);
        phase = Phase::Running;
        stateDirty = true;
        acknowledge(*preflightCommand, "applied", nullptr, measurement.startedUs);
        preflightCommand = nullptr;
    }
    if ((phase != Phase::Running && phase != Phase::Stopping) || frame.sessionGeneration != runningGeneration) return false;
    processed = cluster;
    processed.metricValid = referenceMode && activeReferenceMatches() && hasCompleteMeasurement(processed);
    if (processed.metricValid) {
        processed.metricValid = calculateRmsReferenceDeviation(processed, activeReference()->pitch, processed.deviation);
    }
    if (!processed.metricValid) processed.deviation = NAN;
    if (cluster.metricValid != processed.metricValid ||
        (processed.metricValid && fabs(cluster.deviation - processed.deviation) > 0.05f)) {
        Serial.println("Processor metric disagrees with active session reference");
    }
    const uint64_t previousUs = measurement.previousUs;
    const bool previousComplete = measurement.previousComplete;
    bool newGap = false;
    if (!measurement.record(processed, newGap)) return false;
    if (newGap || !measurement.previousComplete) {
        if (!gapStartedUs) gapStartedUs = previousUs ? previousUs : measurement.startedUs;
    } else if (previousComplete) closeGap(previousUs, "recovered");
    processed.gapBefore = processed.gapBefore || newGap;
    return true;
}

void collectTelemetry(uint64_t now) {
    if (pendingTelemetryCount) return;
    SensorCluster cluster;
    if (!peekProcessedCluster(cluster)) return;
    SensorCluster tail;
    if (phase == Phase::Running && cluster.sessionGeneration == runningGeneration &&
        !peekProcessedCluster(tail, TelemetryBatchMax - 1) &&
        (now < cluster.timeUs || now - cluster.timeUs < TelemetryBatchWaitUs)) return;

    while (pendingTelemetryCount < TelemetryBatchMax && peekProcessedCluster(cluster, pendingTelemetryCount)) {
        if (!handleSensorCluster(cluster, pendingTelemetryClusters[pendingTelemetryCount])) {
            if (!pendingTelemetryCount) acknowledgeProcessedClusters();
            break;
        }
        ++pendingTelemetryCount;
    }
    if (!pendingTelemetryCount) return;
    snprintf(pendingTelemetryId, sizeof(pendingTelemetryId), "batch_%s_%llu", bootId,
        static_cast<unsigned long long>(pendingTelemetryClusters[0].sampleSeq));
    strcpy(pendingTelemetrySession, sessionId);
    pendingTelemetrySeq = telemetrySeq + 1;
    telemetrySeq += pendingTelemetryCount;
    telemetryPendingSinceUs.store(now);
    pendingTelemetryAttempt = 0;
#ifdef SPT_TELEMETRY_DIAGNOSTICS
    telemetryPublishAttempts = 0;
#endif
}

void finishStop() {
    if (phase != Phase::Stopping || !stopCommand || !stopFlushDone || pendingTelemetryCount ||
        pendingReminderEvent || pendingEmailEvent.qualifiedUs || uxQueueMessagesWaiting(processingQueues.emailAlerts) ||
        !vibrationStopDone || !processedClustersEmpty()) return;
    const uint64_t end = max(stopRequestedUs, measurement.previousUs);
    if (!gapStartedUs && (!measurement.previousComplete || end - measurement.previousUs > MaxSampleGapUs))
        gapStartedUs = measurement.previousUs ? measurement.previousUs : measurement.startedUs;
    closeGap(end, "session_stop");
    summary(end, true);
    strcpy(lastClosedSession, sessionId);
    *sessionId = '\0';
    phase = Phase::Idle;
    referenceMode = false;
    stateDirty = true;
    acknowledge(*stopCommand, "applied");
    stopCommand = nullptr;
}

void loopMQTT() {
    if (!mqtt.connected() || WiFi.status() != WL_CONNECTED) sampleTransportOnline.store(false);
    connectMQTT(monoUs());
    if (mqtt.connected()) mqtt.loop();
    sampleTransportOnline.store(mqtt.connected() && WiFi.status() == WL_CONNECTED);
    processProcessingResults();
    processVibrationResults();
    uint64_t now = monoUs();
    if (*pendingCommand) {
        processCommand(now);
        *pendingCommand = '\0';
        now = monoUs();
    }
    if (phase == Phase::Preflight && now >= preflightEnd) {
        setPreflightClusterCollection(false);
        phase = Phase::Idle;
        *sessionId = '\0';
        stateDirty = true;
        acknowledge(*preflightCommand, "rejected", "SENSOR_INVALID");
        preflightCommand = nullptr;
    }
    if (referenceCaptureActive && referenceCommand && now >= referenceCommand->deadline) {
        ProcessingControl cancel = {};
        cancel.type = ProcessingControlType::CancelReferenceCapture;
        strcpy(cancel.commandId, referenceCommand->id);
        xQueueSend(processingQueues.controls, &cancel, 0);
        referenceCaptureActive = false;
        acknowledge(*referenceCommand, "rejected", "COMMAND_EXPIRED");
        referenceCommand = nullptr;
        stateDirty = true;
    }
    if (phase == Phase::Stopping && stopCommand && !stopFlushSent &&
        processedSensorSequence() >= stopBarrierSequence) {
        ProcessingControl flush = {};
        flush.type = ProcessingControlType::FlushSession;
        flush.barrierSequence = stopBarrierSequence;
        stopFlushSent = xQueueSend(processingQueues.controls, &flush, 0) == pdTRUE;
    }
    if (phase == Phase::Stopping) ensureVibrationStopCommand();
    if (phase == Phase::Stopping && now - lastStopDiagnosticUs >= 5000000) {
        lastStopDiagnosticUs = now;
        Serial.printf("[STOPPING] flush_sent=%d flush_done=%d processed_seq=%llu barrier_seq=%llu telemetry_pending=%u reminder_pending=%d email_pending=%d email_queue=%u vibration_done=%d clusters_empty=%d mqtt=%d\n",
            stopFlushSent, stopFlushDone, static_cast<unsigned long long>(processedSensorSequence()),
            static_cast<unsigned long long>(stopBarrierSequence), pendingTelemetryCount, pendingReminderEvent,
            pendingEmailEvent.qualifiedUs != 0, static_cast<unsigned>(uxQueueMessagesWaiting(processingQueues.emailAlerts)),
            vibrationStopDone, processedClustersEmpty(), mqtt.connected());
    }
    collectTelemetry(now);
    queuePendingEmailEvent();
    finishStop();
    if (phase == Phase::Running && measurement.previousUs >= lastSummaryAt + 5000000)
        summary(measurement.previousUs, false);
    if (!mqtt.connected()) return;
    if (stateDirty || now - lastStateAt >= HeartbeatUs) publishState(now);
    publishLivePose(now);
    if (pendingTelemetryCount) sendTelemetry(now);
    sendOutbox(now);
}
