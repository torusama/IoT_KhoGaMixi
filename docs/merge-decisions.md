# Quyết định hợp nhất posture insights

Tài liệu này ghi lại các quyết định khi hợp nhất `main` với `feat/posture-insights-vibration`.

## Firmware và MQTT

- Giữ telemetry theo lô của ESP32: tối đa 10 cluster trong một message, retry cùng ID đến khi nhận receipt. Backend vẫn chấp nhận firmware gửi từng cluster.
- Giữ live-pose preview, reference cá nhân và telemetry `rms_reference_deviation` phiên bản 1. RMS chỉ hợp lệ khi đủ cả bốn góc hiện tại và reference; không tính RMS từng phần.
- Diagnostic snapshot chỉ được mang reference góc cá nhân khi thiết bị quảng bá capability phù hợp và nguồn calibration là `personal_calibration`.
- Mặc định reminder đồng nhất với firmware và backend: bật, trigger 5°, release 4°, hold 0 ms, cooldown 0 ms, pulse 200 ms. Mỗi cụm gồm năm nhịp, nghỉ 120 ms giữa nhịp; các ngưỡng RMS cần được kiểm tra trên phần cứng.

## Backend và dashboard

- Giữ xử lý rung theo thời lượng thực tế, thời điểm kết thúc cụm và ngưỡng tối thiểu; giữ heartbeat/live-pose, retry command theo cùng ID và hủy command cũ khi thiết bị reboot.
- Dashboard giữ luồng setup/calibration theo tài khoản, đồng thời giữ trang Progress/Demo, lịch sử, preview trực tiếp, tư thế cục bộ và khoảng cách hiển thị cục bộ.
- `frontend/dashboard/build-flow.js` là nguồn sinh `flows_spt_frontend.json`; cập nhật flow bằng generator, không chỉnh JSON sinh ra thủ công.

## Tài liệu và tương thích

- `rms_reference_deviation` là metric hiện hành cho phiên bản mới. Summary `upper_reference_deviation` không version vẫn là dữ liệu P1-only legacy; không diễn giải lại hoặc migrate phá hủy.
- Reminder defaults và giới hạn API phải khớp firmware/backend; cấu hình chỉ được xác nhận `applied` sau khi lưu NVS thành công.
- Trang History chỉ hiển thị phân bố khi metadata xác định metric, để tránh gộp các phiên P1-only và RMS.
