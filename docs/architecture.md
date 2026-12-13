# Kiến trúc và phiên đo

[Hướng dẫn chạy](setup.md) · [MQTT v2](mqtt-contract.md) · [API](api.md) · [Phân tích](analytics.md)

## Từ cảm biến đến giao diện

1. ESP32 đọc bốn MPU6050 qua TCA9548A theo chu kỳ mục tiêu 20 ms. P1 ở trên cùng, P4 ở dưới cùng. Tác vụ xử lý gom năm mẫu thành một cụm, tính góc tương đối và [ba cung](geometry.md) khi đủ dữ liệu.
2. Thiết bị phát `live` tối đa 20 lần/giây để xem trước. Backend kiểm tra thiết bị, lần khởi động và cấu hình trước khi chuyển góc đến Dashboard qua SSE. Luồng này bỏ mẫu cũ và không ghi từng mẫu vào lịch sử.
3. Trong phiên đo, `data` mang cụm đo và thông tin gián đoạn. ESP32 giữ tối đa 256 cụm chờ xác nhận trong RAM. Mất điện có thể làm mất phần chưa gửi. Thiết bị gửi thêm sự kiện, tổng kết cộng dồn và tổng kết cuối.
4. [Node-RED](../backend/node-red/flows.json) giao việc đối chiếu lệnh và ghi dữ liệu cho [PostureService](../backend/logic/service.js). Một backend điều phối một nhóm thiết bị. Dùng file khi phát triển hoặc Firebase RTDB khi bật tài khoản. Lịch sử giữ các khung tiêu biểu cách nhau khoảng 5 giây.
5. [Dashboard](../frontend/README.md) đọc trạng thái và lịch sử qua API. Simulator dùng giao thức của ESP32 với `simulated:true`. Tab Demo có bộ dữ liệu riêng trong trình duyệt.

## Vòng đời phiên

```mermaid
stateDiagram-v2
    IDLE --> PREFLIGHT: START
    PREFLIGHT --> IDLE: Kiểm tra thất bại
    PREFLIGHT --> RUNNING: Đủ điều kiện
    RUNNING --> STOPPING: STOP đúng phiên
    STOPPING --> IDLE: Đã dừng đo
```

Start tạo `session_id` và snapshot. HTTP 202 và ACK `accepted` biểu thị lệnh đã được nhận. Trạng thái đo đổi khi có `applied` hoặc trạng thái thiết bị được backend đối chiếu đúng boot, phiên và lệnh. Khi Stop, chờ xác nhận lệnh và kiểm tra riêng `meta.storage_status === "saved"` cho summary cuối. Trạng thái `unknown` cần tiếp tục đối chiếu bằng cùng `command_id`.

Backend lưu lệnh trước khi gửi. Lần gửi lại giữ nguyên nội dung, ID, đích và hạn thực thi. State retained chỉ phản ánh trạng thái cuối cùng. Đối chiếu `boot_id`, `session_id` và sequence để tránh trộn hai lần khởi động. Receipt `stored` đi từ backend về thiết bị sau khi ghi thành công. Không cộng các snapshot liên tiếp của cùng phiên.

## Mốc và độ lệch

