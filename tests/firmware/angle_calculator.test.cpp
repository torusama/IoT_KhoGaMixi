#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>
#include "angle_calculator.h"
#include "cluster_processor.h"
#include "cluster_ring.h"
#include "email_alert.h"
#include "measurement.h"
#include "reference_capture.h"
#include "zero_sample_recovery.h"

void runVibrationControllerTests();
void runReferenceDeviationTests();

static void checkEmailAlertEpisode() {
    EmailAlertEpisode episode;
    ProlongedDeviationEvent event;
    episode.startSession(15, 30);
    auto update = [&](uint64_t i, bool valid = true, float deviation = 15) {
        SensorCluster cluster = {};
        cluster.startUs = 1000000 + i * 100000;
        cluster.timeUs = cluster.startUs + 80000;
        cluster.firstSampleSeq = i * 5 + 1;
        cluster.sampleSeq = cluster.firstSampleSeq + 4;
        cluster.metricValid = valid;
        cluster.deviation = deviation;
        return episode.update(cluster, event);
    };
    for (uint64_t i = 0; i < 150; ++i) assert(!update(i));
    // Missing cluster 150 restarts the hold.
    for (uint64_t i = 151; i < 451; ++i) assert(!update(i));
    assert(update(451, true, 22));
    assert(event.startedUs == 16100000 && event.qualifiedUs == 46180000 && event.peakDeg == 22);
    assert(!update(452));
    assert(!update(453, true, 14));
    for (uint64_t i = 454; i < 754; ++i) assert(!update(i));
    assert(!update(754, false));
    assert(!update(755));
    for (uint64_t i = 756; i < 1055; ++i) assert(!update(i));
    assert(update(1055));
    episode.startSession(0, 0);
    assert(!update(1056));
    std::puts("PASS: email hold restarts on gaps or invalid samples and emits once per episode");
}

static uint32_t testClockMicroseconds = 1000000;
uint32_t micros() { return testClockMicroseconds; }

static MPUData readingAtAngle(float pitchDegrees, uint32_t timestamp) {
    const float pitchRadians = pitchDegrees * 3.14159265358979323846f / 180.0f;
    MPUData reading = {};
    reading.accelX = -std::sin(pitchRadians);
    reading.accelZ = std::cos(pitchRadians);
    reading.timestamp = timestamp;
    reading.valid = true;
    return reading;
}

static void expectNear(float actual, float expected) {
    assert(std::abs(actual - expected) < 0.0001f);
}

