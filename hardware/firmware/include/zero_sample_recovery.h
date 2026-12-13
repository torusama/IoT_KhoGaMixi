#pragma once
#include <stdint.h>

// Only exact all-zero acceleration and gyro frames qualify. The timer limits
// reinitialization attempts; invalid samples are never turned into angles.
class ZeroSampleRecovery {
public:
    bool observe(bool allZero, uint32_t nowMs) {
        if (!allZero) { consecutive_ = 0; return false; }
        if (consecutive_ < 25) ++consecutive_;
        if (consecutive_ < 25 || (attempted_ && uint32_t(nowMs - lastAttemptMs_) < 5000)) return false;
        attempted_ = true;
        lastAttemptMs_ = nowMs;
        consecutive_ = 0;
        return true;
    }
private:
    uint8_t consecutive_ = 0;
    bool attempted_ = false;
    uint32_t lastAttemptMs_ = 0;
};