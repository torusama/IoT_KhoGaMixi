# Kế hoạch và tiêu chí nghiệm thu

Kế hoạch ban đầu ngày 11/11/2026 quy định phạm vi tám tuần cho nhóm ba người. Các mã F01–F08 và T01–T17 dưới đây dùng để đối chiếu yêu cầu gốc. Xem tiến độ và kết quả kiểm tra trong [nhật ký theo ngày](../report/README.md). Chi tiết kỹ thuật hiện hành nằm trong [kiến trúc](architecture.md) và [giao thức MQTT](mqtt-contract.md).

## Phạm vi

| Mã | Chức năng bắt buộc | Kết quả người dùng nhận được |
|---|---|---|
| F01 | Thu nhận và mô hình 2D | Bốn Pitch, ba góc tương đối, tình trạng cảm biến và ba cung cập nhật trực tiếp |
| F02 | Quản lý phiên | Start/Stop trên website, có kiểm tra trước phiên và xác nhận của ESP32 |
| F03 | Thống kê | Thời lượng hợp lệ, histogram, trung bình/cực đại góc, timeline và nhật ký sự kiện |
| F04 | Nhắc tại thiết bị | Rung sau thời gian vượt ngưỡng liên tục, có hysteresis và cooldown |
| F05 | Điều khiển từ Internet | Bật/tắt nhắc, chỉnh tham số, thiết lập mốc cá nhân và Test Vibration |
| F06 | Lịch sử cloud | Xem lại phiên, báo cáo ngày và 7 ngày sau khi tải lại hoặc đổi thiết bị truy cập |
| F07 | Email | Sự kiện kéo dài được lưu, gửi theo cấu hình và có trạng thái xử lý dịch vụ |
| F08 | Xử lý lỗi | Mất cảm biến, dữ liệu cũ, mất mạng và reboot được thể hiện rõ, không gán nhầm phiên |

## Các giai đoạn

| Giai đoạn | Công việc và sản phẩm | Phụ thuộc | Điều kiện qua giai đoạn |
|---|---|---|---|
| G0. Quy ước và nền tảng | Cập nhật architecture/setup/MQTT/README; thêm geometry conventions, decision ownership, schema/fixture mẫu và config template | Phạm vi đã thống nhất | Dấu, đơn vị, trách nhiệm, ID/time, schema v2 và trạng thái triển khai thống nhất |
| G1. Thu nhận và góc | Sửa sensor setup/reader/calculator; thêm cấu hình hiệu chuẩn/chất lượng; timestamp 64 bit; chẩn đoán IDLE | G0, đủ phần cứng/đồ gá | Mapping/trục được kiểm chứng, relative đúng, noise/skew được đo và giới hạn được ghi |
| G2. Ba cung | Dựng cung trên thiết bị; fixture và widget xem mẫu | G0; nghiệm thu phần cứng cần G1 | Thẳng/C/S, góc gần 0, θ4≠0, khoảng cách khác nhau đều đúng/hữu hạn |
| G3. Phiên và tích lũy cục bộ | Quản lý phiên, thống kê và sự kiện; command/result queue; ID tại frame; motor driver sau chốt mạch | G1–G2; schema summary/event từ G0 | Preflight/START/STOP/retry đúng; dt/histogram/gap đúng; nhắc cục bộ không chặn đo |
| G4. MQTT và cloud | Hoàn thiện `mqtt_handler.*`; state/receipt/outbox; Node-RED package/flow/config; Firebase schema/rules và keyframe | G0 cho mock; G3 cho dữ liệu thật | Lưu/reload được, receipt sau lưu, không trùng final/event, pending phục hồi được |
| G5. Hoàn thiện trải nghiệm | Dashboard live/history/controls; báo cáo ngày/7 ngày; email outbox; tích hợp rung/email xuyên suốt | G3–G4 | UI đợi applied, lịch sử đúng độ phân giải, rung/email và trạng thái lưu/gửi đúng |
| G6. Internet, lỗi và bàn giao | TLS/HTTPS, kiểm thử dài, sửa cơ khí, đo thực nghiệm, hướng dẫn và demo | G1–G5 | Các phép thử bắt buộc đạt, giới hạn có bằng chứng và nhóm tái lập được demo |

