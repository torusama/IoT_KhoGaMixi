# Nhật ký phát triển Smart Posture Tracker

Tài liệu tổng hợp các thay đổi, sự cố và kết quả kiểm tra trong cuộc trao đổi đến ngày **10/12/2026**. Thời gian thử nghiệm dùng múi giờ Việt Nam. Các kết quả trên ESP32 thật được ghi riêng với kết quả kiểm thử tự động hoặc giả lập.

## 1. Khởi chạy hệ thống và kết nối ESP32

- Đã làm việc với ba dịch vụ cục bộ gồm MQTT broker trên cổng `1883`, backend Node-RED ở `127.0.0.1:1880` và Dashboard ở `127.0.0.1:1881`. Đã chạy, dừng và khởi động lại dịch vụ bằng `run-web.ps1` và `stop-web.ps1` trong quá trình chẩn đoán.
- ESP32 thật dùng USB Serial `COM10` để nạp firmware, đọc log và ghép nối. Số đo truyền qua Wi-Fi và MQTT. Việc Windows nhìn thấy cổng COM xác nhận đường USB. Dashboard cần ESP32 gửi heartbeat MQTT mới để nhận trạng thái thiết bị.
- Có lần broker chạy trên `192.168.1.37:1883` trong khi cấu hình firmware trỏ tới IP cũ `192.168.1.153`. Script khởi động báo lệch địa chỉ. Cơ chế tự phát hiện LAN/Wi-Fi nằm trong `setup-device.ps1` và tạo cấu hình để nạp vào ESP32. Khi địa chỉ broker đổi, cấu hình đã nạp trên bo cần được đồng bộ lại. Commit liên quan `ac2f16e`. Xem [tích hợp thiết bị](device-integration.md) và [thiết lập](setup.md).

## 2. Tài khoản Firebase và luồng cảnh báo email

- Firebase Authentication quản lý tài khoản và email xác minh. Firebase Realtime Database lưu quyền ghép thiết bị, cài đặt cảnh báo, phiên đo và nhật ký theo UID. Node-RED kiểm tra quyền tài khoản trước khi phục vụ dữ liệu hoặc gửi lệnh cho ESP32. Các commit liên quan gồm `f999c7b`, `cb7f9d1` và `2b0d8bc`. Xem [tài khoản và SMTP](accounts.md).
- Trong phiên đo có mốc tư thế, ESP32 tính độ lệch góc P1 so với mốc. Firmware F07 nhận ngưỡng và thời gian cảnh báo email trong lệnh `START`. Khi độ lệch đủ lâu trên dữ liệu hợp lệ liên tục, ESP32 phát sự kiện `prolonged`. Backend kiểm tra mốc, ngưỡng, thời lượng và phiên rồi ghi sự kiện cùng bản ghi chờ gửi trước khi xác nhận đã lưu. Firmware cũ có luồng dự phòng tính thời gian từ telemetry đã được xác thực.
- Node-RED kiểm tra cảnh báo còn bật và email của chủ tài khoản còn hợp lệ, gửi qua SMTP và ghi trạng thái vào Firebase. Hệ thống dùng ID xác định theo sự kiện và giao dịch Firebase để hạn chế gửi trùng. Hệ thống có thể thử lại lỗi tạm thời. Nếu chưa rõ SMTP đã tiếp nhận thư hay chưa, trạng thái chuyển sang `unknown`. Dashboard hiển thị **Cảnh báo gần đây** và cho biết đây là lời nhắc tư thế. Xem [hợp đồng MQTT](mqtt-contract.md) và [mã xử lý email](../backend/integrations/email/alerts.js).
- Firebase từng cảnh báo thiếu chỉ mục `status` cho `email_alerts`. Commit `09900c2` thêm cách đọc dự phòng khi truy vấn cần chỉ mục, giúp luồng cảnh báo tiếp tục hoạt động. Cảnh báo thiếu chỉ mục xuất hiện trong log. Chưa có bằng chứng nó gây ra lỗi mất MPU trong phép đo trực tiếp.

