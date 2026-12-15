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
    assert(DefaultReminderConfig.cooldownMs == 25000);
    assert(DefaultReminderConfig.pulseMs == 5000);

    VibrationController immediateController(DefaultReminderConfig);
    immediateController.observe(reminderMetric(480000, 5));
    assert(!immediateController.motorOn(480000));
    immediateController.observe(reminderMetric(500000, 5.1f));
    assert(immediateController.motorOn(500000));
    constexpr uint64_t firstPulseEnd = 5500000;
    constexpr uint64_t secondPulseStart = 30500000;
    for (uint64_t now = 600000; now < secondPulseStart; now += 100000) {
        immediateController.observe(reminderMetric(now, 5.1f));
        immediateController.expire(now);
        assert(immediateController.motorOn(now) == (now < firstPulseEnd));
    }
    immediateController.observe(reminderMetric(secondPulseStart, 5.1f));
    assert(immediateController.motorOn(secondPulseStart));
    assert(immediateController.automaticReminderStartedUs() == secondPulseStart);
    immediateController.observe(reminderMetric(secondPulseStart + 100000, 5.1f, false));
    assert(!immediateController.motorOn(secondPulseStart + 100000));
    constexpr uint64_t thirdPulseStart = 60500000;
    for (uint64_t now = secondPulseStart + 200000; now < thirdPulseStart; now += 100000) {
        immediateController.observe(reminderMetric(now, 5.1f));
        assert(!immediateController.motorOn(now));
    }
    immediateController.observe(reminderMetric(thirdPulseStart, 5.1f));
    assert(immediateController.motorOn(thirdPulseStart));
    std::puts("PASS: continuous five-second alerts start thirty seconds apart even after a bad metric");

    ReminderConfig config = {true, 15, 10, 100, 1000, 200};
    VibrationController heldController(config);
    heldController.observe(reminderMetric(1000000, 16));
    heldController.observe(reminderMetric(1099000, 16));
    assert(!heldController.motorOn(1099000));
    constexpr uint64_t firstReminderStart = 1100000;
    constexpr uint64_t firstReminderEnd = firstReminderStart + 200000;
    constexpr uint64_t readyAfterCooldown = firstReminderEnd + 1000000;
    heldController.observe(reminderMetric(firstReminderStart, 16));
    assert(heldController.motorOn(firstReminderStart));
    assert(heldController.motorOn(firstReminderEnd - 1));
    assert(heldController.nextDeadlineUs(firstReminderStart) == firstReminderEnd);
    assert(!heldController.testPulse(200, firstReminderStart));
    assert(!heldController.motorOn(firstReminderEnd));
    heldController.expire(firstReminderEnd);
    assert(!heldController.automaticReminderActive(firstReminderEnd));
    for (uint64_t timeUs = firstReminderEnd + 100000; timeUs < readyAfterCooldown; timeUs += 100000) {
        heldController.observe(reminderMetric(timeUs, 16));
        assert(!heldController.motorOn(timeUs));
    }
    heldController.observe(reminderMetric(readyAfterCooldown - 1, 16));
    assert(!heldController.motorOn(readyAfterCooldown - 1));
    heldController.observe(reminderMetric(readyAfterCooldown, 16));
    assert(heldController.motorOn(readyAfterCooldown));
    std::puts("PASS: reminder hold, pulse deadline and configurable cooldown");

    ReminderConfig twoMinutes = DefaultReminderConfig;
    twoMinutes.enabled = true;
    twoMinutes.holdMs = 0;
    twoMinutes.cooldownMs = 120000;
    VibrationController longRest(twoMinutes);
    constexpr uint64_t reminderStart = 10000000;
    constexpr uint64_t reminderEnd = reminderStart + 5000000;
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
    std::puts("PASS: two-minute rest is measured from the scheduled pulse end");

    config.holdMs = 0;
    config.cooldownMs = 200;
    config.pulseMs = 300;
    VibrationController controller;
    assert(controller.configure(config));
    controller.observe(reminderMetric(3000000, 16));
    assert(controller.motorOn(3000000));
    controller.observe(reminderMetric(3050000, 12));
    assert(controller.motorOn(3050000));
    controller.observe(reminderMetric(3100000, 10));
    assert(!controller.motorOn(3100000));
    controller.observe(reminderMetric(3200000, 12));
    assert(!controller.motorOn(3200000));
    controller.observe(reminderMetric(3499999, 16));
    assert(!controller.motorOn(3499999));
    controller.observe(reminderMetric(3500000, 16));
    assert(controller.motorOn(3500000));
    std::puts("PASS: hysteresis holds in the band and rearms below release");

    controller.observe(reminderMetric(3550000, 16, false));
    assert(!controller.motorOn(3550000));
    controller.observe(reminderMetric(4000000, 16));
    assert(controller.motorOn(4000000));
    controller.observe(reminderMetric(4050000, 16, true, true));
    assert(!controller.motorOn(4050000));
    controller.observe(reminderMetric(4500000, 16));
    assert(controller.motorOn(4500000));
    controller.stop();
    assert(!controller.motorOn(4550000));
    std::puts("PASS: invalid metric, gap and STOP immediately clear vibration");

    controller.observe(reminderMetric(5000000, 16));
    assert(controller.motorOn(5000000));
    assert(controller.automaticReminderActive(5200000));
    controller.expire(5250000);
    assert(!controller.automaticReminderActive(5250000));
    assert(!controller.motorOn(5300000));
    controller.stop();
    std::puts("PASS: stale measurements cut the motor and preserve the repeat interval");

    assert(!controller.testPulse(19, 5400000));
    assert(!controller.testPulse(5000, 5400000));
    assert(controller.testPulse(200, 5400000));
    assert(!controller.testPulse(200, 5400000));
    assert(controller.motorOn(5400000));
    controller.expire(5600000);
    assert(!controller.motorOn(5600000));
    assert(!controller.automaticReminderActive(5720000));
    ReminderConfig invalid = {true, 15, 15, 0, 1000, 200};
    assert(!controller.configure(invalid));
    std::puts("PASS: bounded test pulse and reminder config validation");

    assert(!clusterRetryDue(6999999, 5000000));
    assert(clusterRetryDue(7000000, 5000000));
    assert(!firstClusterPublishDue(9999999, 5000000, 5000));
    assert(firstClusterPublishDue(10000000, 5000000, 5000));
    assert(clusterRetryDue(7000000, 5000000));
    std::puts("PASS: cluster receipt retry deadline is independent of publish interval");
}
