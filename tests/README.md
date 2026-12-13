# Kiểm thử Smart Posture Tracker

[Trang chính](../README.md) · [Cài đặt](../docs/setup.md) · [Tiêu chí nghiệm thu](../docs/PLAN.md) · [Kết quả theo ngày](../report/README.md)

## Chuẩn bị

Chạy từ gốc repo bằng Node.js ≥ 22.9 và npm.

```powershell
npm ci --prefix backend
npm ci --prefix frontend/dashboard
```

## Kiểm tra theo thành phần

| Lệnh | Nội dung |
|---|---|
| `npm run check --prefix backend` | Kiểm tra cú pháp JavaScript và JSON |
| `npm test --prefix backend` | Logic, API, MQTT, lưu trữ, Node-RED với simulator và toàn bộ test hình học |
| `node --test tests/geometry/*.test.js` | Chỉ kiểm tra hình học, ca A–K, adapter, đơn vị, mất mẫu và widget từ nguồn |
| `node tests/geometry/write-example.js` | Tạo lại `tests/geometry/example-output.json` để xem cục bộ |
| `npm test --prefix frontend/dashboard` | Trạng thái, biểu đồ, 3D, thông báo, dữ liệu trực tiếp và truy vấn phân tích |
| `npm run build --prefix frontend/dashboard` | Xác nhận tạo được flow từ mã nguồn |
| `node tests/firmware/run-tests.js` | Biên dịch và chạy C++ trên máy với g++ và shim Arduino |
| `pio run -d hardware/firmware -e esp32dev` | Build firmware bằng PlatformIO theo [cấu hình thiết bị](../hardware/README.md) |

## Firebase Emulator

Cài JDK từ 21, kiểm tra `java -version` và dừng emulator đang chiếm cổng. Chạy `npm run test:firebase --prefix backend`. Script dựng Auth và Database trên project `demo-spt`, tạo flow Dashboard từ nguồn rồi chạy lần lượt các bộ test dùng chung emulator. Bộ test thông thường bỏ qua các ca cần emulator khi chưa bật môi trường đó.

Nếu log dừng ở `Loading palette nodes` rồi hết thời gian lúc khởi động Node-RED trên Windows, có thể bật cache biên dịch trong terminal hiện tại rồi chạy lại lệnh bị lỗi.

```powershell
$env:NODE_COMPILE_CACHE = Join-Path $env:TEMP 'spt-node-cache'
```

## Chrome và cập nhật khi lưu

Mở `npm run demo --prefix frontend/dashboard` ở một terminal. Mở terminal PowerShell thứ hai tại gốc repo để chạy từng kịch bản.

```powershell
$env:SPT_DASHBOARD_MODE = 'demo-calibration'
npm run test:browser --prefix frontend/dashboard
Remove-Item Env:SPT_DASHBOARD_MODE
```

Thay chế độ bằng `demo-sampling`, `demo-tab`, `overview-trends` hoặc `chart-layout` để kiểm tra các luồng tương ứng. Đặt `CHROME_PATH` khi Chrome ở vị trí riêng và `SPT_DASHBOARD_ORIGIN` khi đổi địa chỉ web. Ảnh thử nằm tại `.runtime/dashboard-review/`. Chạy `npm run test:reload --prefix frontend/dashboard` để kiểm tra watcher trên bản sao tạm.

Chế độ `connected` cần backend và simulator kịch bản `exercise`. Chế độ `diagnostic` gửi lệnh bắt đầu và kết thúc phiên trên thiết bị thật. Kiểm tra ID trước khi chạy. Kết quả mô phỏng và test C++ trên máy chỉ bao phủ phần mềm. Đối chiếu riêng cảm biến, đồ gá, motor và kết nối qua hai mạng theo [kế hoạch](../docs/PLAN.md).
