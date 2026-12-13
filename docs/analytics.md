# Phân tích theo phiên và theo kỳ

[Kiến trúc](architecture.md) · [API](api.md) · [Nhật ký thay đổi](../report/README.md)

## Nguồn dữ liệu

Giao diện mặc định tổng hợp theo phiên, chỉ truy vấn phiên đã hoàn tất (`completed_only=1`). Mỗi điểm là góc trung bình, tỷ lệ vượt ngưỡng hoặc sự kiện/giờ của một phiên; không vẽ raw của phiên đang chạy trong khu vực phân tích. Bộ lọc ngày/tuần gộp từ các phiên đã lưu, giữ trọng số thời lượng và khoảng thiếu dữ liệu. Bộ lọc Tuần trước đối chiếu hai tuần lịch hoàn tất, từ thứ Hai đến Chủ nhật. Biểu đồ tỷ lệ vẽ hai kỳ trên cùng trục khi có thể so sánh; chọn cùng ngày trong hai kỳ bằng độ lệch lịch, không nối theo thứ tự các ngày có dữ liệu.

Demo lưu tối đa 50 phiên trong `localStorage['spt.demo.sessions.v1']`. Bộ ghi đóng băng mốc và khoảng cách khi bắt đầu, tích lũy suốt phiên rồi lưu khi kết thúc. `/spt/analytics/preview` phân tích dữ liệu này trong bộ nhớ. Phiên ngẫu nhiên và sự kiện mô phỏng chỉ phục vụ thử giao diện.

| Vị trí dưới root Firebase (`spt` mặc định) hoặc trong file local | Dữ liệu dùng cho phân tích |
| --- | --- |
| `device_sessions/{deviceId}/{sessionId}` | Chỉ mục phiên của thiết bị, phân trang theo key |
| `sessions/{id}/meta` | `started_at_ms`, `started_at_mono_us`, `ended_at_ms`, `time_quality`, trạng thái, mode, cờ `simulated` |
| `sessions/{id}/config_snapshot` | Mốc đóng băng, phiên bản hiệu chuẩn, hình học, thuật toán và khoảng cách |
| `sessions/{id}/final`, `latest_summary` | Tổng kết sau cùng hoặc snapshot cộng dồn mới nhất. Có thời lượng, histogram độ lệch và thống kê góc nếu bên gửi cung cấp |
| `sessions/{id}/keyframes` | Mẫu được lưu thưa, thường 5 giây. Có dấu thời gian monotonic µs, pitch, góc tương đối, chất lượng và cờ gap |
| `sessions/{id}/events/{eventId}` | Phiên bản sự kiện mới nhất, loại, thời điểm bắt đầu/kết thúc µs, cờ rung và email |
| `sessions/{id}/analytics_v1/days/{yyyy-mm-dd}` | Thống kê cộng dồn qua các khoảng telemetry backend nhận được, cắt tại nửa đêm |
| `sessions/{id}/analytics_v1/state` | Mẫu cuối và phần chờ ngưỡng để tiếp tục sau khi backend khởi động lại |
| `sessions/{id}/analytics_v1/event_windows/{eventId}` | Mẫu quanh sự kiện rung đủ thông tin thời điểm, dùng để phân tích trước/sau |

## Quy tắc tính

### Thời gian và thói quen qua các phiên

`habits.js` bổ sung phân chia thời gian bằng biểu đồ vòng, cột chồng thời lượng từng phiên, cột thời lượng đợt vượt ngưỡng dài nhất, histogram RMS độ lệch bốn cảm biến so với mốc (legacy P1-only được gắn nhãn riêng) và thanh ngang độ lệch tuyệt đối trung bình tại P1–P4. Các bộ lọc nguồn, ngày và nhóm cấu hình áp dụng chung. Biểu đồ thời lượng giữ tối đa 30 phiên mới nhất trong khoảng, KPI và vòng tròn vẫn dùng toàn bộ phiên có dữ liệu. Phiên cắt theo khoảng ngày chỉ dùng phần thống kê phân bổ được; không suy diễn phần còn thiếu.

Thời lượng phiên không xác nhận người dùng đang ngồi học, không cho biết thời gian giữ nguyên một tư thế và không kết luận gù lưng. Những kết luận đó cần thêm dữ liệu về hoạt động, cách đeo và chuyển động liên tục. Giao diện chỉ mô tả lệch so với mốc, chất lượng dữ liệu và thời gian đã ghi nhận.