- `SET_REFERENCE` nhận `guided_confirmation: true` và `posture: "seated" | "standing"`. Thiết bị phải ở `IDLE` và đã xác nhận cách lắp. `accepted` bắt đầu kiểm tra. `state.reference_capture` gồm `command_id`, `status`, `stable_ms` và `required_ms` để hiển thị tiến độ.
- Simulator yêu cầu **5 giây liên tục** có đủ 4 kênh `OK`, biên độ dao động của từng kênh tối đa **2°**, khoảng giữa hai mẫu tối đa **250 ms**. Vi phạm làm đếm lại. Thời gian chờ tối đa 8 giây hoặc hạn của lệnh, tùy mốc nào đến trước. Các giá trị này dùng để phát triển và kiểm thử mô phỏng.
- Mốc lấy trung bình góc có xử lý biên ±180°. `ACK applied` kèm config chứa `reference_rev`, `pitch_deg[4]`, `relative_deg[3]` theo thứ tự P1−P2, P2−P3, P3−P4, `posture`, thời điểm lấy, revision hiệu chuẩn và hình học, metadata hiệu chuẩn và thông số kiểm tra ổn định. Profile `simulator_identity` ghi rõ các offset bằng 0 thuộc mô phỏng. Backend giữ từng phiên bản mốc theo thiết bị. Lấy mốc thất bại giữ mốc hiện hành.
- Mỗi phiên giữ snapshot cấu hình lúc Start. `evaluateFrame(frame, snapshot, mode)` trong [reference.js](../backend/logic/reference.js) trả `measurement_valid`, `metric_valid` và `deviation`. Chỉ có độ lệch khi cả 4 kênh hợp lệ, phiên dùng chế độ `reference` và mốc khớp revision. Khi đủ điều kiện, `deviation` có dạng `{"metric":"rms_reference_deviation","metric_version":1,"value_deg":12.4}`. Với từng cảm biến `e_i = wrap(P_i − R_i)` trong `[-180°,180°)`, sau đó `D_RMS = sqrt((e_1² + e_2² + e_3² + e_4²)/4)` độ. Metric cũ `upper_reference_deviation` không version là P1-only; giữ nhãn legacy. Các trường hợp khác trả `deviation: null`.

Với [tài khoản](accounts.md), mốc cá nhân được lưu theo UID và thiết bị. Khi `START` có `personal_calibration:true`, backend chốt mốc cho phiên. Thiết bị có `personal_reference_supported:true` nhận chế độ `reference`. Với firmware thiếu khả năng này, backend chọn `measurement_only`. Đọc thông tin phiên để biết chỉ số nào có thể tính.

## Thống kê trong một phiên

- [SessionStats](../backend/logic/session-stats.js) tính theo đồng hồ đơn điệu của mẫu. Một khoảng giữa hai mẫu được tính khi cả hai khung đủ 4 kênh hợp lệ và cách nhau tối đa 250 ms. Thời lượng được gán cho góc ở đầu khoảng. Tổng thời gian thỏa `elapsed_ms = valid_measurement_ms + invalid_ms`. Đoạn cuối từ mẫu cuối đến Stop nằm trong `invalid_ms`.
- `angle_stats.pitch[4]` và `angle_stats.relative[3]` có `mean_deg`, `min_deg`, `max_deg`, `sin_ms`, `cos_ms`. Trung bình là trung bình tròn có trọng số thời gian. Cực trị lấy hai đầu của các khoảng đo hợp lệ, trên góc có dấu trong `[-180°,180°)`. Góc trung bình là `null` khi chưa đủ dữ liệu hoặc vectơ trung bình triệt tiêu.
- `histogram_ms[6]` lần lượt là dưới 5°, từ 5 đến dưới 10°, từ 10 đến dưới 15°, từ 15 đến dưới 20°, từ 20 đến dưới 25°, và từ 25° trở lên. Tổng các ô bằng `valid_metric_ms`. Phiên chỉ đo vẫn có `valid_measurement_ms` và thống kê góc. Histogram của phiên chỉ đo có tổng bằng 0.
- `deviation_stats` của phiên có mốc chứa `metric`, `reference_rev`, `threshold_deg`, `above_threshold_ms`, `posture_event_count`. Ngưỡng ghi sự kiện mặc định hiện có là **15°**, so sánh `>=`; đây là ngưỡng lịch sử, không xác nhận đã phù hợp RMS. `posture` là một đợt vượt ngưỡng và kết thúc khi xuống dưới ngưỡng, đứt dữ liệu hoặc Stop. `data_gap` ghi khoảng gián đoạn giữa các đoạn đo. Các sự kiện có cùng `event_id` khi cập nhật và tăng `event_seq`. Simulator gửi lại summary/event cùng `message_id` đến khi nhận receipt `stored`.

## Nhắc rung và email

Firmware giữ cấu hình nhắc trong NVS, kiểm tra ngưỡng kích hoạt, ngưỡng nhả, thời gian giữ và khoảng nghỉ ngay trên thiết bị. Đọc `state.reminder_config` để biết giá trị đã áp dụng. `TEST_VIBRATION` phát một xung thử. Ngưỡng hiển thị khi hiệu chỉnh, ngưỡng thống kê, tham số rung và điều kiện gửi email có mục đích riêng. Xem [cấu hình cảnh báo](accounts.md).
