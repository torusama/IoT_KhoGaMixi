#include <cassert>
#include <cstdio>

#include "cluster_retry.h"
#include "vibration_controller.h"

static ReminderMetric reminderMetric(uint64_t timeUs, float deviation, bool valid = true, bool gap = false) {
    return {timeUs, deviation, true, valid, gap};
}

void runVibrationControllerTests() {
    assert(captureBuffered(false, 0, 1000000));
    assert(!captureBuffered(true, 0, 1000000));
    assert(!captureBuffered(true, 1000000, 2999999));
    assert(captureBuffered(true, 1000000, 3000000));
    assert(!captureBuffered(true, 0, 3000000));
    std::puts("PASS: delayed receipts mark buffered captures despite a connected broker socket");
    assert(DefaultReminderConfig.enabled);
    assert(DefaultReminderConfig.triggerDeg == 5);
    assert(DefaultReminderConfig.releaseDeg == 4);
    assert(DefaultReminderConfig.holdMs == 0);
    assert(DefaultReminderConfig.cooldownMs == 3000);
    assert(DefaultReminderConfig.pulseMs == 200);

    VibrationController immediateController(DefaultReminderConfig);
    immediateController.observe(reminderMetric(480000, 5));
    assert(!immediateController.motorOn(480000));
    immediateController.observe(reminderMetric(500000, 5.1f));
    assert(immediateController.motorOn(500000));
    const uint64_t firstSeriesEnd = 500000 + 1480000;
    immediateController.expire(firstSeriesEnd);
    immediateController.observe(reminderMetric(firstSeriesEnd + 20000, 5.1f));
    assert(!immediateController.motorOn(firstSeriesEnd + 20000));
    immediateController.observe(reminderMetric(firstSeriesEnd + 3000000, 5.1f));
    assert(immediateController.motorOn(firstSeriesEnd + 3000000));
    std::puts("PASS: default threshold triggers immediately and repeats after cooldown");

    ReminderConfig config = {true, 15, 10, 100, 1000, 200};
    VibrationController controller(config);
    controller.observe(reminderMetric(1000000, 16));
    controller.observe(reminderMetric(1099000, 16));
    assert(!controller.motorOn(1099000));
    constexpr uint64_t firstReminderStart = 1100000;
    constexpr uint64_t firstReminderEnd = firstReminderStart + 1480000;
    constexpr uint64_t readyAfterCooldown = firstReminderEnd + 1000000;
    for (uint8_t pulse = 0; pulse < 5; ++pulse) {
        const uint64_t start = firstReminderStart + pulse * 320000;
        const uint64_t end = start + 200000;
        controller.observe(reminderMetric(start, 16));
        assert(controller.motorOn(start));
        assert(controller.motorOn(end - 1));
        assert(controller.nextDeadlineUs(start) == end);
        controller.observe(reminderMetric(end, 16));
        assert(!controller.motorOn(end));
        if (pulse < 4) {
            assert(controller.automaticReminderActive(end));
            assert(controller.nextDeadlineUs(end) == end + 120000);
            assert(!controller.testPulse(200, end));
        }
    }
    controller.expire(firstReminderEnd);
    assert(!controller.automaticReminderActive(firstReminderEnd));
    for (uint64_t timeUs = firstReminderEnd + 100000; timeUs < readyAfterCooldown; timeUs += 100000) {
        controller.observe(reminderMetric(timeUs, 16));
        assert(!controller.motorOn(timeUs));
    }
    controller.observe(reminderMetric(readyAfterCooldown - 1, 16));
    assert(!controller.motorOn(readyAfterCooldown - 1));
    controller.observe(reminderMetric(readyAfterCooldown, 16));
    assert(controller.motorOn(readyAfterCooldown));
    std::puts("PASS: reminder hold, five pulse edges, gaps and cooldown");

    ReminderConfig twoMinutes = DefaultReminderConfig;
    twoMinutes.enabled = true;
    twoMinutes.holdMs = 0;
    twoMinutes.cooldownMs = 120000;
    VibrationController longRest(twoMinutes);
    constexpr uint64_t reminderStart = 10000000;
    constexpr uint64_t reminderEnd = reminderStart + 1480000;
    constexpr uint64_t nextReminder = reminderEnd + 120000000;
    for (uint64_t t = reminderStart; t < reminderEnd; t += 100000)
        longRest.observe(reminderMetric(t, 16));
    longRest.expire(reminderEnd);
    for (uint64_t t = reminderEnd + 100000; t < nextReminder; t += 100000) {
        longRest.observe(reminderMetric(t, 16));
        assert(!longRest.motorOn(t));
    }
    longRest.observe(reminderMetric(nextReminder, 16));
    assert(longRest.motorOn(nextReminder));
    std::puts("PASS: two-minute rest is measured from the end of the fifth pulse");

    config.holdMs = 0;
    config.cooldownMs = 200;
    config.pulseMs = 100;
    assert(controller.configure(config, 3000000));
    controller.observe(reminderMetric(3000000, 16));
    assert(controller.motorOn(3000000));
    controller.observe(reminderMetric(3050000, 12));
    assert(controller.motorOn(3050000));
    controller.observe(reminderMetric(3100000, 10));
    assert(!controller.motorOn(3100000));
    controller.observe(reminderMetric(3200000, 12));
    assert(!controller.motorOn(3200000));
    controller.observe(reminderMetric(3300000, 16));
    assert(controller.motorOn(3300000));
    std::puts("PASS: hysteresis holds in the band and rearms below release");

    controller.observe(reminderMetric(3350000, 16, false));
    assert(!controller.motorOn(3350000));
    controller.observe(reminderMetric(3600000, 16));
    assert(controller.motorOn(3600000));
    controller.observe(reminderMetric(3650000, 16, true, true));
    assert(!controller.motorOn(3650000));
    controller.observe(reminderMetric(3900000, 16));
    assert(controller.motorOn(3900000));
    controller.stop(3950000);
    assert(!controller.motorOn(3950000));
    std::puts("PASS: invalid metric, gap and STOP immediately clear vibration");

    controller.observe(reminderMetric(4500000, 16));
    assert(controller.motorOn(4500000));
    assert(controller.automaticReminderActive(4700000));
    controller.expire(4750000);
    assert(!controller.automaticReminderActive(4750000));
    assert(!controller.motorOn(4800000));
    controller.stop(4800000);
    std::puts("PASS: stale measurements cancel the remaining reminder pulses");

    assert(!controller.testPulse(19, 4900000));
    assert(controller.testPulse(200, 4900000));
    assert(!controller.testPulse(200, 4900000));
    assert(controller.motorOn(4900000));
    controller.expire(5100000);
    assert(!controller.motorOn(5100000));
    assert(!controller.automaticReminderActive(5220000));
    ReminderConfig invalid = {true, 15, 15, 0, 1000, 200};
    assert(!controller.configure(invalid, 5300000));
    std::puts("PASS: bounded test pulse and reminder config validation");

    assert(!clusterRetryDue(6999999, 5000000));
    assert(clusterRetryDue(7000000, 5000000));
    assert(!firstClusterPublishDue(9999999, 5000000, 5000));
    assert(firstClusterPublishDue(10000000, 5000000, 5000));
    assert(clusterRetryDue(7000000, 5000000));
    std::puts("PASS: cluster receipt retry deadline is independent of publish interval");
}
