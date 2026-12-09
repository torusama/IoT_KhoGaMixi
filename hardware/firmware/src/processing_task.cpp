#include "processing_task.h"

#include <Arduino.h>
#include <esp_timer.h>
#include <atomic>
#include <math.h>
#include <string.h>

#include "cluster_processor.h"
#include "cluster_ring.h"
#include "measurement.h"

namespace {
std::atomic<uint32_t> sensorDrops{0};
std::atomic<uint64_t> latestSequence{0};
std::atomic<uint64_t> processedSequence{0};
std::atomic<uint32_t> clusterOverflows{0};
std::atomic<uint32_t> droppedPartials{0};
std::atomic<uint32_t> clusterGaps{0};
ClusterRing committedClusters;

struct CaptureCommand {
    bool active = false;
    bool resultPending = false;
    ProcessingControl control = {};
    ProcessingResult result = {};
    ReferenceCapture capture;
    ReferenceCaptureStatus lastStatus = ReferenceCaptureStatus::Waiting;
    uint32_t lastStableMs = UINT32_MAX;
};

bool sameText(const char *left, const char *right) { return strcmp(left, right) == 0; }

void resetCapture(CaptureCommand &capture) {
    capture.active = false;
    capture.resultPending = false;
    capture.capture.reset();
    capture.lastStableMs = UINT32_MAX;
}

void processControl(const ProcessingControl &control, CaptureCommand &capture) {
    if (control.type == ProcessingControlType::CancelReferenceCapture) {
        if (capture.active && sameText(capture.control.commandId, control.commandId)) resetCapture(capture);
        return;
    }
    resetCapture(capture);
    capture.active = true;
    capture.control = control;
    capture.lastStatus = ReferenceCaptureStatus::Waiting;
}

void sendProgress(ProcessingQueues &queues, const CaptureCommand &capture, ReferenceCaptureProgress progress,
    const SensorFrame &frame, const float *pitch = nullptr) {
    ProcessingResult result = {};
    result.type = ProcessingResultType::ReferenceCapture;
    strcpy(result.commandId, capture.control.commandId);
    strcpy(result.referenceRev, capture.control.referenceRev);
    strcpy(result.posture, capture.control.posture);
    result.status = progress.status;
    result.stableMs = progress.stableMs;
    result.startUs = frame.timeUs >= progress.stableMs * 1000ULL ? frame.timeUs - progress.stableMs * 1000ULL : frame.timeUs;
    result.endUs = frame.timeUs;
    if (pitch) memcpy(result.pitch, pitch, sizeof(result.pitch));
    xQueueSend(queues.results, &result, 0);
}
}

void noteSensorQueueDrop() { ++sensorDrops; }
void noteSensorFrameProduced(uint64_t sampleSeq) { latestSequence.store(sampleSeq); }
uint32_t sensorQueueDropCount() { return sensorDrops.load(); }
uint64_t latestSensorSequence() { return latestSequence.load(); }
uint64_t processedSensorSequence() { return processedSequence.load(); }
uint32_t clusterOverflowCount() { return clusterOverflows.load(); }
uint32_t clusterGapCount() { return clusterGaps.load(); }
uint32_t partialClusterDropCount() { return droppedPartials.load(); }
bool peekProcessedCluster(SensorCluster &cluster, uint32_t offset) { return committedClusters.peek(cluster, offset); }
void acknowledgeProcessedClusters(uint32_t count) { committedClusters.acknowledge(count); }
bool processedClustersEmpty() { return committedClusters.empty(); }

