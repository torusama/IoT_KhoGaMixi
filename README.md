<div align="center">

# Smart Posture Tracker

### Hệ thống IoT theo dõi tư thế ngồi

Theo dõi chuyển động lưng với ESP32 và bốn cảm biến MPU6050, xem mô hình 2D và 3D trực tiếp, lưu phiên đo và phân tích thay đổi theo thời gian.

![ESP32](https://img.shields.io/badge/ESP32-000000?logo=espressif&logoColor=white)
![Arduino](https://img.shields.io/badge/Arduino-00878F?logo=arduino&logoColor=white)
![MQTT](https://img.shields.io/badge/MQTT-660066?logo=mqtt&logoColor=white)
![Node-RED](https://img.shields.io/badge/Node--RED-8F0000?logo=nodered&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-DD2C00?logo=firebase&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black)

**Đồ án IoT · ESP32 · Trực quan hóa tư thế**

[Chạy thử](#chạy-thử) · [Tài liệu](docs/README.md) · [Nhật ký thay đổi](report/README.md) · [Kiểm thử](tests/README.md)

</div>

---

## Tổng quan

Smart Posture Tracker thu nhận góc nghiêng từ bốn cảm biến đặt dọc lưng. Hệ thống dựng đường cong ước lượng, hiển thị chuyển động trên dashboard và so sánh số đo với tư thế người dùng đã lưu. Các phiên hoàn tất có thể được xem lại qua biểu đồ, thống kê và nhận xét AI.

## Mô hình tư thế 2D và 3D

Hai mô hình cùng sử dụng số đo P1–P4. Mô hình 2D giúp quan sát đường cong và vị trí cảm biến. Mô hình 3D giúp xem tư thế từ nhiều góc nhìn.

<table>
  <tr><th>Mô hình 2D</th><th>Mô hình 3D</th></tr>
  <tr>
    <td width="50%"><img src="material/2D-vid.gif" alt="Chuyển động của mô hình tư thế 2D" width="100%"></td>
    <td width="50%"><img src="material/3D-vid.gif" alt="Chuyển động của mô hình tư thế 3D" width="100%"></td>
  </tr>
</table>

Đường cong là mô hình ước lượng bề mặt lưng, phục vụ theo dõi tư thế và không dùng để chẩn đoán y khoa. Xem [cách dựng ba cung](docs/geometry.md).

## Tính năng

- **Theo dõi trực tiếp** góc nghiêng và tình trạng của bốn cảm biến trên dashboard.
- **Lưu tư thế mục tiêu** để so sánh số đo với mốc cá nhân.
- **Quản lý phiên đo** với trạng thái bắt đầu, kết thúc và xác nhận lưu dữ liệu.
- **Xem lịch sử và biểu đồ** theo phiên hoặc theo khoảng thời gian.
- **Nhận xét từ AI** dựa trên thống kê các phiên đã chọn khi dịch vụ được cấu hình.
- **Nhắc rung và cảnh báo email** theo cấu hình của thiết bị và tài khoản.
- **Thử Demo** với dữ liệu mô phỏng ngay cả khi chưa kết nối mạch.

## Giao diện

<table>
  <tr><th>Theo dõi tư thế 2D</th><th>Tổng quan phiên đo</th></tr>
  <tr>
    <td width="50%"><img src="material/2D.png" alt="Giao diện theo dõi tư thế 2D" width="100%"></td>
    <td width="50%"><img src="material/bieu-do-tong.png" alt="Tổng quan và biểu đồ phiên đo" width="100%"></td>
  </tr>
  <tr><th>Biểu đồ theo dõi</th><th>Phân tích theo phiên</th></tr>
  <tr>
    <td><img src="material/bieu-do-0.png" alt="Biểu đồ theo dõi tư thế" width="100%"></td>
    <td><img src="material/bieu-do-1.png" alt="Biểu đồ phân tích theo phiên" width="100%"></td>
  </tr>
  <tr><th>Chuyển động biểu đồ</th><th>Đánh giá từ AI</th></tr>
  <tr>
    <td><img src="material/bieu-do-vid.gif" alt="Biểu đồ cập nhật theo chuyển động" width="100%"></td>
    <td><img src="material/danh-gia-ai.png" alt="Nhận xét AI trên dashboard" width="100%"></td>
  </tr>
</table>

## Chạy thử

Cần **Node.js từ 22.9** và npm. Chạy các lệnh trong PowerShell tại thư mục gốc.

### Xem Demo

```powershell
npm ci --prefix frontend/dashboard
npm run demo --prefix frontend/dashboard
```

Mở [trang Demo](http://127.0.0.1:1881/spt/demo), nhập đủ bốn góc và lưu mốc. Bấm **Bắt đầu** rồi **Kết thúc** để tạo phiên, hoặc dùng nút **Tạo 14 phiên ngẫu nhiên** để xem phân tích.

### Chạy toàn hệ thống trên Windows

```powershell
.\run-web.ps1 -Simulator
```

Mở [trang Tổng quan](http://127.0.0.1:1881/spt/dashboard). Script chạy broker, backend, simulator và dashboard. Dùng `.\stop-web.ps1` để dừng. Với ESP32 thật, xem [đấu mạch](hardware/README.md) và [thiết lập thiết bị](docs/setup.md), sau đó chạy `.\run-web.ps1`.

## Kiến trúc

```mermaid
flowchart LR
    MPU[4 cảm biến MPU6050] -->|I²C| TCA[TCA9548A]
    TCA -->|I²C| ESP[ESP32]
    ESP -->|Điều khiển| MOTOR[Motor rung]
    ESP <-->|MQTT v2| BROKER[Broker MQTT]
    SIM[Simulator thiết bị] <-->|MQTT v2| BROKER
    BROKER <-->|MQTT v2| BACKEND[Backend Node-RED]
    BACKEND <-->|Đọc và lưu| STORE[(File hoặc Firebase RTDB)]
    BACKEND <-->|Xác thực tài khoản| AUTH[Firebase Authentication]
    BACKEND <-->|Đánh giá AI| AI[NVIDIA API]
    BACKEND -->|Gửi email| SMTP[Dịch vụ SMTP]
    BACKEND <-->|REST và SSE| DASH[Dashboard Node-RED]
    DASH <-->|HTTP| BROWSER[Trình duyệt]
```

ESP32 đọc cảm biến, tính toán và điều khiển rung tại thiết bị. Broker chuyển dữ liệu, lệnh và xác nhận giữa ESP32 với backend. Backend quản lý phiên và lưu lịch sử. Dashboard chạy riêng, lấy dữ liệu qua API backend rồi hiển thị trên trình duyệt.

Simulator thay nguồn ESP32 khi thử hệ thống. Tab Demo có dữ liệu mô phỏng riêng trong trình duyệt và dùng luồng phân tích riêng của dashboard. Firebase Authentication, Firebase RTDB, NVIDIA và SMTP là các thành phần tùy chọn theo cấu hình. Với phiên thiết bị, backend gọi NVIDIA để tạo đánh giá. Với Demo, dashboard gửi dữ liệu tổng hợp qua luồng riêng để gọi NVIDIA.

| Bạn cần làm gì? | Đọc ở đâu? |
|---|---|
| Đấu ESP32, TCA9548A, bốn MPU6050; kiểm tra chân/kênh/nguồn | [Hướng dẫn phần cứng](hardware/README.md) |
| Nạp firmware, xem Serial, biết vì sao chưa có dữ liệu | [Firmware và kiểm tra mạch](hardware/README.md#4-nạp-firmware-và-kiểm-tra-mạch) |
| Cho ESP32 truy cập broker LAN; hoàn thiện firmware/backend/dashboard | [Tích hợp thiết bị thật và trạng thái đường nhận](docs/device-integration.md) |
| Chạy backend/simulator; cấu hình Firebase hoặc Internet | [Setup](docs/setup.md) |
| Đăng nhập, ghép ESP32 theo tài khoản và cảnh báo email | [Tài khoản Firebase](docs/accounts.md) |
| Xem payload, topic, ACK/state/session/revision v2 | [MQTT contract](docs/mqtt-contract.md) và [JSON mẫu](backend/integrations/mqtt/examples/) |
| Kết nối frontend với backend | [API REST/SSE](docs/api.md) và [dashboard README](frontend/dashboard/README.md) |
| Hiểu đo góc và dựng ba cung | [Giải thích từng bước](docs/F02.1-giai-thich.md), [contract F02.1](docs/F02.1.md) |
| Thử lấy mốc, thống kê phiên hoặc tiếp tục F04/F05 | [Bàn giao F02.2 và F03](docs/F02.2-F03-ban-giao.md) |
| Tra cứu quyết định hợp nhất posture insights | [Quyết định hợp nhất](docs/merge-decisions.md) |
| Xem kiến trúc, phạm vi và nghiệm thu | [Kiến trúc](docs/architecture.md), [PLAN](docs/PLAN.md), [báo cáo F02.1](docs/F02.1-report.md) |

## 1. Đấu mạch theo cấu hình hiện tại

Firmware dùng `board = esp32dev` (ESP32 classic), SDA GPIO21, SCL GPIO22, TCA9548A địa chỉ `0x70`, MPU6050 địa chỉ `0x68`.

```text
ESP32 GPIO21 (SDA) ── TCA SDA
ESP32 GPIO22 (SCL) ── TCA SCL
ESP32 GND ─────────── TCA GND + GND cả bốn MPU6050

TCA kênh 0: SD0 → SDA, SC0 → SCL của P1 (lưng trên)
TCA kênh 1: SD1 → SDA, SC1 → SCL của P2 (giữa trên)
TCA kênh 2: SD2 → SDA, SC2 → SCL của P3 (giữa dưới)
TCA kênh 3: SD3 → SDA, SC3 → SCL của P4 (lưng dưới)
```

Phương án nguồn/I2C trong hướng dẫn là **logic 3.3 V**, dùng các breakout hỗ trợ nguồn tương ứng. Nối chung GND, giữ A0/A1/A2 của TCA ở LOW và AD0 của từng MPU ở LOW. Kiểm tra pull-up/RESET và chân nguồn trên đúng module trước khi cấp điện; không suy ra chân VIN/VCC của mọi breakout là giống nhau. Bảng nối đầy đủ và lưu ý điện áp nằm trong [hardware/README.md](hardware/README.md#2-sơ-đồ-đấu-mạch).

Thứ tự kênh 0→3 trên là mapping người lắp phải thực hiện. Code hiện không tự nhận biết module nào đang ở lưng trên hoặc lưng dưới.

## 2. Chạy dashboard để trải nghiệm — chưa cần ESP32

Yêu cầu Node.js >=22.9. Từ root repository:

```powershell
cd frontend/dashboard
npm ci
npm run build
npm run demo
```

Mở http://127.0.0.1:1881/spt/dashboard. Các trang Nhật ký/Tiến trình/Cài đặt thuộc cùng bản mô phỏng. Nút bắt đầu, mốc và nhắc rung dùng ACK mô phỏng; không điều khiển mạch thật.

Demo toán học riêng: tại root chạy `node frontend/geometry-demo/serve.js`, mở http://127.0.0.1:1882/frontend/geometry-demo/. Hai trang 1881 và 1882 đều cần tiến trình server tương ứng còn chạy. Ctrl+C dừng tiến trình.

### Chạy toàn bộ web bằng một file PowerShell (Windows)

Mở PowerShell tại root repository và chạy:

```powershell
.\run-web.ps1
```

Script tự cài dependency còn thiếu, tạo `backend/.env` nếu chưa có, rồi chạy MQTT broker trên IPv4 LAN, backend API và dashboard connected. Mặc định dành cho **ESP32 thật**, không chạy simulator. Mở http://127.0.0.1:1881/spt/dashboard. IP broker được in khi chạy; đặt IP đó vào `SPT_MQTT_HOST` trong `device_config.local.h`, điền Wi-Fi và credential thiết bị khớp `backend/.env`, rồi nạp firmware. ESP32 và máy tính cần kết nối cùng LAN, và firewall phải cho phép TCP 1883 từ ESP32.

Nếu máy có nhiều kết nối mạng, chỉ định IP: `.\run-web.ps1 -MqttHost 192.168.1.37` (thay bằng IPv4 LAN thực tế). Để chạy dữ liệu mô phỏng, dùng `.\run-web.ps1 -Simulator`. Dừng các dịch vụ bằng `.\stop-web.ps1` trước khi đổi chế độ; simulator dùng cùng device ID sẽ tranh kết nối với ESP32. Log nằm ở `.runtime/services/`. File chạy kiểm tra API và in riêng trạng thái ESP32; `ESP32 OFFLINE` nghĩa là chưa thể bắt đầu theo dõi, dù trang web đã mở được.

### Setup lần đầu cho ESP32 trên Windows

Mở **PowerShell → Run as Administrator**, vào thư mục repo rồi chạy:

```powershell
.\setup-device.ps1
```

Script lấy IPv4 và tên Wi-Fi đang kết nối của máy, điền cấu hình backend và ESP32 rồi nạp firmware. Khi SSID khớp với cấu hình cũ, script dùng lại mật khẩu đã lưu. Khi đổi Wi-Fi, nhập mật khẩu qua ô nhập ẩn. Nếu mật khẩu của cùng SSID đã thay đổi, chạy với `-PromptWifiPassword`. ESP32 cần mạng có băng tần 2,4 GHz. Nếu cần chọn mạng hoặc board cụ thể, dùng `-WifiSsid`, `-MqttHost` hoặc `-Port COMx`.

Quyền Administrator cần để cài driver CP210x và cho phép Node nhận MQTT cổng 1883 từ mạng con cục bộ. Script cài PlatformIO vào `.runtime/firmware-tools` khi cần. Phiên đo được lưu trên máy (`STORE_DRIVER=file`) và các tệp chứa mật khẩu được Git bỏ qua.

Sau khi nạp, script chạy lại backend/web và chờ heartbeat ESP32 tối đa 45 giây. Dòng `ESP32 ... ONLINE (physical firmware)` xác nhận đường truyền mạch thật. Nếu không có cảm biến `OK`, kiểm tra dây I2C. Nếu upload báo không kết nối, thử giữ nút BOOT khi hiện `Connecting...`, rồi thả khi bắt đầu ghi. Lần sau chạy `.\run-web.ps1`. Khi IP LAN hoặc Wi-Fi thay đổi, cắm USB và chạy lại `.\setup-device.ps1` để cập nhật cấu hình và nạp lại tự động.

Nếu driver và cấu hình đã có, nạp lại bằng `.\firmware.ps1 -Task Upload -Port COM3` hoặc mở log bằng `.\firmware.ps1 -Task Monitor -Port COM3` (thay COM3 theo board). Công cụ này dùng ổ đĩa tạm để tránh lỗi PlatformIO khi đường dẫn repo chứa dấu cách hoặc tiếng Việt; ổ tạm được gỡ sau khi lệnh kết thúc.

## 3. Chạy thử đường nhận MQTT/backend bằng simulator

Từ root, mở terminal thứ nhất:

```powershell
cd backend
npm ci
npm run configure
npm run broker
```

Mở hai terminal khác, **đều tại thư mục `backend`**:

```powershell
# Terminal thứ hai
npm start
```

```powershell
# Terminal thứ ba
npm run simulator
```

`configure` tạo `backend/.env` chứa credential local, không ghi đè tệp có sẵn. Mặc định broker bind `127.0.0.1:1883`, backend API bind `127.0.0.1:1880`. Dữ liệu lưu file local, chưa phải Firebase cloud.

Kiểm tra tại terminal thứ tư trong `backend`:

```powershell
$apiToken = ((Get-Content .env | Where-Object { $_ -like 'API_TOKEN=*' }) -split '=', 2)[1]
$headers = @{ Authorization = "Bearer $apiToken" }
Invoke-RestMethod http://127.0.0.1:1880/api/v1/health -Headers $headers
Invoke-RestMethod http://127.0.0.1:1880/api/v1/devices -Headers $headers
```

Kỳ vọng `mqtt_connected=true`, `protocol_version=2` và state của simulator. Simulator cần nhận START trước khi có telemetry. Cách START/STOP và kiểm tra data trong [setup](docs/setup.md#1-chạy-local-không-cần-tài-khoản-cloud). Đây là đường nhận MQTT thật với **thiết bị mô phỏng**, không phải số đo MPU6050.

## 4. Muốn thay simulator bằng ESP32 thật

Làm theo thứ tự trong [hướng dẫn tích hợp](docs/device-integration.md):

1. Cấu hình Wi-Fi và tài khoản thiết bị trong `device_config.local.h`, rồi nạp firmware.
2. Dừng simulator dùng cùng device ID. Khởi động một broker LAN có auth/ACL và trỏ ESP32 cùng backend về broker đó.
3. Chạy Dashboard ở chế độ `connected`. Với một MPU, kiểm tra giá trị pitch lúc IDLE, START/STOP và bản tổng kết phiên chẩn đoán.
4. Xác nhận đủ bốn kênh và khoảng cách lắp thực tế trước khi nghiệm thu đường cong.

## 5. Các cổng và cách kết nối

| Cổng mặc định | Dùng cho | ESP32 có dùng không? |
|---|---|---|
| USB / COMx | Upload và Serial Monitor 115200 | Nạp/debug, không phải đường nhận backend hiện tại |
| TCP 1883 | MQTT broker | Có, qua Wi-Fi; phải cấu hình LAN và credential |
| HTTP 1880 | Backend REST/SSE `/api/v1` | Firmware hiện không gửi HTTP tới đây |
| HTTP 1881 | Dashboard FlowFuse `/spt/dashboard` | Chế độ `connected` đọc backend |
| HTTP 1882 | Demo hình học `/frontend/geometry-demo/` | Không dùng bởi firmware |

## 6. Cấu trúc repository

| Thư mục | Nội dung |
|---|---|
| [hardware](hardware/README.md) | Đấu dây và firmware ESP32 |
| [backend](backend/README.md) | MQTT, Node-RED, lưu trữ và phân tích |
| [frontend](frontend/README.md) | Dashboard và Demo hình học |
| [shared/geometry](shared/geometry/) | Mô hình ba cung và chuyển đổi góc |
| [docs](docs/README.md) | Cài đặt, giao thức và tài liệu kỹ thuật |
| [tests](tests/README.md) | Kiểm thử phần mềm và firmware |
| [report](report/README.md) | Nhật ký thay đổi theo ngày |
| [material](material/) | Ảnh chụp và video giao diện |

## Kiểm thử

```powershell
npm ci --prefix backend
npm ci --prefix frontend/dashboard
npm test --prefix backend
npm test --prefix frontend/dashboard
npm run build --prefix frontend/dashboard
```

Xem [hướng dẫn kiểm thử](tests/README.md) để chạy thêm các bài kiểm tra firmware, Chrome và Firebase Emulator.
