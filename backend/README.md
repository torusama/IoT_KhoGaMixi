# Backend Smart Posture Tracker

Backend chạy trên **Node-RED 5**, kết nối MQTT và lưu bằng **Firebase Realtime Database** hoặc file cục bộ để phát triển. Firmware ESP32 và simulator phát contract MQTT v2.

Firmware hỗ trợ phiên chẩn đoán với một MPU qua LAN. Đọc [đấu mạch](../hardware/README.md) và [hướng dẫn thử trên ESP32](../docs/device-integration.md).

## Cơ chế nhận dữ liệu hiện có

```text
ESP32 v2 hoặc simulator
  → MQTT broker
  → MqttTransport: subscribe state/ack/data/summary/event
  → Node-RED posture-mqtt-in → posture-ingest
  → PostureService.ingest → validateMessage
  → kiểm boot/session/revision/sequence
  → lưu trữ + API REST/SSE
```

Các topic nhận là `posture/+/{state,ack,data,summary,event}`. Backend phát `posture/{device_id}/cmd` và `/receipt`. Không có HTTP POST telemetry, USB Serial receiver hoặc WebSocket receiver cho ESP32 trong runtime này. Browser dùng REST/SSE có Bearer token; Socket.IO của Dashboard 2.0 là kênh giao diện riêng.

`mqtt_connected=true` chỉ xác nhận backend nối được broker. Thiết bị phải gửi state/heartbeat v2 mới xuất hiện hợp lệ và được phép START; telemetry phải thuộc đúng session đang RUNNING. JSON cũ `pitch/relative/status/timestamp_us` bị từ chối `SCHEMA_UNSUPPORTED`, không tự được chuyển đổi sang v2.

Dashboard cổng 1881 truy vấn REST bằng adapter trong `frontend/dashboard/` khi chạy `npm run connected`. Client trong `frontend/assets/js/posture-api.js` cũng cung cấp SSE.

## Chạy nhanh

Tại thư mục này, yêu cầu Node.js >=22.9:

```powershell
npm ci
npm run configure
npm run broker
```

Mở hai terminal khác tại backend: chạy `npm start` và `npm run simulator`. Cấu hình sinh trong `.env` được bỏ qua bởi Git; script configure không ghi đè tệp đã có. API ở `/api/v1`, cần Bearer token từ `.env`; editor tắt mặc định.

Mặc định STORE_DRIVER=file lưu `.runtime/store.json`, **chưa là cloud**. Chọn STORE_DRIVER=firebase với project/database URL và ADC, hoặc dùng emulator. Simulator gắn simulated:true và không điều khiển phần cứng thật.

## Khi nối ESP32 trong LAN

- `npm run broker` mặc định lắng nghe 127.0.0.1:1883. Đặt `MQTT_LISTEN_HOST` thành IPv4 LAN thực tế và cập nhật `MQTT_URL` của backend để kết nối cùng broker.
- Compose mặc định publish broker trên loopback. Có thể chọn địa chỉ LAN qua `MQTT_PUBLISHED_HOST` và giữ password/ACL. Xem [hướng dẫn chạy LAN](../docs/device-integration.md#khởi-động-trên-lan).
- `scripts/mosquitto-config.js` chỉ sinh password hash/ACL. Nó không bật broker hay kết nối mạch thay bạn.
- ESP32 đọc `SPT_MQTT_HOST`, `SPT_MQTT_PORT` và thông tin xác thực từ `device_config.local.h`. Username và client ID là device ID, mật khẩu lấy từ `DEVICE_MQTT_PASSWORD` trong `.env`.
- Dừng simulator cùng ID trước khi thử mạch. Không cấp tài khoản backend cho thiết bị, không nhúng API_TOKEN vào widget/firmware.

## Các thành phần

| Đường dẫn | Trách nhiệm |
|---|---|
| `node-red/flows.json`, `nodes/` | Luồng nhận/validate/lưu, maintenance, REST/SSE |
| `node-red/settings.js`, `api.js` | Cấu hình runtime, auth/CORS và route API |
| `logic/service.js` | Command/session, ACK/state, dedupe, storage receipt, history và báo cáo |
| `integrations/mqtt/` | MQTT.js transport, validator v2, ví dụ message |
| `integrations/firebase/` | Adapter Admin SDK/file, rules và cấu hình emulator |
| `config/runtime.js`, `.env.example` | Cấu hình đang được nạp; JSON example cũ không được runtime đọc |
| `scripts/` | Configure, dev broker, simulator, Mosquitto config, kiểm tra và runner emulator |
| `infrastructure/mosquitto/`, `compose.yaml` | Mosquitto có password/ACL, template TLS và stack Docker phát triển |

Một instance backend cho cùng bộ thiết bị. Command được lưu trước publish; accepted khác applied; timeout là unknown, không tạo lại phiên. State retained không xác nhận online. Summary/event/final chỉ nhận receipt sau ghi bền; dữ liệu cũ không gán sang session mới. Phiên STOP và final đã lưu là hai trạng thái riêng.

## Kiểm thử

```powershell
npm run check
npm test
npm run test:firebase
```

Lệnh cuối cần JDK 21 và tải Firebase Emulator lần đầu. Bộ test gồm logic giao thức/phiên, runtime Node-RED thật với MQTT/REST/SSE và Firebase Admin SDK/emulator. Không dùng credential cloud hoặc ESP32 thật. Docker Compose/Mosquitto chưa chạy trong môi trường hiện tại.

## Tài liệu

- [Setup và cấu hình Firebase/Internet](../docs/setup.md)
- [API frontend](../docs/api.md)
- [MQTT contract v2](../docs/mqtt-contract.md)
- [Checklist firmware v2](../docs/device-integration.md)
- [Kiến trúc](../docs/architecture.md), [kế hoạch](../docs/PLAN.md)

Backend yêu cầu schema, boot và session v2. Dashboard connected hiển thị dữ liệu MQTT thật hoặc mô phỏng theo cờ thiết bị. [Tài khoản Firebase và cảnh báo email](../docs/accounts.md) hướng dẫn bật đăng nhập, ghép ESP32, lưu lịch sử theo UID và gửi cảnh báo SMTP. Chế độ cũ vẫn chạy khi `ACCOUNT_ENABLED=false`.
