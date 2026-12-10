# ESP32 → MQTT → backend → Dashboard

Firmware dùng MQTT v2. ESP32 gửi heartbeat, phản hồi lệnh và dữ liệu tới broker đã xác thực. Node-RED nhận MQTT, xác minh hợp đồng và cấp API cho Dashboard connected. Xem [sơ đồ mạch](../hardware/README.md) và [hợp đồng MQTT](mqtt-contract.md).

## Chuẩn bị ESP32

Trên Windows, cắm USB và chạy `.\setup-device.ps1` ở thư mục gốc bằng **PowerShell Administrator**. Script lấy IPv4 và SSID đang dùng, đồng bộ credential MQTT, cài driver CP210x và cấu hình firewall LAN, nạp firmware rồi kiểm tra heartbeat. Script dùng lại mật khẩu đã lưu khi SSID trùng khớp và hỏi qua ô nhập ẩn khi cần. Chạy lại script khi IP hoặc Wi-Fi đổi. Dùng `.\stop-web.ps1` để dừng các dịch vụ nền. [Setup Windows](../README.md#setup-lần-đầu-cho-esp32-trên-windows).

Sao chép `hardware/firmware/include/device_config.example.h` thành `device_config.local.h` trong cùng thư mục. Điền SSID/mật khẩu Wi-Fi, IPv4 LAN của máy chạy broker vào `SPT_MQTT_HOST`, cùng `SPT_DEVICE_ID` và `SPT_DEVICE_MQTT_PASSWORD` tương ứng với `DEVICE_ID` và `DEVICE_MQTT_PASSWORD` trong `backend/.env`. Git bỏ qua tệp cấu hình firmware cục bộ. Firmware dùng device ID làm cả client ID lẫn username.

Giữ `SPT_MOUNTING_CONFIRMED=false` để thử mạch. Với TCA ở `0x70`, bốn vị trí dùng kênh theo `SPT_TCA_CHANNELS`. Khi TCA không có mặt lúc khởi động, firmware thử một MPU nối thẳng trên GPIO21/22 và mặc định báo mẫu đó ở P4; có thể chọn vị trí bằng `SPT_DIRECT_SENSOR_INDEX`. Khi xác nhận đồ gá, điền **ba khoảng cách đo thật** vào `SPT_DISTANCES_MM` theo thứ tự d12/d23/d34 trước khi bật `SPT_MOUNTING_CONFIRMED`.

```powershell
# Từ thư mục gốc; chọn cổng ESP32 bằng pio device list.
.\firmware.ps1 -Task Upload -Port COM10
.\firmware.ps1 -Task Monitor -Port COM10
```

Serial hiển thị nguồn dữ liệu `TCA9548A` hoặc `direct MPU diagnostic`, kết quả khởi tạo từng MPU, trạng thái Wi-Fi và `MQTT connected (v2)`. SensorTask giữ chu kỳ 20 ms và chỉ gửi vào bounded queue timeout 0; ProcessingTask gom 5 mẫu/cluster. Mất mẫu, cụm dở dang hoặc tràn cache được báo bằng cờ gap và counter trong state.

## Khởi động trên LAN

Chọn một broker. Dùng đúng IPv4 của máy chạy broker trên cùng LAN với ESP32. Các lệnh sau dùng `192.168.1.37` làm ví dụ. Dừng simulator cùng device ID trước khi bật ESP32.

**Terminal 1**, tại `backend/`:

```powershell
npm ci
npm run configure
$env:MQTT_LISTEN_HOST = '192.168.1.37'
npm run broker
```

Aedes mặc định nghe loopback. `MQTT_LISTEN_HOST` và `MQTT_LISTEN_PORT` đặt địa chỉ/cổng nghe thực tế. Firmware thông thường dùng cổng 1883. ACL giới hạn thiết bị đọc `cmd` và `receipt` của chính nó, và giới hạn quyền phát vào các topic thiết bị.

**Terminal 2**, tại `backend/`:

```powershell
$env:MQTT_URL = 'mqtt://192.168.1.37:1883'
$env:STORE_DRIVER = 'file'
npm start
```

Thiết lập `STORE_DRIVER=file` ở terminal này chọn phiên kiểm thử lưu cục bộ. Dùng phần [Firebase của hướng dẫn setup](setup.md#3-firebase-rtdb-thật) khi triển khai RTDB. Giữ firewall LAN giới hạn cổng TCP 1883 vào mạng riêng cần thử.

**Terminal 3**, tại `frontend/dashboard/`:

```powershell
npm ci
npm run connected
```

Mở [Dashboard connected](http://127.0.0.1:1881/spt/dashboard). Thiết bị thật hiện nhãn **Chẩn đoán cảm biến ESP32** khi dùng cấu hình chẩn đoán. Có thể nhìn giá trị của MPU hiện diện lúc IDLE, bấm **Bắt đầu kiểm tra**, quan sát số đo, rồi kết thúc phiên. `npm run demo` chạy giao diện minh họa. Simulator chạy qua backend được gắn nhãn mô phỏng qua MQTT.

Nếu Wokwi đang dùng Dashboard cổng `1881`, chạy `.\run-web.ps1 -DashboardPort 1882` từ gốc repo để mở [Dashboard mạch thật](http://127.0.0.1:1882/spt/dashboard). Bộ chạy mạch thật dùng backend cổng `1880` và MQTT cổng `1883` trên LAN. Bộ chạy Wokwi dùng backend cổng `18880` và MQTT cổng `18883` trên loopback. Nếu dùng script thiết lập và nạp mạch, truyền cùng cổng bằng `.\setup-device.ps1 -DashboardPort 1882`.

Nếu dùng **Mosquitto Docker** thay Aedes, chạy `npm run broker:config` trong `backend/`, đặt `$env:MQTT_PUBLISHED_HOST = '192.168.1.37'` rồi chạy `docker compose up --build`. Backend trong Compose trỏ tới `mqtt://mqtt:1883`. Xem [cấu hình Docker](setup.md#4-mosquitto-bằng-docker-compose).

## Đọc kết quả chẩn đoán

| Kiểm tra | Kết quả cần thấy |
| --- | --- |
| GET `/api/v1/health` | `mqtt_connected:true` |
| GET `/api/v1/devices/:id` | `connection:online`, `state.schema_version:2`, `state.idle_sample` có ít nhất một góc và chất lượng `OK` |
| START kiểu `measurement_only` | ACK `accepted` trong preflight; ACK `applied` khi có mẫu ổn định đủ điều kiện và đúng session |
| Telemetry của một MPU | Một phần tử `pitch_deg` có số, các kênh chưa có dữ liệu là `null`; cung và độ lệch chưa hợp lệ |
| STOP | ACK `applied` và sau đó phiên có `final.is_final:true`, `meta.storage_status:saved` |

Dùng API với Bearer token đọc cục bộ từ `backend/.env` hoặc dùng Dashboard connected. Khi chỉ có một MPU, thời gian hợp lệ của phép đo bốn điểm bằng 0 và phần còn lại nằm trong `invalid_ms`. Firmware vẫn ghi nhận được góc và lưu kết quả phiên chẩn đoán. Outbox RAM thử gửi lại bản tổng kết và sự kiện khoảng thiếu dữ liệu trong cùng boot đến khi backend nhận lưu. Mất nguồn sẽ mất phần còn trong hàng đợi.

## Lấy mốc với bốn MPU trên mạch thật

1. Gắn và xác nhận đúng bốn kênh P1–P4. Dùng số đo thật d12/d23/d34, bật `SPT_MOUNTING_CONFIRMED` rồi nạp firmware đã build cho `esp32dev`.
2. Chờ Dashboard báo đủ bốn cảm biến, chỉnh cách ngồi theo hướng dẫn, đánh dấu xác nhận và bấm **Lưu tư thế mục tiêu**. ESP32 tự thu đủ 5 giây ổn định với tối đa 2° dao động trên từng kênh. Nếu kênh bị thiếu, mẫu bị gián đoạn hoặc dao động vượt ngưỡng, cửa sổ ổn định bắt đầu lại.
3. Bấm **Bắt đầu kiểm tra**. Firmware gửi hình học cung, độ lệch Pitch P1 so với tư thế đã lưu và phân bố thời gian theo độ lệch. Backend kiểm tra dữ liệu theo mốc và cấu hình đã chốt lúc bắt đầu phiên. ESP32 lưu mốc vào NVS để dùng lại sau khi khởi động.

ESP32 giữ tối đa 256 cụm dữ liệu trong RAM trong lúc chờ backend xác nhận đã nhận. Khi mất nguồn, các cụm chưa được xác nhận sẽ mất.

### Motor rung 3 chân

Firmware mặc định dùng GPIO25, active HIGH: `SPT_VIBRATION_PIN` và `SPT_VIBRATION_ACTIVE_HIGH` có thể override trong `device_config.local.h`; đặt `SPT_VIBRATION_ENABLED=0` để công bố không hỗ trợ. Nối GND chung, chân IN vào GPIO25, và VCC theo thông số module 3–5.3 V. Xác nhận IN nhận mức logic 3.3 V của ESP32. Không cấp dòng motor từ GPIO; module phải có tầng driver phù hợp hoặc dùng driver/nguồn ngoài theo tài liệu phần cứng.

`SET_REMINDER` mặc định cho kiểm thử được bật: trigger 5°, release 4°, hold 0 ms, cooldown 1000 ms, pulse 200 ms; vì hold bằng 0, cluster hợp lệ đầu tiên ở trigger trở lên đủ điều kiện rung. Chỉ auto-reminder dùng cờ `enabled`; đặt false sẽ tắt rung tự động dù vượt ngưỡng, nhưng `TEST_VIBRATION` vẫn hoạt động. Chỉ kích hoạt auto-reminder trong phiên reference có metric hợp lệ. Cấu hình mới được ghi/đọc xác nhận từ NVS trước ACK applied; preset NVS cũ 15°/10°/30 giây được nâng một lần sang preset test, cấu hình NVS tùy chỉnh khác được giữ nguyên. `TEST_VIBRATION` phát một xung hữu hạn 20–1000 ms; retry cùng command ID không tạo xung thứ hai. Auto reminder xử lý ở luồng cluster, không đợi MQTT receipt; invalid metric, gap hoặc STOP reset bộ đếm và dừng rung. Sau mỗi xung tự động, firmware xếp event reminder đã xác nhận rung vào outbox và retry cùng message ID đến receipt `stored`; STOP đợi event được xếp vào outbox trước khi ACK applied.

Firmware có tùy chọn xác minh TLS bằng `SPT_MQTT_CA_CERT` với tên DNS broker khớp chứng chỉ; triển khai Internet cần broker TLS, HTTPS và kiểm thử riêng.

Kiểm thử thay đổi: từ `hardware/firmware`, chạy `pio run -e esp32dev`; từ `backend`, chạy `npm test`. `node tests/firmware/run-tests.js` kiểm tra circular mean, xử lý gap và cửa sổ reference bằng native C++.
