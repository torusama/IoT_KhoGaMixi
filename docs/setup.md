# Cài đặt và vận hành

[Trang chính](../README.md) · [Phần cứng](../hardware/README.md) · [Tài khoản](accounts.md) · [Kiểm thử](../tests/README.md)

## Chọn cách chạy

Cài Node.js ≥ 22.9 và npm. Các lệnh PowerShell bắt đầu tại gốc repo, trừ nơi ghi rõ thư mục khác. Chỉ chạy một bộ dịch vụ trên cùng cổng.

| Mục tiêu | Lệnh | Kết quả |
|---|---|---|
| Thử giao diện độc lập | `npm ci --prefix frontend/dashboard` rồi `npm run demo --prefix frontend/dashboard` | [Demo](http://127.0.0.1:1881/spt/demo) với lịch sử riêng trên trình duyệt |
| Thử toàn bộ luồng bằng simulator trên Windows | `.\run-web.ps1 -Simulator` | MQTT 1883, Node-RED 1880, simulator và [Dashboard 1881](http://127.0.0.1:1881/spt/dashboard) |
| Kết nối ESP32 đã nạp firmware | `.\run-web.ps1` | Broker trên mạng LAN và Dashboard connected |

Script Windows cài gói còn thiếu và tạo `backend/.env` khi chưa có. Để thử cục bộ, dùng `ACCOUNT_ENABLED=false` và `STORE_DRIVER=file`. Nếu máy đã cấu hình Firebase, kiểm tra driver và thiết bị trước khi tạo phiên. Xem log trong `.runtime/services/`. Dừng bằng `.\stop-web.ps1` trước khi đổi chế độ. Dùng `-DashboardPort 1884` nếu 1881 bận, `-MqttHost` để chỉ định IPv4 máy chạy broker. Dừng tiến trình chạy trực tiếp bằng Ctrl+C.

## Chạy thủ công với simulator

Từ thư mục gốc:

```powershell
Set-Location backend
npm ci
npm run configure
npm run broker
```

`configure` tạo `.env` với token/password ngẫu nhiên, không ghi đè tệp đã có và không in secret. Broker Aedes mặc định nghe trên `127.0.0.1:1883`, có xác thực và ACL riêng backend/device. `.env`, `.runtime/`, cache và node_modules không commit.

Trong terminal thứ hai, tại `backend/`:

```powershell
npm start
```

Trong terminal thứ ba, tại `backend/`:

```powershell
npm run simulator
```

Trong terminal thứ tư tại gốc repo, chạy `npm ci --prefix frontend/dashboard` rồi `npm run connected --prefix frontend/dashboard`.

Node-RED phục vụ `http://127.0.0.1:1880/api/v1/`. Editor mặc định tắt. Muốn xem flow trong môi trường local, đặt `ENABLE_EDITOR=true` trong `.env`, restart và mở `/editor`. Khi bind ngoài loopback, editor cần user/bcrypt hash qua `NODE_RED_ADMIN_*`; tạo hash bằng `npx node-red admin hash-pw`. Không mở editor không bảo vệ ra Internet.

Kiểm tra trong PowerShell tại `backend/`:

```powershell
$apiToken = ((Get-Content .env | Where-Object { $_ -like 'API_TOKEN=*' }) -split '=', 2)[1]
$headers = @{ Authorization = "Bearer $apiToken" }
Invoke-RestMethod http://127.0.0.1:1880/api/v1/health -Headers $headers
Invoke-RestMethod http://127.0.0.1:1880/api/v1/devices -Headers $headers
```

Chờ `ready:true` và `mqtt_connected:true`. Xem [API](api.md) để bắt đầu phiên, kiểm tra trạng thái lệnh và kết thúc phiên. Với `STORE_DRIVER=file`, lịch sử nằm tại `backend/.runtime/store.json` nếu chưa đặt `STORE_FILE`.

## Thiết lập ESP32 trên LAN

Đọc [sơ đồ đấu dây](../hardware/README.md) trước khi cấp nguồn. Máy và ESP32 cần liên lạc được qua LAN, ESP32 dùng Wi-Fi 2,4 GHz. Tắt simulator cùng ID trước khi kết nối mạch thật.

### Tự động trên Windows

Trên Windows, cắm USB và chạy `.\setup-device.ps1` ở thư mục gốc bằng **PowerShell Administrator**. Script lấy IPv4 và SSID đang dùng, đồng bộ credential MQTT, cài driver CP210x và cấu hình firewall LAN, nạp firmware rồi kiểm tra heartbeat. Script dùng lại mật khẩu đã lưu khi SSID trùng khớp và hỏi qua ô nhập ẩn khi cần. Chạy lại script khi IP hoặc Wi-Fi đổi. Dùng `.\stop-web.ps1` để dừng các dịch vụ nền. Ví dụ chọn cổng và nhập lại mật khẩu bằng `.\setup-device.ps1 -Port COM3 -PromptWifiPassword`.

### Nạp thủ công bằng PlatformIO

Sau `npm run configure` tại `backend/`, đặt `MQTT_LISTEN_HOST` cho Aedes và `MQTT_URL` cho Node-RED cùng trỏ đến IPv4 của máy chạy broker, ví dụ `192.168.1.37` và `mqtt://192.168.1.37:1883`. Cho phép TCP 1883 trong LAN. Khởi động broker, backend và dashboard như phần chạy thủ công, bỏ bước simulator.

Sao chép `hardware/firmware/include/device_config.example.h` thành `device_config.local.h` trong cùng thư mục. Điền SSID/mật khẩu Wi-Fi, IPv4 LAN của máy chạy broker vào `SPT_MQTT_HOST`, cùng `SPT_DEVICE_ID` và `SPT_DEVICE_MQTT_PASSWORD` tương ứng với `DEVICE_ID` và `DEVICE_MQTT_PASSWORD` trong `backend/.env`. Git bỏ qua tệp cấu hình firmware cục bộ. Firmware dùng device ID làm cả client ID lẫn username.

Giữ `SPT_MOUNTING_CONFIRMED=false` để thử mạch. Với TCA ở `0x70`, bốn vị trí dùng kênh theo `SPT_TCA_CHANNELS`. Khi TCA không có mặt lúc khởi động, firmware thử một MPU nối thẳng trên GPIO21/22 và mặc định báo mẫu đó ở P4; có thể chọn vị trí bằng `SPT_DIRECT_SENSOR_INDEX`. Khi xác nhận đồ gá, điền **ba khoảng cách đo thật** vào `SPT_DISTANCES_MM` theo thứ tự d12/d23/d34 trước khi bật `SPT_MOUNTING_CONFIRMED`.

```powershell
# Từ thư mục gốc; chọn cổng ESP32 bằng pio device list.
.\firmware.ps1 -Task Upload -Port COM10
.\firmware.ps1 -Task Monitor -Port COM10
```

Serial hiển thị nguồn dữ liệu `TCA9548A` hoặc `direct MPU diagnostic`, kết quả khởi tạo từng MPU, trạng thái Wi-Fi và `MQTT connected (v2)`. SensorTask giữ chu kỳ 20 ms và chỉ gửi vào bounded queue timeout 0; ProcessingTask gom 5 mẫu/cluster. Mất mẫu, cụm dở dang hoặc tràn cache được báo bằng cờ gap và counter trong state.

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

3. Bắt đầu phiên có mốc, kiểm tra độ lệch RMS của bốn cảm biến và phân bố thời gian. Bấm kết thúc rồi kiểm tra bản tổng kết cuối. Xem [vòng đời phiên](architecture.md) và [mốc theo tài khoản](accounts.md).

## Firebase Emulator

Cần JDK **21** để chạy CLI/emulator đã khóa trong devDependencies. Nếu `java -version` vẫn chọn Java 8, đặt JAVA_HOME tới JDK 21 và đưa `JAVA_HOME/bin` lên đầu PATH cho terminal này. Không cần đăng nhập Firebase để dùng project demo.

```powershell
Set-Location backend
npm run emulators
```

Đổi `.env` của backend:

```dotenv
STORE_DRIVER=firebase
FIREBASE_PROJECT_ID=demo-spt
FIREBASE_DATABASE_URL=https://demo-spt-default-rtdb.firebaseio.com
FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000
```

Khởi động lại backend. Host emulator không có tiền tố HTTP. Để thử đăng nhập và ghép ESP32, xem thêm [chế độ tài khoản](accounts.md). Cấu hình và rules nằm ở `backend/integrations/firebase/`. Dùng export/import nếu cần giữ dữ liệu Emulator qua các lần chạy.

## Firebase RTDB thật

Tạo database dành cho đồ án, lấy chính xác project ID và Database URL từ Firebase Console. Cấu hình `.env`:

```dotenv
STORE_DRIVER=firebase
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_DATABASE_URL=https://your-instance.REGION.firebasedatabase.app
GOOGLE_APPLICATION_CREDENTIALS=secrets/firebase-admin.json
```

Bỏ `FIREBASE_DATABASE_EMULATOR_HOST` khỏi cả `.env` và environment của terminal. Với đường dẫn trên, đặt khóa tài khoản dịch vụ vào `backend/secrets/firebase-admin.json` trên máy chạy backend. Đường dẫn tương đối được tính từ `backend` và thư mục `secrets/` nằm ngoài Git. Nếu dùng Application Default Credentials đã cấp quyền, hãy bỏ dòng `GOOGLE_APPLICATION_CREDENTIALS`. Rules đi kèm từ chối client đọc/ghi; frontend đi qua API có xác thực, Admin SDK thực hiện ghi. Áp dụng rules vào đúng database đồ án, không ghi đè rules của ứng dụng khác.

Adapter bảo toàn null/collection rỗng của JSON bằng marker nội bộ `__spt_type__` trong RTDB; API tự giải mã, frontend vẫn nhận null/array/object như contract. Không sửa marker bằng tay hoặc dùng khóa này trong payload.

Chỉ một instance backend điều phối cùng bộ thiết bị. Chuyển driver không tự di chuyển lịch sử từ file sang Firebase. `storage_driver` trong metadata cho biết adapter đã dùng; Firebase Emulator cũng dùng driver firebase nhưng không phải cloud thật.

## Khi triển khai ngoài LAN

Broker Aedes đi kèm phục vụ phát triển. Với `NODE_ENV=production`, dùng Firebase thật và broker MQTT có TLS, xác thực và ACL theo [giao thức](mqtt-contract.md). Cấu hình `mqtts://`, CA và tên DNS khớp chứng chỉ ở cả hai đầu. Đưa Dashboard và API sau HTTPS, giới hạn origin và giữ khóa quản trị trên máy chủ. Kiểm thử lại kết nối trước khi sử dụng.
