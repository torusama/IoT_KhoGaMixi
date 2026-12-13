<div align="center">

# Smart Posture Tracker

### Hệ thống IoT theo dõi tư thế ngồi

Theo dõi chuyển động lưng trên mô hình 2D và 3D, lưu phiên đo và xem tư thế thay đổi theo thời gian.

[![English](https://img.shields.io/badge/Language-English-2563eb?style=for-the-badge)](README.md)
[![Tiếng Việt](https://img.shields.io/badge/Ngôn%20ngữ-Tiếng%20Việt-236654?style=for-the-badge)](README.vi.md)

![ESP32](https://img.shields.io/badge/ESP32-000000?logo=espressif&logoColor=white)
![Arduino](https://img.shields.io/badge/Arduino-00878F?logo=arduino&logoColor=white)
![MQTT](https://img.shields.io/badge/MQTT-660066?logo=mqtt&logoColor=white)
![Node-RED](https://img.shields.io/badge/Node--RED-8F0000?logo=nodered&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-DD2C00?logo=firebase&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black)

[Tổng quan](#tong-quan) · [Tính năng](#tinh-nang) · [Hình ảnh](#hinh-anh) · [Kiến trúc](#kien-truc) · [Chạy thử](#chạy-thử) · [Kiểm thử](#kiem-thu) · [Tài liệu](#tai-lieu)

</div>

---

<a name="tong-quan"></a>

## Tổng quan

Smart Posture Tracker đọc góc nghiêng từ bốn cảm biến đặt dọc lưng. Hệ thống dựng mô hình lưng ước lượng, hiển thị số đo trực tiếp và so sánh tư thế trong phiên đo với mốc do người dùng lưu. Đây là đồ án IoT phục vụ quan sát tư thế và chuyển động. Mô hình và nhận xét AI được dùng để xem lại tư thế. Xem [giả định của mô hình hình học](docs/geometry.md).

| Tab | Chức năng |
| --- | --- |
| **Tổng quan** (`/spt/dashboard`) | Xem mô hình 2D/3D, số đo và trạng thái cảm biến trực tiếp. Bắt đầu hoặc kết thúc phiên. |
| **Lịch sử** (`/spt/history`) | Xem phiên mới nhất ở đầu, lọc theo ngày, bấm vào từng dòng để mở biểu đồ, các khoảng mất dữ liệu, sự kiện và thông tin đo. |
| **Tiến trình** (`/spt/progress`) | So sánh các phiên đã lưu qua bộ lọc, biểu đồ và đánh giá AI khi đã cấu hình. |
| **Cài đặt** (`/spt/settings`) | Ghép ESP32 trong chế độ tài khoản, hiệu chỉnh tư thế và quản lý các lựa chọn nhắc nhở hoặc email. |
| **Demo** (`/spt/demo`) | Thử mô hình bằng góc cảm biến giả lập và tạo phiên mẫu lưu trên trình duyệt. |

<a name="tinh-nang"></a>

## Tính năng

- **Mô hình tư thế bốn điểm.** P1–P4 chạy từ lưng trên xuống lưng dưới. Hai chế độ xem 2D và 3D dùng chung số đo và mô hình hình học. Hệ thống dùng khoảng cách lắp thực tế khi đã cấu hình.
- **Mốc tư thế cá nhân.** Phần hướng dẫn lấy mốc chờ cả bốn cảm biến có dữ liệu ổn định. Phiên có mốc dùng RMS của độ lệch góc bốn cảm biến. Phiên cũ dùng một cảm biến giữ nguyên đại lượng đã lưu.
- **Phiên đo có xác nhận.** Backend kiểm tra xác nhận lệnh và trạng thái lưu bản tổng hợp cuối. Biểu đồ hiển thị thời gian đo hợp lệ cùng các khoảng mất dữ liệu.
- **Nhắc nhở và phân tích.** Firmware hỗ trợ điều khiển rung. Chế độ tài khoản có thể gửi email qua SMTP. Tab Tiến trình dùng NVIDIA để tạo đánh giá khi đã cấu hình dịch vụ.
- **Tài khoản và lưu trữ.** Có thể chạy local với kho tệp. Firebase bổ sung đăng nhập, ghép thiết bị, lịch sử theo từng tài khoản và thông báo ghép nối.

<a name="hinh-anh"></a>

## Hình ảnh

<table>
  <tr><th>Mô hình tư thế 2D</th><th>Mô hình tư thế 3D</th></tr>
  <tr>
    <td width="50%"><img src="material/2D-vid.gif" alt="Đường lưng 2D thay đổi theo góc cảm biến" width="100%"></td>
    <td width="50%"><img src="material/3D-vid.gif" alt="Mô hình tư thế 3D xem được từ nhiều góc" width="100%"></td>
  </tr>
  <tr><th>Biểu đồ cảm biến</th><th>Phân tích phiên</th></tr>
  <tr>
    <td><img src="material/bieu-do-vid.gif" alt="Biểu đồ bốn cảm biến cập nhật trực tiếp" width="100%"></td>
    <td><img src="material/bieu-do-1.png" alt="Biểu đồ phân tích các phiên đã lưu" width="100%"></td>
  </tr>
  <tr><th>Tổng quan</th><th>Đánh giá AI</th></tr>
  <tr>
    <td><img src="material/bieu-do-tong.png" alt="Giao diện Tổng quan và số đo cảm biến" width="100%"></td>
    <td><img src="material/danh-gia-ai.png" alt="Đánh giá AI dựa trên thống kê các phiên" width="100%"></td>
  </tr>
</table>

<a name="kien-truc"></a>

## Kiến trúc

```mermaid
flowchart LR
    MPU[4 cảm biến MPU6050] -->|I²C| TCA[TCA9548A]
    TCA -->|I²C| ESP[Firmware ESP32]
    ESP --> MOTOR[Motor rung]
    ESP <-->|MQTT v2| BROKER[Broker MQTT]
    SIM[Simulator MQTT] <-->|MQTT v2| BROKER
    BROKER <-->|MQTT v2| API[Backend Node-RED]
    API <--> STORE[(Tệp hoặc Firebase RTDB)]
    API <--> AUTH[Firebase Authentication]
    API --> SMTP[SMTP]
    API <-->|REST và SSE| WEB[Máy chủ FlowFuse Dashboard]
    WEB <--> AI[NVIDIA API]
    BROWSER[Trình duyệt] <-->|HTTP| WEB
```

Firmware gom mẫu, tính số đo và điều khiển rung tại mạch. Broker MQTT chuyển telemetry, lệnh, xác nhận và bản tổng hợp đến backend Node-RED. Backend lưu phiên vào tệp hoặc Firebase RTDB, cung cấp lịch sử qua REST và dữ liệu xem trước qua SSE. Dashboard dùng báo cáo phiên để tạo yêu cầu đánh giá NVIDIA khi đã cấu hình. Xem [kiến trúc hệ thống](docs/architecture.md), [giao thức MQTT](docs/mqtt-contract.md) và [ghi chú bộ đệm](docs/reference/telemetry-cache.md).

Simulator thay thế ESP32 trên đường truyền MQTT để kiểm tra hệ thống. Tab Demo tạo phiên riêng trên trình duyệt và dùng luồng phân tích xem trước của Dashboard.

## Chạy thử

Cài **Node.js từ 22.9** và npm. Chạy các lệnh PowerShell từ thư mục gốc repo.

### 1. Xem Demo trên trình duyệt

```powershell
npm ci --prefix frontend/dashboard
npm run demo --prefix frontend/dashboard
```

Mở [trang Demo](http://127.0.0.1:1881/spt/demo), làm theo các bước, nhập đủ bốn góc và lưu mốc Demo. Bắt đầu rồi kết thúc phiên, hoặc chọn **Tạo 14 phiên ngẫu nhiên** để thử bộ lọc và biểu đồ. Nếu máy đã cấu hình Firebase, có thể đặt `$env:ACCOUNT_ENABLED = 'false'` trong terminal chạy Demo để mở các trang còn lại ở chế độ local.

Để thử riêng phần dựng hình, chạy `node frontend/geometry-demo/serve.js` và mở [Demo hình học](http://127.0.0.1:1882/frontend/geometry-demo/).

### 2. Chạy toàn bộ luồng MQTT bằng simulator trên Windows

```powershell
.\run-web.ps1 -Simulator
```

Script chạy broker, backend, simulator và Dashboard connected. Mở [Tổng quan](http://127.0.0.1:1881/spt/dashboard) để xem số đo và thử ghi một phiên. Nếu chạy thử local, dùng `ACCOUNT_ENABLED=false` và `STORE_DRIVER=file` trong `backend/.env`. Script tạo cấu hình local khi chưa có tệp và giữ cấu hình đã đặt. Dừng bằng `.\stop-web.ps1` trước khi đổi chế độ. Log nằm trong `.runtime/services/`. Xem [hướng dẫn chạy riêng từng tiến trình](docs/setup.md) nếu cần xem log broker hoặc kiểm tra API.

### 3. Kết nối ESP32 thật trên Windows

1. Đấu theo [hướng dẫn phần cứng](hardware/README.md). Cấu hình mặc định dùng ESP32 Dev Module, SDA GPIO21, SCL GPIO22, TCA9548A địa chỉ `0x70` và mỗi MPU6050 địa chỉ `0x68`. Đấu P1–P4 theo thứ tự vào kênh 0–3. Kiểm tra bảng nối dây và nguồn trong hướng dẫn để khớp với module đang dùng.
2. Cắm USB có dây dữ liệu, mở PowerShell với quyền Administrator và chạy `.\setup-device.ps1`. Script cập nhật cấu hình Wi-Fi/MQTT, nạp firmware, khởi động web và kiểm tra heartbeat. Dùng `-Port COM3` để chọn board hoặc `-PromptWifiPassword` để nhập lại mật khẩu Wi-Fi.
3. Các lần sau chạy `.\run-web.ps1`. Nếu ESP32 chưa kết nối, kiểm tra IPv4 LAN, Wi-Fi 2,4 GHz và broker. Dùng `-MqttHost <LAN_IPV4>` khi có nhiều kết nối. Chạy lại setup khi đổi Wi-Fi hoặc IP LAN.
4. Mở [Tổng quan](http://127.0.0.1:1881/spt/dashboard). Nếu bật tài khoản, ghép ESP32 trước khi đo. Khi đủ bốn cảm biến, lưu mốc rồi ghi một phiên. Kiểm tra bản tổng hợp trong [Lịch sử](http://127.0.0.1:1881/spt/history) và mở [Tiến trình](http://127.0.0.1:1881/spt/progress) để so sánh các phiên.

Nạp lại thủ công bằng `.\firmware.ps1 -Task Upload -Port COM3`. Mở Serial 115200 bằng `.\firmware.ps1 -Task Monitor -Port COM3`. Xem [tích hợp thiết bị thật](docs/device-integration.md) để kiểm tra một MPU, đủ bốn MPU và xác nhận lưu bản tổng hợp.

### Cấu hình và cổng

| Cổng mặc định | Dịch vụ |
| --- | --- |
| TCP `1883` | Broker MQTT, ESP32 truy cập qua Wi-Fi. |
| HTTP `1880` | Backend REST/SSE dưới `/api/v1`. |
| HTTP `1881` | Dashboard dưới `/spt`. Có thể đổi bằng `-DashboardPort` với script Windows. |
| HTTP `1882` | Demo hình học độc lập. |

Credential local nằm trong `backend/.env` và `hardware/firmware/include/device_config.local.h`. Chế độ tài khoản cần `STORE_DRIVER=firebase`, `ACCOUNT_ENABLED=true` và cấu hình Authentication cùng Realtime Database. Email cần SMTP. Đánh giá AI cần khóa NVIDIA. Xem [mẫu biến môi trường](backend/.env.example), [cấu hình tài khoản](docs/accounts.md) và [cấu hình AI](docs/reference/analytics-and-ai.md#đánh-giá-ai-bằng-nvidia-và-danh-sách-key).

<a name="kiem-thu"></a>

## Kiểm thử

```powershell
npm ci --prefix backend
npm ci --prefix frontend/dashboard
npm run build --prefix frontend/dashboard
npm test --prefix backend
npm test --prefix frontend/dashboard
node tests/firmware/run-tests.js
```

Kiểm thử C++ trên máy cần `g++`. Build ESP32 bằng `.\firmware.ps1 -Task Build` trên Windows hoặc `pio run -d hardware/firmware -e esp32dev` với PlatformIO. Bộ test Firebase Emulator cần JDK 21 trở lên. Xem [hướng dẫn kiểm thử](tests/README.md) để chạy các luồng Chrome và dữ liệu kiểm thử.

Để ghi thí nghiệm trên mạch thật, chạy `npm run experiment -- --device esp32_01 --seconds 60` trong `backend/`. Logger xuất CSV và JSON cho tần suất mẫu, dữ liệu thiếu và sai số tham chiếu khi đặt phẳng. Phép thử đặt phẳng kiểm tra một điều kiện tham chiếu. Xem [hướng dẫn logger](backend/README.md) và [kế hoạch nghiệm thu](docs/PLAN.md).

<a name="tai-lieu"></a>

## Tài liệu

| Chủ đề | Tham khảo |
| --- | --- |
| Cài đặt và phần cứng | [Cài đặt](docs/setup.md) · [Đấu dây và firmware](hardware/README.md) · [Tích hợp ESP32](docs/device-integration.md) |
| Backend, giao diện và giao thức | [Backend](backend/README.md) · [Dashboard](frontend/dashboard/README.md) · [API REST/SSE](docs/api.md) · [MQTT v2](docs/mqtt-contract.md) |
| Hình học và phân tích | [Mã hình học dùng chung](shared/geometry/) · [Dựng ba cung](docs/geometry.md) · [Quy tắc phân tích](docs/analytics.md) · [Tiến trình và AI](docs/reference/analytics-and-ai.md) |
| Hồ sơ dự án | [Mục lục tài liệu](docs/README.md) · [Kiểm thử](tests/README.md) · [Nhật ký phát triển](report/README.md) · [Ảnh và video](material/) |