void processingTask(void *argument) {
    ProcessingQueues queues = *static_cast<ProcessingQueues *>(argument);
    ClusterProcessor aggregator;
    CaptureCommand capture;
    EmailAlertEpisode emailEpisode;
    uint32_t metricGeneration = 0;
    bool metricEnabled = false;
    float referencePitch[4] = {};
    SensorFrame frame;
    bool gapAfterOverflow = false;
    while (true) {
        ProcessingControl control;
        while (xQueueReceive(queues.controls, &control, 0) == pdTRUE) {
            if (control.type == ProcessingControlType::FlushSession) {
                aggregator.discardPartial();
                metricGeneration = 0;
                metricEnabled = false;
                requestVibrationStop(queues.vibration);
                droppedPartials.store(aggregator.partialDrops());
                clusterGaps.store(aggregator.gaps());
                ProcessingResult result = {};
                result.type = ProcessingResultType::SessionFlushed;
                result.barrierSequence = control.barrierSequence;
                xQueueSend(queues.results, &result, pdMS_TO_TICKS(50));
            } else if (control.type == ProcessingControlType::SetSessionMetric) {
                requestVibrationStop(queues.vibration);
                metricGeneration = control.sessionGeneration;
                metricEnabled = control.metricEnabled;
                emailEpisode.startSession(control.emailThresholdDeg, control.emailHoldSeconds);
                memcpy(referencePitch, control.referencePitch, sizeof(referencePitch));
                if (metricEnabled) beginVibrationSession();
            } else if (control.type == ProcessingControlType::StopSessionMetric) {
                metricGeneration = 0;
                metricEnabled = false;
                requestVibrationStop(queues.vibration);
            } else processControl(control, capture);
        }

        if (xQueueReceive(queues.samples, &frame, pdMS_TO_TICKS(5)) != pdTRUE) continue;

        SensorCluster cluster;
        if (aggregator.add(frame, cluster)) {
            if (metricEnabled && cluster.sessionGeneration == metricGeneration) {
                cluster.metricValid = hasCompleteMeasurement(cluster);
                if (cluster.metricValid) {
                    double delta = static_cast<double>(cluster.pitch[0]) - referencePitch[0];
                    while (delta >= 180) delta -= 360;
                    while (delta < -180) delta += 360;
                    cluster.deviation = static_cast<float>(fabs(delta));
                }
                ReminderMetric metric = {};
                metric.timeUs = cluster.timeUs;
                metric.deviationDeg = cluster.deviation;
                metric.sessionActive = true;
                metric.metricValid = cluster.metricValid;
                metric.gap = cluster.gapBefore;
                submitReminderMetric(queues.vibration, metric);
                ProlongedDeviationEvent emailEvent;
                if (emailEpisode.update(cluster, emailEvent) && xQueueSend(queues.emailAlerts, &emailEvent, 0) != pdTRUE) {
                    Serial.println("Skipped prolonged email event: processing queue full");
                }
            }
            droppedPartials.store(aggregator.partialDrops());
            clusterGaps.store(aggregator.gaps());
            if (gapAfterOverflow) cluster.gapBefore = true;
            if (!committedClusters.push(cluster)) {
                ++clusterOverflows;
                gapAfterOverflow = true;
            } else {
                gapAfterOverflow = false;
            }
        }
        processedSequence.store(frame.sampleSeq);

        if (capture.resultPending) {
            if (xQueueSend(queues.results, &capture.result, 0) == pdTRUE) resetCapture(capture);
            continue;
        }
        if (!capture.active) continue;
        float pitch[4] = {};
        ReferenceCaptureProgress progress = capture.capture.add(frame, capture.control.startedAtUs, pitch);
        const bool progressDue = progress.status != capture.lastStatus ||
            capture.lastStableMs == UINT32_MAX || progress.stableMs >= capture.lastStableMs + 250;
        if (progress.status != ReferenceCaptureStatus::Ready && progressDue) {
            sendProgress(queues, capture, progress, frame, progress.status == ReferenceCaptureStatus::Ready ? pitch : nullptr);
            capture.lastStatus = progress.status;
            capture.lastStableMs = progress.stableMs;
        }
        if (progress.status == ReferenceCaptureStatus::Ready) {
            ProcessingResult result = {};
            result.type = ProcessingResultType::ReferenceCapture;
            strcpy(result.commandId, capture.control.commandId);
            strcpy(result.referenceRev, capture.control.referenceRev);
            strcpy(result.posture, capture.control.posture);
            result.status = progress.status;
            result.stableMs = progress.stableMs;
            result.startUs = frame.timeUs - ReferenceStableWindowUs;
            result.endUs = frame.timeUs;
            memcpy(result.pitch, pitch, sizeof(result.pitch));
            capture.result = result;
            capture.resultPending = true;
        }
        if (capture.resultPending && xQueueSend(queues.results, &capture.result, 0) == pdTRUE) resetCapture(capture);
    }
}