## 3. Giao diện, dữ liệu phiên và thời điểm kết thúc

| Vấn đề được báo | Thay đổi và kết quả |
| --- | --- |
| Tab Cài đặt có khối Thiết lập cá nhân và nhập khoảng cách lắp thực tế. Tiêu đề Cài đặt nằm dưới các thẻ. | Bỏ khối giao diện và luồng nhập/lưu khoảng cách hiển thị khỏi Dashboard, đặt tiêu đề **Cài đặt** lên đầu trang. Giữ luồng đọc cảm biến và lưu tư thế mục tiêu. Các trường khoảng cách có sẵn trong giao thức vẫn được hỗ trợ để đọc dữ liệu cũ và dùng với cấu hình đo theo mm. `bd955b1`, `482de47`. |
| Bắt đầu phiên thì các MPU hiện “Chưa có dữ liệu”. Khi kết thúc có lúc báo `COMMAND_CONFLICT`, lỗi `500` hoặc toàn bộ cảm biến biến mất. | Củng cố đối chiếu lệnh với đúng `command_id`, boot và phiên, bảo toàn nội dung khi thử lại, giữ mẫu cuối khi thiết bị báo `STOPPING`, sau đó chuyển sang mẫu `IDLE`. Firmware gửi telemetry theo lô và backend chỉ xác nhận lưu sau khi ghi bền. Đây là các sửa đổi cho luồng bắt đầu và kết thúc phiên. Mã `500` trong lần người dùng báo ban đầu chưa có log đủ để quy về một nguyên nhân duy nhất. `bc9b026`, `ffd2cdf`. |
| Biểu đồ trống, mốc thời gian cập nhật chậm và tổng hợp sau STOP có thể chờ hơn ba phút. | Cải thiện gửi theo lô, thử lại theo thời hạn độc lập với chu kỳ phát, dùng timestamp của mẫu để đặt điểm trên đồ thị và giữ khoảng trống khi dữ liệu thiếu. Dashboard phục hồi biểu đồ lịch sử từ keyframe và tách trạng thái STOP đã áp dụng khỏi trạng thái bản tổng hợp cuối đã lưu. `bc9b026`, `bd955b1`, `ffd2cdf`. |
| Nhật ký khó mở chi tiết và cứ báo chờ thiết bị. | Khôi phục trạng thái của thiết bị đang chọn, cho mở phiên đã lưu kể cả phiên thuộc thiết bị khác trong cùng tài khoản, nạp thêm mẫu cũ và hiển thị dữ liệu góc đã lưu. `ffd2cdf`. |
| Góc lệch lớn trên màn hình nhưng thiếu tỷ lệ vượt ngưỡng, phân bố và thống kê góc. | Tách thời gian đo hợp lệ khỏi thời gian có đủ dữ liệu so với mốc. Phiên chỉ đo góc vẫn lưu góc và thời lượng đo. Tỷ lệ vượt ngưỡng và phân bố cần phiên dùng mốc hợp lệ trên ESP32. Khôi phục hiển thị thống kê góc từ bản tổng hợp hoặc báo cáo có dữ liệu. `482de47`, `ffd2cdf`. |
| Dashboard dễ báo mất kết nối toàn bộ khi Firebase chậm hoặc tải chi tiết phiên lỗi. | Backend ghi nhận heartbeat MQTT trong bộ nhớ trước khi xếp công việc lưu Firebase. Dashboard tải chi tiết phiên ở nền, giữ hiển thị góc và biểu đồ khi yêu cầu đang chờ hoặc lỗi `503`. Kiểm thử chặn Firebase hơn 6 giây vẫn thấy ESP32 online nếu heartbeat tiếp tục. Kiểm tra sau khi chạy lại thấy 25/25 heartbeat và 25/25 lần API báo online. `23af8c5`, `46c420a`. |