- Mỗi phiên dùng một summary cộng dồn. Ưu tiên `final`, tiếp theo là `latest_summary` có đánh dấu chưa hoàn tất. `valid_measurement_ms + invalid_ms = elapsed_ms`. Tỷ lệ hợp lệ chia thời gian đo hợp lệ cho tổng thời gian phiên.
- Tỷ lệ vượt ngưỡng bằng tổng thời gian vượt chia tổng `valid_metric_ms`. Chỉ thời gian đo có mốc hợp lệ mới xác định được vượt ngưỡng. Metric mới là RMS của `wrap(P_i − R_i)` trên đủ bốn cảm biến, đơn vị độ; ngưỡng do thiết bị ghi. Histogram P1-only lịch sử không được hiển thị như RMS. Tổng 12 + 15 phút vượt trên 60 + 30 phút có mốc là 30%. Phiên chỉ đo vẫn góp vào thời gian đo hợp lệ.
- Sự kiện/giờ bằng số sự kiện `prolonged` chia số giờ `valid_metric_ms`. Dashboard chỉ hiển thị tỷ lệ khi có thời gian metric hợp lệ để biết hệ thống có theo dõi lệch. `posture` biểu thị lần mở khoảng vượt ngưỡng, khác với `prolonged`. Đếm event theo ID trong từng phiên, chọn `event_seq` cao nhất. Rung tự động lấy `reminder` hoặc `prolonged` có `vibrated=true`, loại origin `manual` và `test`.
- P1–P4 dùng pitch đã chuẩn hoá. Ba góc tương đối dùng `wrap(P trên − P dưới)` trong `[-180°, 180°)`. Trung bình tròn và độ lệch chuẩn tròn lấy từ tổng sin/cos có trọng số. Trung vị xấp xỉ theo histogram 1°, đọc quanh trung bình tròn. Biên độ là max trừ min trên quy ước góc đang hiển thị. Sai lệch tuyệt đối trung bình theo mốc lấy từ `abs(wrap(góc − góc mốc))` có trọng số. Thời gian bao phủ góc được hiển thị vì telemetry gửi lên có thể ít hơn mẫu đo trên thiết bị.
- Hai đầu khoảng telemetry phải đủ bốn cảm biến `OK`, số hữu hạn, đúng phiên bản và đúng chiều góc. Chỉ tích phân khi timestamp tăng, khoảng cách tối đa 250 ms và mẫu sau không báo gap. Bản trùng giống nhau được gộp, bản trùng mâu thuẫn bị loại. Không nội suy qua khoảng mất mẫu. Mẫu số bằng 0 hoặc thiếu bằng chứng trả `null`.
- Giờ hiển thị là `Asia/Ho_Chi_Minh` (UTC+7 cho dữ liệu hiện tại). Tuần bắt đầu thứ Hai. Khi thiếu UTC thiết bị, mốc wall clock lấy theo thời gian backend ghi và có cảnh báo. Phiên qua ngày dùng khoảng đã phân bổ trong `analytics_v1`. Nếu chỉ có tổng thời lượng phiên thì KPI giữ tổng khi lấy cả phiên, còn bảng ngày/tuần ghi giới hạn phân bổ.
- Hôm nay, tuần này, 7 ngày và 30 ngày dùng kỳ trước cùng phần thời gian đã trôi qua. Theo phiên so với phiên ngay trước, tuỳ chọn ngày so với khoảng liền trước cùng độ dài. Chênh lệch tỷ lệ hiển thị theo điểm phần trăm và theo phần trăm tương đối nếu giá trị kỳ trước khác 0. Chỉ sinh nhận xét thay đổi khi hai kỳ có dữ liệu và cùng nhóm phiên bản cấu hình, mốc và ngưỡng.

## So sánh trước và sau rung

Khi thiết bị hỗ trợ, event MQTT v2 có thể bổ sung `vibrated_at_mono_us` và `origin=automatic`. `triggered_at_mono_us` là mốc kích hoạt logic nếu chưa có xác nhận motor và sẽ được ghi nhãn tương ứng. Các field đều tùy chọn để firmware cũ tiếp tục gửi như trước. Thiết bị nên gửi sự kiện vào lúc xảy ra. Backend giữ bộ đệm telemetry 30 giây và lưu cửa sổ quanh sự kiện theo cấu hình trong `vibration.js`.

[Thuật toán](../backend/analytics/vibration.js) so sánh hai cửa sổ 10 giây trước và sau rung. Cửa sổ sau bắt đầu khi đã qua ít nhất 500 ms và hết thời lượng xung được ghi nhận. Hai cửa sổ cần dữ liệu liên tục, cùng phiên và cấu hình, không chồng lần rung khác. Lấy trung bình sau trừ trung bình trước. Chênh lệch tuyệt đối đến 0,5° được xếp gần như không đổi. Kết quả chỉ mô tả thay đổi quan sát được.

## Nhận xét AI tùy chọn

Backend tạo báo cáo định lượng từ [lịch sử](../backend/analytics/history-service.js). Để dùng nhận xét NVIDIA, cấu hình `NVIDIA_AI_ENABLED`, `NVIDIA_MODEL` và `NVIDIA_API_KEYS` trong `backend/.env` theo [mẫu](../backend/.env.example). Khóa chỉ nằm trên máy chủ. Khi yêu cầu nhận xét, dịch vụ gửi dữ liệu tổng hợp đến nhà cung cấp.

Gửi POST đến `/reports/trends/insights` theo [API](api.md). Khi nhận `status:processing`, đợi theo `pollAfter` rồi gửi lại `jobId` trong cùng phạm vi tài khoản. Nếu backend khởi động lại và trả `AI_JOB_NOT_FOUND`, giao diện gửi lại bộ lọc gốc một lần để tìm hoặc tạo lại đánh giá.

Khi luồng NVIDIA bị cắt hoặc phản hồi sai định dạng, lần thử tiếp theo yêu cầu JSON ngắn trong giới hạn thời gian và số lần thử hiện có. Backend kiểm tra đủ mục trước khi lưu. Khi lỗi vẫn còn, xem **Tóm tắt từ thống kê phiên** và bấm **Thử lại** sau thời gian chờ. Nếu chưa có phiên hợp lệ trong kỳ, kiểm tra thiết bị đã ghép và chọn **Tất cả** để xem các phiên cũ.
