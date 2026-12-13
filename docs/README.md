# Tài liệu Smart Posture Tracker

[README tiếng Việt](../README.vi.md) · [Nhật ký thay đổi](../report/README.md) · [Chạy kiểm thử](../tests/README.md)

## Hướng dẫn theo công việc

| Công việc | Tài liệu chính |
|---|---|
| Cài Node.js, chạy Demo, simulator hoặc ESP32 trong LAN, chọn nơi lưu | [Cài đặt và vận hành](setup.md) |
| Nối cảm biến, xác nhận hướng và khoảng cách, tìm lỗi I²C | [Phần cứng](../hardware/README.md) |
| Kiểm tra luồng từ ESP32 đến Dashboard | [Tích hợp ESP32](device-integration.md) |
| Bật tài khoản, ghép thiết bị, hiệu chỉnh và cấu hình SMTP | [Tài khoản và email](accounts.md) |
| Theo dõi một mẫu từ thiết bị đến giao diện và một phiên đến khi lưu xong | [Kiến trúc và phiên đo](architecture.md) |
| Kiểm tra topic, trạng thái, ACK và receipt | [MQTT v2](mqtt-contract.md) |
| Tích hợp client, truy vấn lịch sử và xử lý lỗi | [REST và SSE](api.md) |
| Kiểm tra dấu góc, đơn vị, công thức ba cung và dữ liệu đầu vào | [Hình học](geometry.md) |
| Đọc thống kê theo kỳ, các cửa sổ trước/sau rung và nhận xét AI | [Phân tích](analytics.md) |
| Đối chiếu yêu cầu, tiến độ và tiêu chí nghiệm thu | [Kế hoạch](PLAN.md) |

## Tham chiếu kỹ thuật

- [Phân tích xu hướng và cấu hình AI](reference/analytics-and-ai.md)
- [Bộ đệm telemetry và cấu hình rung](reference/telemetry-cache.md)

## Hồ sơ lưu trữ

- [Quy ước hình học F02.1](archive/F02.1.md) · [Giải thích công thức](archive/F02.1-giai-thich.md) · [Báo cáo kiểm thử](archive/F02.1-report.md)
- [Bàn giao phiên đo và hiệu chỉnh](archive/F02.2-F03-ban-giao.md) · [Quyết định khi hợp nhất](archive/merge-decisions.md)

## Quy ước cập nhật

- README gốc có bản [tiếng Anh](../README.md) và [tiếng Việt](../README.vi.md). README của từng thành phần ghi lệnh chạy và điểm vào mã nguồn.
- Hướng dẫn đang dùng nằm ở `docs/`. Phần giải thích chuyên sâu nằm trong `docs/reference/`. Báo cáo và tài liệu bàn giao theo mốc nằm trong `docs/archive/`.
- [Nhật ký thay đổi](../report/README.md) dùng một file `report/YYYY-MM-DD-noi-dung-chinh.md` mỗi ngày. Ghi phần đã làm, kết quả kiểm tra và việc còn lại. Cập nhật mục lục trong `report/README.md`. Dữ liệu thô của thí nghiệm lưu cục bộ tại `backend/.runtime/experiments/`.
- Git giữ mã nguồn, lockfile, cấu hình mẫu, fixture và font kèm giấy phép. Các file riêng của máy, thông tin xác thực và đầu ra build được khai báo tại [.gitignore](../.gitignore).