Trong lần đo cũ được báo, Dashboard từng hiện độ lệch khoảng 70° sau hơn 11 phút trong khi báo cáo chưa có thời gian so với mốc. Con số góc tức thời và tỷ lệ vượt ngưỡng của cả phiên dựa trên dữ liệu khác nhau. Báo cáo giữ dấu `—` khi chưa có thời gian phân loại để làm mẫu số, và dùng `0%` khi có thời gian phân loại nhưng thời gian vượt ngưỡng bằng 0.

### Khoảng cách và mốc tư thế

Firmware đã được điều chỉnh để đo độ lệch so với mốc đã lưu trên ESP32 khi bốn MPU hợp lệ, kể cả khi chưa nhập khoảng cách vật lý. Dashboard dùng tỷ lệ các đoạn `1:1:1` để dựng hình lưng chuẩn hóa. Đầu ra hình này theo tỷ lệ, còn dữ liệu tọa độ theo mm chỉ có ý nghĩa khi biết khoảng cách thật. Mốc trong trình duyệt có thể dùng để so sánh hình tại chỗ. Thống kê vượt ngưỡng, rung và cảnh báo email cần mốc hợp lệ trên ESP32. Xem [quy ước dữ liệu của thiết bị đeo](mqtt-contract.md).

## 4. Cảnh báo rung và độ nhạy nhận diện MPU

- ESP32 đọc và lọc dữ liệu MPU, tính độ lệch P1 và quyết định rung tại thiết bị. Backend lưu dữ liệu, gửi lệnh cấu hình và ghi sự kiện. `holdMs` trong bộ điều khiển rung tương ứng `hold_ms` trong lệnh MQTT `SET_REMINDER`. Dashboard gửi `enabled` khi bật/tắt và backend giữ các giá trị đã lưu nếu người dùng chỉ đổi trạng thái bật/tắt.
- Cấu hình đọc từ ESP32 thật tại lần kiểm tra có nhắc rung tự động bật, ngưỡng kích hoạt `15°`, nhả ở `10°`, chờ `30 giây`, mỗi nhịp `200 ms`, nghỉ `120 giây` tính từ khi đợt rung kết thúc. Số nhịp được tăng từ một lên ba trong quá trình thử, sau đó chốt **năm nhịp**. Firmware ngắt rung tự động và đặt lại bộ đếm khi dữ liệu không hợp lệ, bị gián đoạn hoặc có STOP. `8a53ec4`. Xem [API cấu hình rung](api.md) và [bộ điều khiển trên ESP32](../hardware/firmware/src/vibration_controller.cpp).
- Đã thêm nút **Thử rung** tạm ở Tổng quan để kiểm tra phản hồi motor. Sau đó nút này được ẩn theo yêu cầu. Mã lệnh thử rung và cảnh báo tự động vẫn được dùng bởi các luồng phù hợp. `84902da`.
- Khi rung từng có báo cáo mất tín hiệu. Phần thống kê đã giảm ghi thừa và loại thời gian motor chạy khỏi cửa sổ so sánh trước/sau rung. Chưa có phép đo điện trên bo để xác nhận motor gây mất tín hiệu. P1 cũng từng `MISSING` trong phiên **chỉ đo góc** khi nhắc rung tự động không chạy. `ec52546`.
- Thời gian chờ rung, thời gian chờ email và độ mới của heartbeat là ba thông số riêng. `hold_ms` không tham gia đọc I²C. Firmware báo `MISSING` khi MPU chưa khởi tạo được hoặc đang chờ lần thử lại sau lỗi đọc. Backend đánh dấu heartbeat quá 6 giây là `stale`, quá 15 giây là `offline`. Dashboard có thể hiển thị “Mất kết nối” ngay ở trạng thái `stale`. Xem [mã đọc MPU](../hardware/firmware/src/mpu_reader.cpp) và [cấu hình timeout](../backend/config/runtime.js).