## Tiến độ 8 tuần và phân công

Mốc tuần là khung điều phối, không thay điều kiện nghiệm thu. Nếu việc gốc chưa đạt, ưu tiên sửa phần đó và cắt tính năng mở rộng, giữ các chức năng bắt buộc.

| Tuần | Trọng tâm | Sản phẩm kiểm tra cuối tuần |
|---|---|---|
| 1 | G0; mua/kiểm tra phần cứng, mạch motor và đồ gá PVC | Tài liệu/contract nền, config template, sơ đồ và bảng mapping; xác nhận với giảng viên yêu cầu thông báo |
| 2 | G1; thu nhận bốn kênh, chuẩn hóa trục, bias/offset và chất lượng | Kết quả đồ gá 0/±20°, noise/skew, relative và ba khoảng cách; build firmware tái lập |
| 3 | G2; dựng ba cung và xem mẫu | Fixture hình học đạt; đối chiếu PVC thẳng/C/S, θ4 khác 0; widget mẫu |
| 4 | G3; cố định lên đai, phiên/preflight, thống kê/event và motor cục bộ | Session identity/retry đúng; dt/histogram/gap và nhắc theo thời gian được kiểm tra |
| 5 | G4; MQTT v2, Node-RED và dashboard online tối thiểu | START/STOP và điều khiển motor từ mạng khác; ACK/state/session end-to-end |
| 6 | Hoàn thiện G4–G5; Firebase, báo cáo và email | Lịch sử sau reload/đổi thiết bị; ngày/7 ngày, event/final không trùng, email có trạng thái |
| 7 | G6; mất kết nối, reboot, thử dài, tháo/đeo lại và sửa cơ khí | Báo cáo lỗi/sai số/độ trễ, chạy >72 phút, bộ kiểm thử hồi quy và sửa lỗi bắt buộc |
| 8 | Chốt phiên bản, tài liệu, báo cáo và tập demo | Bộ bàn giao, bằng chứng nghiệm thu, checklist demo và giới hạn kỹ thuật |

| Thành viên | Phần chịu trách nhiệm chính | Phối hợp |
|---|---|---|
| TV1 | ESP32/TCA/MPU, mạch motor, thu nhận, cấu hình nguồn và cơ khí | TV2 kiểm chứng trục/chất lượng; TV3 truyền thông và điều khiển |
| TV2 | Góc, ba cung, session/statistics/events, fixture và phép thử đối chiếu | TV1 tích hợp task/driver; TV3 schema và báo cáo |
| TV3 | MQTT, Node-RED, Firebase, dashboard, email và môi trường Internet | TV2 hợp đồng phiên/thống kê; TV1 cấu hình thiết bị |
| Cả nhóm | Tích hợp, kiểm thử lỗi/đeo lại, rà tài liệu và trình bày | Mỗi phần có người rà khác người triển khai |

## Kiểm thử và tiêu chí nghiệm thu

Kiểm thử logic độc lập với phần cứng dùng fixture và clock giả lập khi phù hợp. Kiểm thử tích hợp dùng broker/Node-RED/Firebase thử nghiệm. Phép đo góc, đường cong, nhiễu và cách đeo phải thực hiện trên phần cứng; unit test số học không thay được các bằng chứng này.

