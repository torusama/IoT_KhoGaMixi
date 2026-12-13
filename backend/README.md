# Backend Smart Posture Tracker

[Trang chính](../README.md) · [Cài đặt](../docs/setup.md) · [MQTT v2](../docs/mqtt-contract.md) · [API](../docs/api.md) · [Kiểm thử](../tests/README.md)

## Chạy cục bộ

Cần Node.js ≥ 22.9 và npm. Các lệnh bên dưới chạy tại `backend/`. Nếu đã dùng `run-web.ps1` từ gốc, script đã quản lý các dịch vụ này.

```powershell
npm ci
npm run configure
npm run broker
```

Mở thêm hai terminal tại `backend/`. Chạy `npm start` để mở API trên cổng 1880 và `npm run simulator` để mô phỏng thiết bị. Khi dùng ESP32 thật, chuyển sang [cấu hình LAN](../docs/setup.md) và tắt simulator cùng ID.

`configure` tạo `.env` khi chưa có. Tham khảo [.env.example](.env.example) để đổi nơi lưu, tài khoản và dịch vụ ngoài. Giữ `.env`, `secrets/` và `.runtime/` trên máy. Đổi driver lưu trữ không tự di chuyển các phiên cũ.

## Mã nguồn

| Thành phần | Trách nhiệm |
|---|---|
| [Broker Aedes](scripts/dev-broker.js) và [simulator](scripts/simulator.js) | Kiểm tra thông tin MQTT, giới hạn topic, tạo thiết bị thử |
| [Node-RED](node-red/flows.json) và [API](node-red/api.js) | Nạp flow trực tiếp, chuyển dữ liệu MQTT, xử lý REST và SSE |
| [Giao thức](integrations/mqtt/protocol.js) | Kiểm tra schema, định danh, góc, trạng thái và bản tổng kết |
| [PostureService](logic/service.js) | Tuần tự hóa lệnh theo thiết bị, đối chiếu ACK, quản lý phiên và phát receipt sau ghi |
| [Lưu trữ](integrations/firebase/store.js) | File cục bộ hoặc Firebase Admin SDK. Xem [tài khoản và email](../docs/accounts.md) |
| [Phân tích](analytics/history-service.js) | Tổng hợp phiên, phân nhóm thời gian và so sánh theo kỳ |

## Thí nghiệm không cần Dashboard

Với broker và backend đang chạy, có thể ghi phiên ESP32 trực tiếp từ MQTT/API mà không mở Dashboard. ESP32 cần online; firmware cần cho phép `measurement_only` (đã xác nhận gá hoặc đang ở chế độ chẩn đoán). Đặt bốn cảm biến phẳng trên mặt bàn và chạy từ thư mục `backend`:

```powershell
npm run experiment -- --device esp32_01 --seconds 60
```

Logger gửi START/STOP qua API, thu `/live`, `/data`, `/summary` từ broker và chờ backend xác nhận summary cuối đã lưu. Nó tạo CSV và JSON summary trong `.runtime/experiments/`. Summary có tần suất publish live, tần suất cảm biến suy ra từ sequence/timestamp, tỷ lệ frame và mẫu sensor hợp lệ, gap, thời lượng firmware và độ lệch so với thời lượng yêu cầu, MAE/RMSE từng P1–P4 so với **giả định 0° khi đặt phẳng**, và MAE/RMSE sai số tọa độ đường cong so với đường thẳng lý tưởng. Để tính sai số hình học, firmware phải được cấu hình mounting cùng ba khoảng cách gá thực tế để telemetry có `curve_valid:true`; nếu thiếu, JSON ghi lý do và để metric null. Đây chỉ là baseline một góc, không phải đánh giá độ chính xác toàn dải hay xác nhận hình dạng cơ thể; Firebase và email không được thử bởi logger.

Logger chỉ tính live/data trong đúng cửa sổ yêu cầu; thời gian chờ đối chiếu STOP không bị cộng vào tần suất mẫu. Nếu STOP chưa được xác nhận sau khi backend báo `unknown`, logger không gửi STOP thứ hai; nó lưu kết quả dạng partial kèm `stop_command_id/status`. Chờ command đó được đối chiếu thành `applied` hoặc `rejected`, rồi kiểm tra thiết bị đã `IDLE` và không còn `pending_command_id` trước khi chạy phiên mới.

Có thể đổi thời lượng/cổng đầu ra bằng `--seconds 30 --output .runtime/experiments/table.csv`; `npm run experiment -- --help` hiển thị tùy chọn. Logger luôn cần `API_TOKEN`, `MQTT_USERNAME`, `MQTT_PASSWORD` và `MQTT_URL`. Khi `ACCOUNT_ENABLED=false`, API token là đủ và không cần Firebase key. Khi `ACCOUNT_ENABLED=true`, đặt thêm `EXPERIMENT_EMAIL` và `EXPERIMENT_PASSWORD` của chủ thiết bị; logger đăng nhập lấy cookie Firebase trước khi kết nối MQTT, nên lệnh START/STOP và đọc phiên được xác thực theo tài khoản đó. Không dùng simulator nếu cần kết quả phần cứng thật.

Xem cách diễn giải số liệu trong [nhật ký thí nghiệm ESP32 ngày 07/12/2026](../report/2026-12-07-ghi-thi-nghiem-esp32.md).
