# 07/12/2026 — Ghi và kiểm tra dữ liệu thí nghiệm ESP32

[Nhật ký thay đổi](README.md) · `e1f5e30`

## Thay đổi

- Thêm [công cụ ghi thí nghiệm](../backend/scripts/experiment-logger.js) để điều khiển phiên qua API, nhận dữ liệu MQTT và xuất CSV cùng bản tổng hợp JSON.
- Bổ sung lệnh `npm run experiment` và [kiểm thử cho công cụ ghi](../tests/backend/experiment-logger.test.js).

## Kết quả và kiểm tra

**Phiên ngày 07/12 chưa hoàn tất.** Máy ghi nhận 1.030 khung xem trước trong khoảng 60 giây. Bản tổng hợp chỉ bao phủ 3,7 giây nên các chỉ số dưới đây chỉ áp dụng cho phần đã nhận.

### Điều kiện và dữ liệu

Nguồn là bản tổng hợp cục bộ `experiment-esp32_01-2026-12-07T13-52-15-421Z.summary.json`, thiết bị `esp32_01`, thời điểm 13:52:15 UTC, driver `file`. Phép so sánh giả định bốn góc bằng 0° trên mặt phẳng và ba khoảng cách đều 100 mm. Đường chuẩn đi từ P4 ở (0, 0) theo chiều dương trục Y.

| Đại lượng | Giá trị ghi nhận |
|---|---:|
| Thời lượng yêu cầu / cửa sổ trên máy ghi | 60.000 / 60.003 ms |
| Khung `live` duy nhất / tốc độ trung bình | 1.030 / 17,16 Hz |
| Tốc độ lấy mẫu ước tính từ chuỗi dữ liệu phiên | 50 Hz |
| Cụm đo hợp lệ trong phần nhận được | 37/37 |
| Lượt đọc cảm biến hợp lệ trong 37 cụm | 740/740 |
| Cụm có cờ gián đoạn / số thứ tự mẫu thiếu trong phần nhận được | 0 / 0 |
| Thời lượng được tổng hợp | 3.700 ms |
| Thời lượng hợp lệ / không hợp lệ | 3.600 / 100 ms |

Tỷ lệ 97,30% được tính bằng 3.600 / 3.700. Khi kết thúc lần ghi, lệnh STOP ở mức `accepted`, trạng thái lưu là `awaiting_final` và `final_summary_received=false`. Phiên được đánh dấu `incomplete`. Chưa xác định nguyên nhân thiếu tổng kết cuối.

### Sai số trên phần dữ liệu đã nhận

Mỗi kênh có 37 giá trị góc theo cụm. Đơn vị trong bảng là độ.

| Kênh | MAE | RMSE |
|---|---:|---:|
| P1 | 0,45481 | 0,45484 |
| P2 | 3,78496 | 3,78497 |
| P3 | 5,14674 | 5,14675 |
| P4 | 6,88052 | 6,88053 |

Trên 37 đường cong với tổng cộng 148 điểm, sai số tọa độ có MAE **12,69 mm**, RMSE **15,23 mm** và cực đại **22,01 mm**. P4 có sai lệch góc lớn nhất trong phép thử này. Cần kiểm tra hướng lắp và độ lệch khi đặt phẳng từng kênh trước khi đo lại.

**Sai số thí nghiệm.** MAE là trung bình trị tuyệt đối của sai số. RMSE là căn bậc hai của trung bình bình phương sai số. Với tọa độ, dùng khoảng cách Euclid giữa điểm dựng lại và điểm chuẩn tương ứng.

## Giới hạn và cách đo lại

Mô hình mô tả bề mặt lưng trong một mặt phẳng. Bốn điểm chưa đủ để đánh giá xoắn, trượt đai hoặc ảnh hưởng của mô mềm. Lần đo tĩnh trên một mặt phẳng chưa xác nhận độ chính xác trên toàn dải góc, hiệu quả nhắc rung hay độ ổn định khi đeo lâu.

1. Kiểm tra [đấu dây và chiều trục](../hardware/README.md). Ghi ba khoảng cách thực, phiên bản firmware và cấu hình hiệu chuẩn.
2. Chạy [broker và backend](../docs/setup.md), xác nhận chỉ có ESP32 thật dùng ID thử nghiệm. Đặt cảm biến trên mặt phẳng rồi chạy `npm run experiment -- --device esp32_01 --seconds 60` tại `backend/`.
3. Kiểm tra STOP đã `applied`, đã nhận tổng kết cuối và `storage_status=saved`. Đối chiếu thời lượng firmware với đồng hồ máy ghi. Giữ CSV và JSON gốc trong `backend/.runtime/experiments/`.
4. Lặp lại ở 0°, ±20°, đồ gá C/S và sau khi tháo đeo. Ghi rõ số lần thử, điều kiện, tỷ lệ thiếu dữ liệu và độ phân tán. Ghi kết quả vào nhật ký của ngày đo lại.
