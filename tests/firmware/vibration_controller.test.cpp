#include <cassert>
#include <cstdio>

#include "cluster_retry.h"
#include "vibration_controller.h"

static ReminderMetric reminderMetric(uint64_t timeUs, float deviation, bool valid = true, bool gap = false) {
    return {timeUs, deviation, true, valid, gap};
}

void runVibrationControllerTests() {
    assert(DefaultReminderConfig.triggerDeg == 0.1f);
    assert(DefaultReminderConfig.releaseDeg == 0.005f);
    assert(DefaultReminderConfig.holdMs == 0);
    assert(DefaultReminderConfig.cooldownMs == 2000);
    assert(DefaultReminderConfig.pulseMs == 2000);

    VibrationController defaultController;
    defaultController.observe(reminderMetric(1000000, DefaultReminderConfig.triggerDeg));
    assert(defaultController.motorOn(1000000));
    assert(!defaultController.motorOn(3000000));
    assert(defaultController.testPulse(2000, 4000000));
    assert(!defaultController.testPulse(2001, 7000000));
    std::puts("PASS: default reminder triggers immediately for a 2-second pulse");

    ReminderConfig config = {true, 15, 10, 100, 300, 100};
    VibrationController controller(config);
    controller.observe(reminderMetric(1000000, 16));
    controller.observe(reminderMetric(1099000, 16));
    assert(!controller.motorOn(1099000));
    controller.observe(reminderMetric(1100000, 16));
    assert(controller.motorOn(1100000));
    controller.observe(reminderMetric(1200000, 16));
    assert(!controller.motorOn(1200000));
    controller.observe(reminderMetric(1300000, 16));
    assert(!controller.motorOn(1300000));
    controller.observe(reminderMetric(1400000, 16));
    assert(controller.motorOn(1400000));
    std::puts("PASS: reminder hold and cooldown deadlines");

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

    assert(!controller.testPulse(19, 4000000));
    assert(controller.testPulse(200, 4000000));
    assert(!controller.testPulse(200, 4000000));
    assert(controller.motorOn(4000000));
    controller.stop(4200000);
    assert(!controller.motorOn(4200000));
    ReminderConfig invalid = {true, 15, 15, 0, 1000, 200};
    assert(!controller.configure(invalid, 5000000));
    std::puts("PASS: bounded test pulse and reminder config validation");

    assert(!clusterRetryDue(6999999, 5000000));
    assert(clusterRetryDue(7000000, 5000000));
    assert(!firstClusterPublishDue(9999999, 5000000, 5000));
    assert(firstClusterPublishDue(10000000, 5000000, 5000));
    assert(clusterRetryDue(7000000, 5000000));
    std::puts("PASS: cluster receipt retry deadline is independent of publish interval");
}
