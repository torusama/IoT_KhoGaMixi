# API cho frontend

Backend nhận JSON và SSE dưới `/api/v1`. Khi tắt tài khoản, client gửi `Authorization: Bearer <API_TOKEN>` qua header. Dashboard giữ token phía máy chủ. CORS dùng `ALLOWED_ORIGINS`. Không đưa token vào URL.

Khi bật [tài khoản](accounts.md), trình duyệt đi qua `/spt/account/api/v1` với cookie phiên. Backend giới hạn tài nguyên theo UID. Chi tiết định tuyến nằm trong [api.js](../backend/node-red/api.js).

## Endpoint

| Method | Path sau `/api/v1` | Kết quả |
|---|---|---|
| GET | `/health` | storage driver, trạng thái MQTT, readiness và counter |
| GET | `/devices` | Danh sách thiết bị/state/live data |
| GET | `/devices/:id` | online/stale/offline, tuổi state, telemetry và cờ telemetry_stale |
| POST | `/devices/:id/commands` | HTTP 202, command được lưu; chưa đồng nghĩa applied |
| GET | `/commands/:id` | Trạng thái pending/accepted/applied/rejected/unknown/cancelled và ACK/result |
| GET | `/devices/:id/references` | Các mốc đã xác nhận áp dụng |
| GET | `/sessions` | Metadata và final/snapshot mới nhất; có `device_id` filter |
| GET | `/sessions/:id` | Metadata, config snapshot, latest summary và final |
| GET | `/sessions/:id/keyframes` | Góc/curve lịch sử lưu thưa khoảng 5 giây |
| GET | `/sessions/:id/events` | Bản revision mới nhất của từng sự kiện |
| GET | `/sessions/:id/summaries` | Snapshot cộng dồn theo sequence |
| GET | `/reports/daily` | `from`, `to` dạng YYYY-MM-DD, tối đa 31 ngày; mặc định 7 ngày; tùy chọn device_id |
| GET | `/reports/trends` | Tổng hợp theo kỳ và so sánh |
| GET | `/reports/trends/sessions/:id` | Phân tích một phiên |
| POST | `/reports/trends/insights` | Yêu cầu nhận xét hoặc kiểm tra `jobId` |
| GET | `/stream` | SSE snapshot/state/connection/telemetry/command/session/summary/event |

Danh sách phân trang dùng `limit` 1–200 (mặc định 50), `before` lấy từ `next_cursor`. Response `{items:[...],next_cursor:null/ID}`. Thứ tự giảm dần theo khóa ổn định, không bảo đảm key event là thời gian event. Sắp xếp theo trường thời gian tại frontend khi cần. Truy vấn history không gán dữ liệu cũ vào phiên hiện tại.

## Tuyến theo tài khoản

| Method | Path sau `/api/v1` | Kết quả |
|---|---|---|
| GET | `/account/me` | Tài khoản, vai trò, danh sách thiết bị và cấu hình |
| POST | `/account/claim` hoặc `/account/claim-usb` | Ghép bằng mã hoặc USB trên máy được cấu hình |
| GET | `/devices/:id/live` | SSE góc xem trước cho chủ thiết bị |
| GET, POST | `/devices/:id/calibration` | Đọc tiến độ hoặc yêu cầu lấy mốc với `guided_confirmation` và `tolerance_deg` |
| POST | `/account/preferences` | Cập nhật tùy chọn cảnh báo |
| GET | `/account/alerts` hoặc `/account/notifications` | Xem cảnh báo hoặc thông báo |
| POST | `/account/notifications/read` | Đánh dấu đã đọc |

## Gửi lệnh

```json
{"command":"START","command_id":"ui_start_001","mode":"measurement_only"}
```

`mode:reference` yêu cầu mốc đã xác nhận. Khi state công bố `config.diagnostic_only:true`, `measurement_only` có thể thử đường truyền với một MPU mà chưa xác nhận cách lắp. Phiên đó có `meta.diagnostic_only:true`. Backend cấp `session_id` cho STOP.

```json
{"command":"STOP","command_id":"ui_stop_001","session_id":"ses_ID_FROM_START"}
```

Mỗi dòng dưới đây là một yêu cầu riêng.

```jsonl
{"command":"SET_REFERENCE","command_id":"ui_ref_001","guided_confirmation":true,"posture":"seated"}
{"command":"SET_REMINDER","command_id":"ui_reminder_001","enabled":false}
{"command":"TEST_VIBRATION","command_id":"ui_motor_001","duration_ms":200}
{"command":"CONFIG","command_id":"ui_rate_001","publish_interval_ms":100}
```

