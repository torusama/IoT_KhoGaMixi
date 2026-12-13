# Tài liệu Smart Posture Tracker

[Trang chính](../README.md) · [Nhật ký thay đổi](../report/README.md) · [Chạy kiểm thử](../tests/README.md)

## Hướng dẫn theo công việc

| Công việc | Tài liệu chính |
|---|---|
| Cài Node.js, chạy Demo, simulator hoặc ESP32 trong LAN, chọn nơi lưu | [Cài đặt và vận hành](setup.md) |
| Nối cảm biến, xác nhận hướng và khoảng cách, tìm lỗi I²C | [Phần cứng](../hardware/README.md) |
| Bật tài khoản, ghép thiết bị, hiệu chỉnh và cấu hình SMTP | [Tài khoản và email](accounts.md) |
| Theo dõi một mẫu từ thiết bị đến giao diện và một phiên đến khi lưu xong | [Kiến trúc và phiên đo](architecture.md) |
| Kiểm tra topic, trạng thái, ACK và receipt | [MQTT v2](mqtt-contract.md) |
| Tích hợp client, truy vấn lịch sử và xử lý lỗi | [REST và SSE](api.md) |
| Kiểm tra dấu góc, đơn vị, công thức ba cung và dữ liệu đầu vào | [Hình học](geometry.md) |
| Đọc thống kê theo kỳ, các cửa sổ trước/sau rung và nhận xét AI | [Phân tích](analytics.md) |
| Đối chiếu yêu cầu, tiến độ và tiêu chí nghiệm thu | [Kế hoạch](PLAN.md) |

## Quy ước cập nhật

- `README.md` ở gốc giới thiệu dự án và cách chạy nhanh. Mỗi thư mục chính dùng `README.md` cho lệnh chạy, điểm vào mã nguồn và liên kết liên quan.
- `docs/` dùng tên cố định theo chủ đề ở bảng trên. Cập nhật đúng file khi thay đổi giao thức, thuật toán hoặc cách vận hành. Ghi mã yêu cầu, ngày và phiên bản trong nội dung.
- [Nhật ký thay đổi](../report/README.md) dùng một file `report/YYYY-MM-DD-noi-dung-chinh.md` mỗi ngày. Ghi phần đã làm, kết quả kiểm tra và việc còn lại. Cập nhật mục lục trong `report/README.md`. Dữ liệu thô của thí nghiệm lưu cục bộ tại `backend/.runtime/experiments/`.
- Git giữ mã nguồn, lockfile, cấu hình mẫu, fixture và font kèm giấy phép. Các file riêng của máy, thông tin xác thực và đầu ra build được khai báo tại [.gitignore](../.gitignore).
