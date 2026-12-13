# 23/11/2026 — Chẩn đoán ESP32 qua MQTT v2

[Nhật ký thay đổi](README.md) · `4a6c6e4`

## Thay đổi

- Bổ sung xác thực MQTT cho ESP32 và luồng chẩn đoán khi chỉ có một MPU.
- Đồng bộ trạng thái cảm biến và chế độ chỉ đo giữa firmware, backend và Dashboard.

## Kết quả và kiểm tra

Thêm kiểm thử ở firmware, backend và trình duyệt. Phiên một MPU chỉ dùng để kiểm tra đường truyền và góc của kênh đang có dữ liệu.