## 5. Kiểm thử và chẩn đoán trên ESP32 thật

### P2 báo `MISSING`

- Quan sát MQTT trực tiếp thấy P2 báo `MISSING` trong 28/28 heartbeat, còn P1, P3 và P4 báo `OK`. MQTT và backend vẫn online. Sau khi sửa backend và Dashboard, một lượt đo khác vẫn thấy P2 `MISSING` trong 25/25 gói, xác nhận trạng thái phát ra từ ESP32.
- Đã sao lưu phân vùng chương trình `app0`, nạp bộ quét I²C tạm qua `COM10` với sự đồng ý của người dùng, quét hai địa chỉ `0x68` và `0x69` trên các kênh TCA9548A rồi khôi phục firmware gốc. Lần đọc flash liền mạch gặp treo và lỗi truyền nối tiếp. Sau đó đã chuyển sang đọc từng khối ở baud thấp, kiểm tra checksum từng khối và toàn phân vùng. Sau khi khôi phục, `verify_flash` xác nhận nội dung khớp bản gốc.
- Cả sáu lượt quét đọc được P2 trên kênh 1 ở `0x68`, đọc đúng thanh ghi nhận dạng và đủ 14 byte. Các kênh 0, 2 và 3 cũng phản hồi ở `0x68`. Sau khôi phục, cả bốn MPU báo `OK` trong 18 gói đầu. P2 tiếp tục `OK` trong 25 gói tiếp theo. Kết quả cho thấy đường I²C đang hoạt động lúc quét. Giao dịch gây lỗi ban đầu chưa được ghi lại.

### Phiên đo khoảng một phút và P1 báo `MISSING`

