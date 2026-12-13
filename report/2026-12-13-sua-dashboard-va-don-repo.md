# 13/12/2026 — Sửa Dashboard, chuẩn hóa tài liệu và dọn repo

[Nhật ký thay đổi](README.md)

## Thay đổi

### Dashboard

- Kiểm tra đủ bốn góc trong khoảng −90° đến 90° trước khi lưu mốc Demo. Khôi phục mốc hợp lệ khi mở lại trang và báo khi trình duyệt chặn lưu trữ.
- Chuyển liên kết cũ `/spt/progress` và `/spt/trends` về phần phân tích trong Tổng quan. Bổ sung kiểm thử trình duyệt cho các luồng này.
- Chuẩn hóa xuống dòng khi đóng gói widget. Cho phép bộ test dựng flow trực tiếp từ nguồn mà không cần JSON có sẵn.

### Đánh giá từ AI

- Khi NVIDIA trả luồng chưa hoàn tất hoặc nội dung không hợp lệ, backend yêu cầu một phản hồi JSON ngắn ở lần thử kế tiếp trong ngân sách hiện có. Chỉ lưu bản đã qua kiểm tra.
- Khi mã đánh giá hết hạn, Tổng quan gửi lại bộ lọc ban đầu một lần. Nút **Cập nhật** cho phép yêu cầu lại sau lỗi. Nếu AI vẫn chưa trả được kết quả, giao diện hiển thị lỗi cùng phần tóm tắt thống kê riêng.
- Kiểm tra quyền đọc kết quả theo tài khoản và thiết bị bằng Firebase Emulator. Kiểm tra hiển thị và khôi phục sau lỗi bằng Chrome với dữ liệu giả lập.

### Tài liệu và cấu hình

- Viết lại [README tổng](../README.md), gom hướng dẫn theo chủ đề trong [docs](../docs/README.md) và thống nhất README của các thành phần.
- Chuyển nhật ký ngày 11/11 sang `report/`, bỏ thư mục `worked/` và lập mục lục theo ngày. Tách [số liệu thí nghiệm ngày 07/12](2026-12-07-ghi-thi-nghiem-esp32.md) khỏi phần kiểm thử hôm nay.
- Gỡ Docker, Compose, cấu hình Mosquitto, các hướng dẫn trùng lặp và thư mục rỗng. Dùng Aedes cho môi trường phát triển.
- Cập nhật `.gitignore` cho khóa riêng, cấu hình máy, dữ liệu thử và kết quả build. Giữ bản ZIP, flow sinh tự động, JSON mẫu và cấu hình VS Code ở máy phát triển.
- Tạo flow trước khi chạy bộ test Firebase và khởi động các nhóm test dùng chung emulator lần lượt.

## Kết quả và kiểm tra

Kiểm tra trên Windows với Node.js 24.14.0. [Lệnh chạy và điều kiện](../tests/README.md).

| Hạng mục | Kết quả |
|---|---|
| Backend và hình học | 208 đạt, 3 ca Firebase dành cho emulator được bỏ qua trong lần chạy thông thường |
| Firebase Emulator | 13/13 đạt khi chạy lại, bao gồm cả 3 ca cần emulator |
| Frontend | 41 đạt |
| Đánh giá AI | 75 ca backend đạt. Thử ngắt luồng rồi gọi lại NVIDIA với dữ liệu tổng hợp giả lập, nhận đủ 5 mục nhận xét |
| Logic firmware C++ trên máy tính | 29 đạt |
| Kiểm tra bản sao từ nguồn | 26 ca hình học đạt khi chưa có flow. Build tạo 20 node khớp mã nguồn |

Các ca hình học nằm trong bộ backend. Bộ Firebase cũng chạy lại một số ca backend nên các dòng trên có phần trùng nhau. Một số lần khởi động Node-RED trên Windows vượt thời hạn của test. Lần chạy đạt sử dụng cache biên dịch Node.js và chạy các nhóm test Firebase lần lượt.

Nhóm A–K kiểm tra đường thẳng, dạng C/S, dấu góc, độ liên tục và đầu vào lỗi. Ví dụ với bốn góc cùng 30° và ba đoạn dài 7 cm, điểm P1 có tọa độ xấp xỉ (10,5 cm, 18,19 cm). Các ca tính toán không xác nhận vị trí gắn trên cơ thể.

## Việc còn lại

Chưa đo lại trên ESP32 thật trong ngày. Lần đo tiếp theo cần đối chiếu thời lượng firmware với máy ghi và xác nhận backend đã nhận tổng kết cuối.
