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

## Cấu trúc dự án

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
