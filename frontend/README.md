# Frontend Smart Posture Tracker

[Trang chính](../README.md) · [Cài đặt](../docs/setup.md) · [API](../docs/api.md) · [Kiểm thử](../tests/README.md)

## Chạy Dashboard

Dùng Node.js ≥ 22.9 với FlowFuse Dashboard trên Node-RED. Tại gốc repo, chạy `npm ci --prefix frontend/dashboard` rồi chọn một lệnh.

| Lệnh | Cách dùng |
|---|---|
| `npm run demo --prefix frontend/dashboard` | Mở [Demo](http://127.0.0.1:1881/spt/demo) để thử giao diện độc lập |
| `npm run connected --prefix frontend/dashboard` | Mở [Tổng quan](http://127.0.0.1:1881/spt/dashboard) khi backend và broker đang chạy |
| `npm run build --prefix frontend/dashboard` | Sinh riêng flow Node-RED, không mở dịch vụ |

`SPT_PORT` đổi cổng mặc định 1881. Nhấn Ctrl+C để dừng. Script `run-web.ps1` tại gốc đã chạy Dashboard connected.

## Các màn hình

- **Tổng quan** hiển thị mô hình 2D/3D, cảm biến P1–P4 và biểu đồ trực tiếp. Khi dữ liệu thiếu hoặc cũ, kiểm tra trạng thái từng cảm biến trước khi lấy mốc. Đường dẫn cũ `/spt/tracking` chuyển đến `/spt/dashboard#tracking-chart`.
- **Tiến trình** (`/spt/progress`) hiển thị phân tích các phiên đã lưu. Các liên kết cũ `/spt/trends` và `/spt/dashboard#posture-analysis` mở tab này. Xem [quy tắc tính](../docs/analytics.md).
- **Lịch sử** tại `/spt/history` hiển thị các phiên đã lưu. Bấm vào dòng phiên để mở hoặc thu chi tiết. **Cài đặt** tại `/spt/settings` quản lý thiết bị và nhắc nhở. Khi bật [tài khoản](../docs/accounts.md), hoàn thành đăng nhập, ghép thiết bị và lưu mốc cá nhân trước khi đo.
- **Demo** dùng lịch sử riêng trong trình duyệt. Làm theo ba bước, nhập đủ bốn góc trong khoảng −90° đến 90° và lưu mốc. Dùng **Điều chỉnh demo** để thay đổi góc, khoảng cách và tình trạng cảm biến. Chọn **3D** để mở mô hình lớn và bốn biểu đồ.

Trong Demo, **Bắt đầu** xóa bộ đệm của phiên trước và chạy P1–P4. Tạm dừng giữ nguyên bộ đếm mẫu. Khi chạy lại, biểu đồ ngắt đường ở khoảng nghỉ. Mỗi lần kéo góc thủ công thêm một điểm. **Kết thúc** lưu phiên để phân tích. **Tạo 14 phiên ngẫu nhiên** tạo hai tuần dữ liệu so sánh.

## Mã nguồn và build

[build-flow.js](dashboard/build-flow.js) đóng gói [widget.vue](dashboard/widget.vue), [model.js](dashboard/model.js), [styles.css](dashboard/styles.css), font [Be Vietnam Pro](dashboard/fonts/OFL.txt) và [core hình học](../shared/geometry/spine2d.js). File `dashboard/flows_spt_frontend.json` tự sinh khi build hoặc khởi động. Chỉnh các file nguồn và để Git bỏ qua JSON đầu ra.

[Adapter](dashboard/backend-adapter.js) đọc API và theo dõi mã lệnh. [API client](assets/js/posture-api.js) dùng cho REST/SSE. Giữ khóa quản trị ở máy chủ. [Mô hình 3D](dashboard/posture-3d.js) cập nhật lưới dựa trên đường lưng tính từ bốn góc.

Khi lưu mã giao diện, watcher dựng lại và tải lại trang. Riêng `posture-3d.js` chỉ cần tải lại trình duyệt. Nếu build lỗi, xem log `[watch]`, sửa và lưu lại. Việc reload có thể làm mất phiên Demo đang chạy. Tắt watcher bằng `npm run connected --prefix frontend/dashboard -- --no-watch`.

## Demo hình học độc lập

Từ gốc repo, chạy `node frontend/geometry-demo/serve.js` rồi mở [công cụ hình học](http://127.0.0.1:1882/frontend/geometry-demo/). Chọn đường thẳng, C hoặc S rồi chỉnh bốn góc và ba chiều dài. Đối chiếu tọa độ và độ cong với [công thức ba cung](../docs/geometry.md).