| Mã | Phép thử | Kết quả bắt buộc | Yêu cầu |
|---|---|---|---|
| T01 | Mapping/trục trên đồ gá 0°, +20°, −20°; bốn MPU cùng nghiêng | Accel/gyro cùng chiều; relative gần 0 trong sai số đã đo; có bản ghi hiệu chuẩn | F01 |
| T02 | Góc `[32,22,12,5]`, đảo thứ tự và bốn góc bằng nhau | Relative lần lượt `[10,10,7]`, `[-7,-10,-10]`, `[0,0,0]` | F01 |
| T03 | Cung thẳng/C/S, delta gần 0 hai dấu, θ4≠0, khoảng cách khác nhau | Hữu hạn, đúng hướng/thứ tự và khớp fixture trong tolerance số học đã ghi | F01 |
| T04 | Rút P3 trước START hoặc khai báo thiếu/âm/null khoảng cách, sai revision | START rejected có reason/failed checks, không ghi phiên running | F02/F08 |
| T05 | Không có reference | Chế độ chỉ đo hoạt động; metric/reminder theo mốc không sẵn sàng; không thay reference bằng 0 | F02/F03 |
| T06 | START lặp, mất ACK; cùng command ID khác nội dung | Một phiên, không reset counter; nội dung xung đột bị từ chối; UI đối chiếu state | F02/F08 |
| T07 | STOP sai session, STOP→START nhanh, START lại session đã đóng | Không dừng nhầm, không lẫn frame, không mở lại phiên đã đóng | F02/F08 |
| T08 | Reboot rồi nhận lệnh nhắm boot cũ; Node-RED restart | Lệnh boot cũ bị từ chối; phiên cũ interrupted; backend reconcile, không tự START | F02/F08 |
| T09 | Cùng stream mẫu, đổi publish 100 ms→1000 ms; thử biên 5/10/15/20/25° và chênh góc qua ±180° | Thời lượng không đổi theo nhịp mạng; bin/wrap và mẫu số trung bình đúng; tổng histogram bằng valid metric time | F03 |
| T10 | Mất sensor/gap trong event rồi hồi phục | Null đúng vị trí, curve false/null; không cộng gap/không nối event; warm-up trước tiếp tục | F01/F03/F08 |
| T11 | Delay/hysteresis/cooldown, reminder OFF và Test Vibration lặp | Nhịp đúng điều kiện, không chặn đo; OFF vẫn thống kê; retry test không rung thêm | F04/F05 |
| T12 | Retry summary/event/final và update event đến sai thứ tự | Một bản logic mỗi ID; snapshot/update mới được giữ; receipt sau lưu, không nhân tổng | F03/F06 |
| T13 | Email trùng message, lỗi dịch vụ, timeout sau gửi và restart | Outbox không tạo lại do MQTT trùng; accepted/failed/unknown đúng, không khẳng định đã tới hộp thư | F07 |
| T14 | Reload/đổi thiết bị xem lịch sử, phiên qua nửa đêm, thiếu UTC | Báo cáo ngày/7 ngày đúng quy tắc; keyframe/gap và chất lượng thời gian hiển thị rõ | F03/F06 |
| T15 | Dùng điện thoại 4G/5G khác mạng, ngắt Wi-Fi/MQTT rồi nối lại | Xem/điều khiển qua Internet; cục bộ tiếp tục; state/snapshot/pending phục hồi trong giới hạn đã công bố | F05/F08 |
| T16 | Phiên >72 phút, payload lớn nhất, đầy queue/outbox, lỗi tạo task/buffer | Không đảo thời gian/lẫn phiên; tài nguyên được đo, lỗi được báo và không đánh dấu lưu giả | F02/F08 |
| T17 | PVC thẳng/C/S, người ngồi tĩnh, tháo/đeo lại nhiều lần | Có ảnh/thước tham chiếu, sai số/noise/độ lặp lại và giới hạn đo thực nghiệm | F01/F08 |

### Bằng chứng và ngưỡng chất lượng

Mỗi phép thử lưu firmware commit, algorithm/config/calibration revision, cách gắn, khoảng cách, điều kiện mạng, bước thực hiện, kết quả mong đợi/thực tế và log/ảnh/số đo phù hợp. Dữ liệu thử có thông tin cá nhân được loại bỏ hoặc ẩn danh trước khi đưa vào repo.

Trong tuần 2–3, đo nhiễu đứng yên, sai số Pitch theo đồ gá, skew/jitter và sai khác đường cong trên PVC; từ đó chốt tiêu chí chất lượng trong tài liệu thử nghiệm trước khi kết luận đạt. Ghi cả sai số trung bình/cực đại và độ lặp lại khi tháo/đeo. Tuần 5–7 đo độ trễ web/lệnh, thời gian reconnect và stack/heap/queue dưới tải.

