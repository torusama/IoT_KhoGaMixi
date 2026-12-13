# 30/11/2026 — Tự nhận Wi-Fi và địa chỉ LAN khi thiết lập ESP32

[Nhật ký thay đổi](README.md) · `4e56243` · `ac2f16e`

## Thay đổi

- Thêm script chạy backend trên Windows.
- Tự nhận SSID và địa chỉ IPv4 của máy chạy broker, dùng chung thông tin mạng khi thiết lập thiết bị và khởi động web.

## Kết quả và kiểm tra

Cập nhật kiểm thử thiết lập thiết bị trong `tests/backend/device-setup.test.js`. Khi đổi mạng cần xác nhận lại địa chỉ broker.
