# 07/11/2026 — Đọc cảm biến và tính góc trên ESP32

[Nhật ký thay đổi](README.md) · `a4e4003`

## Thay đổi

- Tổ chức lại firmware với các tệp triển khai trong `hardware/firmware/src/`.
- Tách khởi tạo cảm biến, đọc MPU, tính góc và xử lý MQTT ra khỏi chương trình chính.

## Kết quả và kiểm tra

Có thể đối chiếu từng bước trong `sensor_setup.cpp`, `mpu_reader.cpp` và `angle_calculator.cpp`. Chưa có số liệu kiểm chuẩn trong thay đổi này.