int main() {
    MPUData readings[4];
    ProcessedMPUData result = {};
    const float pitches[4] = {30, 20, 10, 0};
    resetAngleFilter();
    for (int sensorIndex = 0; sensorIndex < 4; sensorIndex++) {
        readings[sensorIndex] = readingAtAngle(pitches[sensorIndex], 1000000);
    }
    filterMPUData(readings, &result);
    for (int sensorIndex = 0; sensorIndex < 4; sensorIndex++) {
        assert(result.status[sensorIndex] == 1);
        expectNear(result.pitch[sensorIndex], pitches[sensorIndex]);
    }
    // Giữ đúng dữ liệu legacy hiện tại: góc dưới trừ góc trên.
    // Adapter F02.1 tự tính lại theo quy ước SPT, không dùng mảng relative này.
    for (float relativeAngle : result.relative) expectNear(relativeAngle, -10);
    assert(result.timestamp == testClockMicroseconds);
    std::puts("PASS: four sensors, accelerometer initialization, legacy relative convention");
    runReferenceDeviationTests();

    resetAngleFilter();
    for (auto &reading : readings) reading = readingAtAngle(-30, 1000000);
    filterMPUData(readings, &result);
    for (float pitch : result.pitch) expectNear(pitch, -30);
    std::puts("PASS: negative pitch direction");

    resetAngleFilter();
    for (auto &reading : readings) reading = readingAtAngle(10, 1000000);
    filterMPUData(readings, &result);
    for (auto &reading : readings) reading = readingAtAngle(20, 1020000);
    filterMPUData(readings, &result);
    const float expectedFilteredPitch = 10 + (1 - 0.5f / 0.52f) * 10;
    for (float pitch : result.pitch) expectNear(pitch, expectedFilteredPitch);
    std::puts("PASS: complementary filter with 20 ms sample interval");

    resetAngleFilter();
    for (auto &reading : readings) reading = readingAtAngle(10, 1000000);
    filterMPUData(readings, &result);
    for (auto &reading : readings) {
        reading = readingAtAngle(10, 1020000);
        reading.gyroY = 20; // Độ/giây: 20 * 0.02 = 0.4 độ tăng trước khi hiệu chỉnh.
    }
    filterMPUData(readings, &result);
    const float expectedGyroscopePitch = 10.4f + (1 - 0.5f / 0.52f) * (10 - 10.4f);
    for (float pitch : result.pitch) expectNear(pitch, expectedGyroscopePitch);
    std::puts("PASS: gyroscope angular velocity integrates in degrees per second");

    readings[1].valid = false;
    filterMPUData(readings, &result);
    assert(result.status[1] == 0);
    assert(std::isnan(result.pitch[1]));
    assert(std::isnan(result.relative[0]) && std::isnan(result.relative[1]));
    readings[1] = readingAtAngle(25, 1040000);
    filterMPUData(readings, &result);
    expectNear(result.pitch[1], 25);
    std::puts("PASS: missing sensor invalidates adjacent angles and resets its filter");

    readings[0].accelX = std::numeric_limits<float>::infinity();
    readings[2].accelZ = std::numeric_limits<float>::quiet_NaN();
    filterMPUData(readings, &result);
    assert(result.status[0] == 0 && result.status[2] == 0);
    std::puts("PASS: nonfinite raw readings rejected");

    resetAngleFilter();
    for (auto &reading : readings) reading = readingAtAngle(0, 1000000);
    readings[0].accelZ = 0.1f;
    readings[1].accelZ = 1.8f;
    filterMPUData(readings, &result);
    assert(result.status[0] == 0 && result.status[1] == 0);
    std::puts("PASS: acceleration magnitude gate");
    readings[0].accelZ = 0.45f;
    readings[1].accelZ = 1.55f;
    filterMPUData(readings, &result);
    assert(result.status[0] == 1 && result.status[1] == 1);
    readings[0].accelZ = readings[2].accelZ = 0.35f;
    readings[1].accelZ = readings[3].accelZ = 1.65f;
    filterMPUData(readings, &result);
    assert(result.status[0] == 1 && result.status[1] == 1);
    assert(result.status[2] == 0 && result.status[3] == 0);

    resetAngleFilter();
    for (auto &reading : readings) reading = readingAtAngle(10, UINT32_MAX - 9999);
    filterMPUData(readings, &result);
    for (auto &reading : readings) reading = readingAtAngle(20, 10000);
    filterMPUData(readings, &result);
    for (float pitch : result.pitch) expectNear(pitch, expectedFilteredPitch);
    std::puts("PASS: unsigned timestamp rollover preserves 20 ms interval");

    for (auto &reading : readings) reading = readingAtAngle(40, 1000000);
    filterMPUData(readings, &result);
    for (float pitch : result.pitch) expectNear(pitch, 40);
    filterMPUData(nullptr, &result);
    filterMPUData(readings, nullptr);
    std::puts("PASS: long gap resets prediction, null pointers are ignored");

    ZeroSampleRecovery recovery;
    for (int i = 0; i < 24; ++i) assert(!recovery.observe(true, i * 20));
    assert(!recovery.observe(false, 480));
    for (int i = 0; i < 24; ++i) assert(!recovery.observe(true, 500 + i * 20));
    assert(recovery.observe(true, 980));
    for (int i = 0; i < 100; ++i) assert(!recovery.observe(true, 1000 + i * 20));
    assert(recovery.observe(true, 5980));
    std::puts("PASS: repeated zero frames trigger bounded recovery, not isolated samples");

    SensorFrame frame{10000000, 1, {32, 22, 12, 5},
        {SensorQuality::Ok, SensorQuality::Ok, SensorQuality::Ok, SensorQuality::Ok}};
    assert(relativeDegrees(frame, 0) == 10 && relativeDegrees(frame, 2) == 7);
    SpineCurve curve;
    const float lengths[] = {61, 72, 83};
    assert(buildSpineCurve(frame, lengths, curve));
    // Cross-check against shared/geometry/spine2d.js for the same unequal lengths.
    assert(std::abs(curve.nodesMm[1][0] - 12.260552631278191) < 1e-8);
    assert(std::abs(curve.nodesMm[3][1] - 205.08629610825602) < 1e-8);
    assert(std::abs(curve.kappaPerMm[2] - 0.002861195495072671) < 1e-10);
    std::puts("PASS: v2 relative sign and geometry agree with shared core");

    MeasurementTime coverage;
    coverage.startedUs = frame.timeUs;
    bool gap = false;
    assert(coverage.record(frame, gap) && !gap);
    frame.timeUs += 21000;
    ++frame.sampleSeq;
    assert(coverage.record(frame, gap) && !gap && coverage.validMs == 21);
    frame.timeUs += 21000;
    frame.sampleSeq += 2;
    assert(coverage.record(frame, gap) && gap && coverage.validMs == 21);
    frame.timeUs += 21000;
    ++frame.sampleSeq;
    frame.quality[1] = SensorQuality::Missing;
    assert(coverage.record(frame, gap) && !gap && coverage.validMs == 21);
    assert(hasValidSensor(frame) && !hasCompleteMeasurement(frame));
    assert(std::isnan(relativeDegrees(frame, 0)) && !buildSpineCurve(frame, lengths, curve));
    assert(!coverage.record(frame, gap) && coverage.elapsedMs(frame.timeUs) == 63);
    std::puts("PASS: v2 counts complete sample intervals and preserves gaps");

    assert(!shouldQueueCluster(0, false));
    assert(shouldQueueCluster(0, true));
    assert(shouldQueueCluster(1, false));
    std::puts("PASS: only preflight and session clusters enter the receipt-backed queue");

    ClusterProcessor clusters;
    SensorCluster cluster;
    bool ready = false;
    for (uint64_t seq = 1; seq <= 5; ++seq) {
        SensorFrame sample = {};
        sample.timeUs = 20000000 + seq * 20000;
        sample.sampleSeq = seq;
        sample.quality[0] = sample.quality[1] = sample.quality[2] = sample.quality[3] = SensorQuality::Ok;
        sample.pitch[0] = seq % 2 ? 179 : -179;
        sample.pitch[1] = 20;
        sample.pitch[2] = 10;
        sample.pitch[3] = 0;
        ready = clusters.add(sample, cluster);
    }
    assert(ready && cluster.sampleCount == 5 && cluster.firstSampleSeq == 1 && cluster.sampleSeq == 5);
    assert(cluster.validCount[0] == 5 && cluster.quality[0] == SensorQuality::Ok);
    assert(std::abs(std::abs(cluster.pitch[0]) - 180) < 0.3);
    std::puts("PASS: cluster aggregation uses circular mean across the wrap boundary");

    ClusterProcessor invalidClusters;
    for (uint64_t seq = 1; seq <= 5; ++seq) {
        SensorFrame sample = {};
        sample.timeUs = 30000000 + seq * 20000;
        sample.sampleSeq = seq;
        sample.quality[0] = SensorQuality::Motion;
        sample.quality[1] = SensorQuality::ReadError;
        sample.quality[2] = SensorQuality::Stale;
        sample.quality[3] = SensorQuality::Missing;
        ready = invalidClusters.add(sample, cluster);
    }
    assert(ready && cluster.quality[0] == SensorQuality::Motion && cluster.quality[1] == SensorQuality::ReadError);
    assert(cluster.quality[2] == SensorQuality::Stale && cluster.quality[3] == SensorQuality::Missing);
    std::puts("PASS: clusters preserve invalid sensor reasons even when all samples fail");

    ClusterProcessor offlineClusters;
    for (uint64_t seq = 1; seq <= 5; ++seq) {
        SensorFrame sample = {};
        sample.timeUs = 40000000 + seq * 20000;
        sample.sampleSeq = seq;
        for (auto &quality : sample.quality) quality = SensorQuality::Ok;
        sample.capturedOffline = seq == 3;
        ready = offlineClusters.add(sample, cluster);
    }
    assert(ready && cluster.capturedOffline);
    for (uint64_t seq = 6; seq <= 10; ++seq) {
        SensorFrame sample = {};
        sample.timeUs = 40000000 + seq * 20000;
        sample.sampleSeq = seq;
        for (auto &quality : sample.quality) quality = SensorQuality::Ok;
        ready = offlineClusters.add(sample, cluster);
    }
    assert(ready && !cluster.capturedOffline);
    std::puts("PASS: offline capture propagates per cluster and clears for the next cluster");

    MeasurementTime metricCoverage;
    SensorCluster metricCluster = {};
    for (auto &quality : metricCluster.quality) quality = SensorQuality::Ok;
    metricCluster.startUs = metricCluster.timeUs = 25000000;
    metricCluster.firstSampleSeq = 1;
    metricCluster.sampleSeq = 5;
    metricCluster.metricValid = true;
    metricCluster.deviation = 12;
    metricCoverage.startedUs = metricCluster.timeUs;
    assert(metricCoverage.record(metricCluster, gap) && !gap);
    metricCluster.startUs += 100000;
    metricCluster.timeUs += 100000;
    metricCluster.firstSampleSeq = 6;
    metricCluster.sampleSeq = 10;
    metricCluster.deviation = 18;
    assert(metricCoverage.record(metricCluster, gap) && !gap);
    assert(metricCoverage.validMetricMs == 100 && metricCoverage.histogramMs[2] == 100);
    std::puts("PASS: valid metric duration and deviation histogram accumulate by cluster interval");

    const bool thresholdTestGaps[] = {false, false, true, false};
    for (const bool gapBefore : thresholdTestGaps) {
        metricCluster.startUs += 100000;
        metricCluster.timeUs += 100000;
        metricCluster.firstSampleSeq += 5;
        metricCluster.sampleSeq += 5;
        metricCluster.gapBefore = gapBefore;
        assert(metricCoverage.record(metricCluster, gap) && gap == gapBefore);
    }
    assert(metricCoverage.validMetricMs == 400 && metricCoverage.aboveThresholdMs == 300);
    assert(metricCoverage.postureEventCount == 2);
    std::puts("PASS: gaps split above-threshold episodes without adding missing time");

    clusters = ClusterProcessor();
    ready = false;
    for (uint64_t seq = 1; seq <= 8; ++seq) {
        if (seq == 3) continue;
        SensorFrame sample = {};
        sample.timeUs = 30000000 + seq * 20000;
        sample.sampleSeq = seq;
        for (auto &quality : sample.quality) quality = SensorQuality::Ok;
        for (float &pitch : sample.pitch) pitch = 10;
        ready = clusters.add(sample, cluster);
    }
    assert(ready && cluster.gapBefore && cluster.firstSampleSeq == 4 && cluster.sampleCount == 5);
    assert(clusters.gaps() == 1 && clusters.partialDrops() == 1);
    std::puts("PASS: sequence gaps discard partial clusters and mark the next committed cluster");

    ReferenceCapture reference;
    ReferenceCaptureProgress progress;
    float captured[4] = {};
    for (uint64_t seq = 0; seq <= 250; ++seq) {
        SensorFrame sample = {};
        sample.timeUs = 40000000 + seq * 20000;
        sample.sampleSeq = seq + 1;
        for (auto &quality : sample.quality) quality = SensorQuality::Ok;
        sample.pitch[0] = seq % 2 ? 179 : -179;
        sample.pitch[1] = 20;
        sample.pitch[2] = 10;
        sample.pitch[3] = 0;
        progress = reference.add(sample, 40000000, captured);
    }
    assert(progress.status == ReferenceCaptureStatus::Ready && progress.stableMs >= 5000);
    assert(std::abs(std::abs(captured[0]) - 180) < 0.3);
    std::puts("PASS: reference capture requires a stable five-second circular-mean window");

    reference.reset();
    SensorFrame valid = {};
    valid.timeUs = 50000000;
    valid.sampleSeq = 1;
    for (auto &quality : valid.quality) quality = SensorQuality::Ok;
    valid.pitch[0] = valid.pitch[1] = valid.pitch[2] = valid.pitch[3] = 0;
    progress = reference.add(valid, valid.timeUs, captured);
    valid.timeUs += 20000; valid.sampleSeq++;
    valid.quality[2] = SensorQuality::Missing;
    progress = reference.add(valid, valid.timeUs, captured);
    assert(progress.status == ReferenceCaptureStatus::Invalid && progress.stableMs == 0);
    std::puts("PASS: missing sensor resets reference stability");

    valid.quality[2] = SensorQuality::Ok;
    const uint64_t captureStarted = valid.timeUs;
    reference.add(valid, captureStarted, captured);
    valid.timeUs += 20000;
    ++valid.sampleSeq;
    valid.pitch[3] = 3;
    progress = reference.add(valid, captureStarted, captured);
    assert(progress.status == ReferenceCaptureStatus::Unstable && progress.stableMs == 0);
    valid.timeUs += 20000;
    ++valid.sampleSeq;
    progress = reference.add(valid, captureStarted, captured);
    assert(progress.status == ReferenceCaptureStatus::Stabilizing && progress.stableMs == 20);
    valid.timeUs += 20000;
    valid.sampleSeq += 2;
    progress = reference.add(valid, captureStarted, captured);
    assert(progress.status == ReferenceCaptureStatus::Unstable && progress.stableMs == 0);
    std::puts("PASS: motion and skipped frames restart reference stability");

    ClusterRing ring;
    for (uint32_t index = 0; index < ClusterRingCapacity; ++index) {
        SensorCluster item = {};
        item.sampleSeq = index + 1;
        assert(ring.push(item));
    }
    SensorCluster overflow = {};
    assert(!ring.push(overflow));
    SensorCluster first = {};
    SensorCluster repeated = {};
    assert(ring.peek(first) && ring.peek(repeated));
    assert(first.sampleSeq == 1 && repeated.sampleSeq == 1);
    assert(ring.acknowledge());
    SensorCluster second = {};
    assert(ring.peek(second) && second.sampleSeq == 2);
    assert(ring.peek(repeated, 9) && repeated.sampleSeq == 11);
    assert(ring.peek(second) && second.sampleSeq == 2);
    assert(!ring.acknowledge(ClusterRingCapacity));
    assert(ring.acknowledge(10));
    assert(ring.peek(second) && second.sampleSeq == 12);
    std::puts("PASS: 256-entry cluster ring retains individual and batched samples until receipt");
    runVibrationControllerTests();
    checkEmailAlertEpisode();
}