- Phiên `ses_1796888321829_bf27efbc73264bfb` bắt đầu lúc **14:38** ngày 10/12/2026 ở chế độ chỉ đo góc. ESP32 xác nhận STOP và phiên chốt ở **64,144 giây**. Firebase có đủ **640 cụm đã nhận qua MQTT** và một bản tổng hợp cuối.
- P2, P3 và P4 có góc hợp lệ trong **640/640 cụm**. P1 có góc trong **110 cụm**, rồi `MISSING` trong **530 cụm** và vẫn thiếu khi ESP32 về `IDLE`. Toàn phiên có **10,900 giây hợp lệ** và **53,244 giây thiếu hoặc không hợp lệ**. Nhật ký có một khoảng gián đoạn mẫu. [Chi tiết phiên một phút](http://127.0.0.1:1881/spt/history?session=ses_1796888321829_bf27efbc73264bfb).
- Khởi động lại qua COM10 ở lần kiểm tra sau vẫn thấy P1 `MISSING`. Đã đối chiếu với lần quét trước, khi kênh 0 và MPU trên kênh này đều đọc được. Người dùng đổi chéo module P1/P2. Sau thao tác cả bốn MPU hoạt động lại. Lỗi chập chờn chưa tái hiện ổn định sau đổi chéo nên chưa thể quy cho riêng module, dây nối hay kênh I²C.

### Cảnh báo email khi gián đoạn MQTT

- Trước bài thử, Firebase có ba cảnh báo từ ESP32 thật ở trạng thái `accepted`, đều được SMTP tiếp nhận ở lần gửi đầu. Kết nối và xác thực SMTP cũng được kiểm tra trực tiếp bằng `verify()`. Kiểm thử tự động đã qua các tình huống gửi lại sự kiện, xử lý đồng thời, lỗi kết nối SMTP và phản hồi không rõ sau khi gửi.
- Phiên `ses_1796900944846_603c32351efa40a7` chạy với mốc tư thế trên ESP32. Tạm đặt ngưỡng email **2° trong 30 giây** để thử, rồi khôi phục về **15° trong 300 giây** khi kết thúc. Giữ nguồn ESP32, ngắt broker cục bộ và khởi động lại broker. Đường MQTT gián đoạn khoảng **27 giây**. ESP32 về online với cùng mã khởi động và tiếp tục đúng phiên. Bản tổng hợp cuối có **129,4 giây trên tổng 133,334 giây** đo hợp lệ.
- Đợt lệch bắt đầu khi broker còn gián đoạn và đạt đủ thời gian giữ sau khi MQTT đã phục hồi. Firebase ghi đúng một sự kiện đủ điều kiện và một email `accepted` lúc **18:10:25**, với **một lần gửi**. Người dùng tìm thấy **đúng một thư** trong Gmail theo `Message-ID` khớp nhật ký. Bài thử xác nhận phục hồi MQTT, lưu nhật ký và thư thực nhận trong kịch bản này. Trường hợp sự kiện đạt đủ thời gian giữ trước khi kết nối phục hồi và kịch bản ngắt riêng Wi-Fi của ESP32 chưa được thử trực tiếp. [Chi tiết phiên thử email](http://127.0.0.1:1881/spt/history?session=ses_1796900944846_603c32351efa40a7).

## 6. Hoàn thiện giao diện và lịch sử Git

| Mốc | Nội dung |
| --- | --- |
| [PR #2](https://github.com/torusama/IoT_KhoGaMixi/pull/2) | Xử lý xung đột flow Dashboard bằng cách sinh lại từ mã nguồn đã hợp nhất. Push `f0961ff` lên `account`, GitHub xác nhận có thể merge. PR #2 vào `main` ở `fae3a8d`. |
| [PR #3](https://github.com/torusama/IoT_KhoGaMixi/pull/3) | Nhánh `codex/vib-email-alerts` tập hợp các thay đổi MQTT, phiên đo, tư thế, rung, email và Nhật ký. Sau khi PR #2 merge, sinh lại flow để xử lý xung đột và push `2b7e899`. Kiểm tra trong Chrome đã đăng nhập thấy **Ready to merge**. GitHub sau đó ghi nhận PR #3 đã merge ở `351f317`. |
| [`23af8c5`](https://github.com/torusama/IoT_KhoGaMixi/commit/23af8c5), [`46c420a`](https://github.com/torusama/IoT_KhoGaMixi/commit/46c420a) | Hai commit riêng cho heartbeat độc lập với Firebase và Dashboard giữ số đo khi lỗi chi tiết phiên. Đã push lên nhánh sau khi PR #3 merge. Kiểm tra Git tại thời điểm đó cho thấy hai commit có thể hợp nhất sạch với `main` qua PR mới. |
| [`a88517f`](https://github.com/torusama/IoT_KhoGaMixi/commit/a88517f) | Thay mã kỹ thuật phiên bản và hiệu chuẩn bằng **Mốc so sánh tư thế** ở hai thẻ trong Cài đặt. Đã xem cả hai thẻ trên Chrome. |
| [`84902da`](https://github.com/torusama/IoT_KhoGaMixi/commit/84902da) | Bỏ tab Demo khỏi Dashboard và ẩn nút **Thử rung** trên Tổng quan. Kiểm tra Chrome thấy còn bốn tab **Tổng quan**, **Nhật ký**, **Tiến trình**, **Cài đặt**, và nút **Bắt đầu kiểm tra** vẫn hiển thị. Hai commit giao diện được tách riêng và push lên `codex/vib-email-alerts`. |

Các mốc kiểm thử đã ghi nhận gồm 186 bài backend/hình học qua với hai bài Firebase Emulator được bỏ qua trong lần chạy đó, 36 bài Dashboard qua và 27 kiểm tra firmware native qua. Kiểm thử SMTP bằng giả lập và bài thử nhận thư qua Gmail là hai nguồn bằng chứng riêng. Khi nghiệm thu tiếp, điểm cần theo dõi là tình trạng `MISSING` chập chờn của MPU trên bo thật và khả năng gửi lại sự kiện đã đủ điều kiện trong lúc thiết bị hoàn toàn mất mạng.