Không lấy sai số của paper năm cảm biến làm kết quả của nhóm. Ví dụ số học trong tài liệu nguồn là fixture tham chiếu; các dòng T01–T17 là công việc phải chạy, chưa phải thành tích đã đạt. Mọi lỗi khiến lẫn phiên, sai thời lượng, dựng giả dữ liệu hoặc báo lưu/gửi sai phải được xử lý trước demo.

## Rủi ro và các việc phải chốt

| Rủi ro/điểm còn cần chốt | Cách xử lý và thời điểm |
|---|---|
| Hướng lắp/dây không khớp giả định | TV1+TV2 đánh dấu, xác minh đồ gá và lưu mapping ở tuần 1–2 |
| Cảm biến trượt, quần áo/da xê dịch | Thử PVC trước, sau đó đai có túi/kẹp cố định; đo lại sau tháo/đeo, kiểm tra hiệu chuẩn |
| Chưa có ngưỡng nhiễu/skew/sai số/latency thực nghiệm | Đo và chốt tiêu chí theo `12; giá trị minh họa không được dùng làm bằng chứng |
| Complementary Filter hiện có khác thứ tự thử lọc trong proposal | Giữ làm ứng viên, so với baseline accel/median/moving average; chọn bằng dữ liệu và ghi algorithm version |
| Mạch/chân motor chưa chốt | TV1 chọn và kiểm tra mạch/nguồn trước driver; lưu sơ đồ, chân và giới hạn nhịp |
| Dung lượng outbox/retention chưa có số liệu | Đo payload/tần suất, chốt dung lượng và chính sách đầy/lưu trữ ở G3–G4; công bố giới hạn RAM/reboot |
| Hosting/broker/email/Firebase chưa có cấu hình triển khai | TV3 chốt nhà cung cấp, runtime/package version, quota và cấu hình thử nghiệm trong tuần 1; không ghi secret vào repo |
| Mất final/event do reboot hoặc kết quả email không rõ | Bản đầu báo interrupted/pending/unknown đúng; journal và idempotency dịch vụ là nâng cấp có điều kiện |
| Yêu cầu môn học về “thông báo khẩn cấp” | Cả nhóm xác nhận với giảng viên từ tuần 1; email của sản phẩm là nhắc độ lệch kéo dài, không là cấp cứu |
| Phạm vi mở rộng làm chậm demo | Hoãn P5/pin/Kalman/phân tích nâng cao cho tới khi F01–F08 và T01–T17 đạt |

## Điều kiện hoàn thành và bàn giao

Chỉ đánh dấu hoàn thành bản đầu khi F01–F08 có triển khai và bằng chứng nghiệm thu tương ứng, các giới hạn còn lại được công bố rõ. Không coi tạo đủ thư mục hoặc chạy bằng dữ liệu giả là hoàn thành hệ thống.

- [ ] Firmware build được từ checkout mới theo setup; có config template, version phụ thuộc đã xác minh và không chứa secret.
- [ ] Hướng trục/mapping/hiệu chuẩn, công thức ba cung và dữ liệu chất lượng có tài liệu thống nhất.
- [ ] Session/preflight/ID/retry/STOP và thống kê vượt qua phép thử logic, tích hợp và thử lỗi.
- [ ] Node-RED có manifest/flow/settings template, cấu hình lưu bền và hướng dẫn khôi phục.
- [ ] Dashboard chạy qua Internet; lệnh được thiết bị áp dụng thật; motor được thử từ mạng khác.
- [ ] Firebase có cấu trúc/quyền truy cập phù hợp; lịch sử và báo cáo ngày/7 ngày xem lại được trên thiết bị khác.
- [ ] Email có bằng chứng dịch vụ và trạng thái đúng; giảng viên đã được hỏi về mức đáp ứng yêu cầu thông báo.
- [ ] Có kết quả T01–T17, số đo thực nghiệm, các lỗi đã sửa và giới hạn không khôi phục được dữ liệu offline/reboot.
- [ ] README, architecture, MQTT contract, setup, geometry conventions và decision ownership phản ánh phiên bản bàn giao.
- [ ] Kịch bản demo gồm: gắn/kiểm tra → START có xác nhận → đổi góc/xem ba cung → rung theo thời gian → tắt/thử rung qua mạng khác → email → STOP → mở lại lịch sử và giải thích một tình huống lỗi.