`SET_REMINDER` có thể nhận thêm `trigger_deg`, `release_deg`, `hold_ms`, `cooldown_ms`, `pulse_ms`. Mặc định bật ở ngưỡng 5°, nhả ở 4°, rung ngay với `hold_ms=0`, rồi giữ motor tối đa 5000 ms. ESP32 tính lần nhắc tiếp theo từ thời điểm kết thúc dự kiến cộng `cooldown_ms=25000`, tức hai lần bắt đầu cách nhau ít nhất 30 giây, kể cả khi lần trước dừng sớm. Giới hạn góc là `0 <= release_deg < trigger_deg <= 180`. Hold và cooldown nhận giá trị 0–3600000 ms. Rung tự động nhận 20–5000 ms. Bật nhắc yêu cầu thiết bị hỗ trợ motor và có reference hợp lệ. Thiết bị xác nhận `applied` sau khi lưu NVS thành công và giữ cấu hình cho lệnh `SET_REMINDER` sau.

Khi thử trên bàn, có thể gửi cấu hình rung ở 5° với thời gian chờ 0 ms; cấu hình sẽ được lưu vào NVS. Sau khi thử, gửi lại cấu hình sử dụng thường ngày. `TEST_VIBRATION` phát một xung hữu hạn và có thể dùng khi nhắc rung tự động đã tắt.

```json
{"command":"SET_REMINDER","command_id":"ui_reminder_test_001","enabled":true,"trigger_deg":5,"release_deg":4,"hold_ms":0,"cooldown_ms":1000,"pulse_ms":200}
```

Các dòng trên là những request JSON riêng. Nếu không gửi command_id, backend tạo ID mới. Frontend nên tạo và giữ ID trước request để retry HTTP dùng **cùng ID và cùng body**, tránh mất response rồi tạo thao tác mới. Thiết bị dedupe lệnh theo ID/nội dung; cùng ID nhưng body khác bị conflict. Backend chỉ cho một pending command/device; lỗi xung đột trả 409.

Frontend giữ trạng thái chờ đến command applied hoặc state mới phù hợp. accepted chỉ là thiết bị đang xử lý. unknown nghĩa là chưa xác định, không phải thất bại chắc chắn. Chuyển từ unknown sang rejected/applied dựa vào ACK/state đối chiếu; không tự giải phóng reservation trên UI rồi phát START mới.

Session `status=stopped` xác nhận đã kết thúc; `storage_status=saved` xác nhận final đã lưu bền. `storage_driver=file` không là cloud, nên `cloud_status=not_configured`. Với driver firebase, cloud_status=saved nói adapter Firebase đã nhận ghi; kiểm tra môi trường để phân biệt emulator/cloud thật. Phiên interrupted chưa có final dùng snapshot mới nhất và phải hiển thị là chưa hoàn chỉnh.

Mốc chỉ xuất hiện trong danh sách references sau thiết bị xác nhận config mới. START không tự chụp mốc. SET_REFERENCE bị khóa khi RUNNING; tắt nhắc vẫn tiếp tục đo.

Xem [kiến trúc và phiên đo](architecture.md) để đọc tiến độ lấy mốc, độ lệch và thống kê theo phiên.

## SSE và client có sẵn

```javascript
import { PostureApi } from './assets/js/posture-api.js';
const api = new PostureApi({ baseUrl: 'http://127.0.0.1:1880', token });
const controller = new AbortController();
for await (const event of api.stream({ signal: controller.signal })) {
  // event.type: snapshot, telemetry, state, connection, command, session, summary, event
  render(event);
}
```

Ví dụ trên dành cho client tin cậy phía máy chủ khi tắt tài khoản. Client dùng fetch streaming để đặt Bearer header. Không nhúng token này vào giao diện. SSE đầu tiên của `/stream` là snapshot các thiết bị hiện tại, kèm heartbeat mỗi 15 giây. Hệ thống cho phép tối đa 64 stream và đóng kết nối khi client đọc quá chậm. Dùng AbortController để hủy. Sau khi kết nối lại, đọc lại trạng thái và lịch sử qua REST vì `Last-Event-ID` không bảo đảm phát lại.

Hiển thị cảnh báo khi `telemetry_stale=true` hoặc thiết bị mất kết nối. Ngắt đường vẽ ở mẫu lỗi, null và khoảng trống. Cụm đo có tốc độ mục tiêu 10 Hz, luồng xem trước `/live` tối đa 20 Hz. Lịch sử chỉ có các khung được lưu. Dùng histogram thời lượng trong một bản tổng kết cho mỗi phiên.

## Thời gian và lỗi

`/reports/daily` dùng Asia/Ho_Chi_Minh và nhóm theo **ngày bắt đầu phiên**. Phản hồi có `incomplete_count` và `estimated_time_count`. Giá trị `received_estimate` dựa trên thời điểm nhận dữ liệu. Với `/reports/trends`, xem cách [phân bổ thời lượng qua nửa đêm](analytics.md).

Lỗi `{error:{code,message}}`: 400 dữ liệu sai, 401 thiếu/sai token, 403 origin không cho phép, 404 không có tài nguyên, 409 xung đột trạng thái, 415 POST không dùng application/json, 429 quá nhiều stream, 503 storage/broker/queue không sẵn sàng. Chi tiết MQTT reason giữ trong command result, không coi HTTP 202 là thành công của thao tác vật lý.
