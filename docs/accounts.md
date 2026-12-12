# Tài khoản và cảnh báo email

Mỗi người dùng đăng nhập bằng Firebase Authentication Email/Password và xác minh email trước khi vào Dashboard. Dữ liệu của mỗi tài khoản nằm dưới `spt/users/<uid>` trong cùng một Firebase Realtime Database. Node-RED lấy UID từ phiên Firebase, giới hạn lệnh và truy vấn theo UID, rồi dùng Firebase Admin SDK để ghi và đọc. Database Rules chặn truy cập trực tiếp từ trình duyệt. Dashboard gửi dữ liệu thật qua HTTP riêng cho từng phiên đăng nhập. Trang **Demo** vẫn dùng dữ liệu mô phỏng riêng.

## Bật trên Firebase

1. Trong Firebase Console, bật **Authentication → Sign-in method → Email/Password**, tạo **Realtime Database** và lấy **Web API Key** của dự án. Dùng cùng một Project ID cho Auth, Realtime Database và tài khoản dịch vụ của backend.
2. Trong `backend/.env`, giữ thông tin MQTT và `API_TOKEN` hiện có, rồi điền các giá trị dưới đây. Trên mỗi máy chạy backend, đặt tệp khóa đã cấp vào `backend/secrets/firebase-admin.json`. Backend tính đường dẫn tương đối từ thư mục `backend`, kể cả khi chạy từ thư mục khác. Tệp khóa và `backend/.env` nằm ngoài Git. Nếu máy chủ dùng Application Default Credentials, hãy bỏ dòng `GOOGLE_APPLICATION_CREDENTIALS`.

   ```dotenv
   ACCOUNT_ENABLED=true
   STORE_DRIVER=firebase
   FIREBASE_PROJECT_ID=your-project-id
   FIREBASE_DATABASE_URL=https://your-database-url.firebasedatabase.app
   FIREBASE_WEB_API_KEY=your-web-api-key
   GOOGLE_APPLICATION_CREDENTIALS=secrets/firebase-admin.json
   FIREBASE_ROOT=spt
   ```

3. Triển khai Database Rules từ [cấu hình Firebase của dự án](../backend/integrations/firebase/firebase.json). Từ thư mục `backend` với Firebase CLI đã đăng nhập, chạy `npm exec -- firebase deploy --only database --project your-project-id --config integrations/firebase/firebase.json`.
4. Cài lại dependency backend bằng `npm ci`, khởi động lại backend và Dashboard, rồi mở `/spt/dashboard`. Cấu hình triển khai Internet áp dụng [hướng dẫn HTTPS và MQTT TLS](setup.md). Reverse proxy giữ nguyên `Host`, phục vụ cả Dashboard và các đường dẫn `/spt/account/` qua HTTPS. Bật `ACCOUNT_COOKIE_SECURE=true` nếu triển khai HTTPS với `NODE_ENV` khác `production`.

Trang đăng ký nhận email trước. Backend dùng SMTP trong phần dưới để gửi mã xác nhận 6 số. Nhập mã trên Dashboard, đặt mật khẩu từ 15 đến 128 ký tự rồi trở về trang đăng nhập. Mỗi mã có hiệu lực 10 phút và tối đa 5 lượt nhập. Bạn có thể yêu cầu mã mới sau 60 giây. Firebase tiếp tục gửi liên kết để đặt lại mật khẩu.

## Ghép ESP32

### Ghép tự động qua USB trên Windows

Với Dashboard cục bộ chạy ở chế độ ESP32, đăng nhập rồi cắm ESP32 vào máy chạy Dashboard bằng cáp USB dữ liệu. Dashboard tự kiểm tra cổng USB và ghép bo với tài khoản đang mở. Nếu tài khoản đã có thiết bị khác, mở **Cài đặt → Ghép nối thiết bị** để thêm ESP32.

Để bàn giao bo, rút cáp USB dữ liệu khoảng 6 giây để Windows xác nhận cổng đã ngắt, rồi cắm lại với Dashboard của tài khoản tiếp theo đang mở. Máy chủ giải phóng quyền ghép và đánh dấu phiên đang đo là gián đoạn. Các phiên đã lưu vẫn xem được trong **Nhật ký** của tài khoản đã đo. Dashboard đang mở của tài khoản vừa ngắt sẽ chờ người dùng chọn **Ghép lại ESP32** trước khi tự ghép lại. Quyền ghép theo USB dựa trên cổng vật lý, nên việc mất Wi-Fi tạm thời không giải phóng bo.

Chuẩn bị bo một lần theo [hướng dẫn ESP32](device-integration.md), với driver CP210x và firmware hỗ trợ ghép USB. Ghép nối gắn ID đã xác thực của bo với tài khoản. Khi ESP32 kết nối Wi-Fi và gửi heartbeat MQTT, Dashboard hiển thị trạng thái online. Chế độ này áp dụng cho một ESP32 đã cấu hình trên máy Windows chạy web cục bộ.

### Ghép bằng mã trên máy chủ dùng chung

Đăng ký tài khoản MQTT của từng ESP32 với broker như [hướng dẫn thiết bị](device-integration.md). Người vận hành tạo mã ghép nối theo `DEVICE_ID` đã cấp cho thiết bị. Từ `backend` chạy lệnh sau.

```powershell
npm run account:pair -- esp32_01
```

Mã có hiệu lực 15 phút và chỉ dùng được một lần. Người vận hành đưa mã này cho người dùng. Trong Dashboard, vào **Cài đặt → Ghép nối thiết bị**, nhập **Mã ghép nối** rồi bấm **Ghép nối**. Dashboard tự xác định mã ESP32 tương ứng và chọn thiết bị vừa ghép. Thiết bị gửi heartbeat mới sẽ hiển thị trạng thái kết nối. Một tài khoản có thể ghép nhiều ESP32 và chọn thiết bị đang xem. Mỗi ESP32 có một chủ sở hữu. Mã mới chỉ cấp được cho thiết bị chưa ghép. Chạy một Node-RED backend làm đầu mối MQTT cho dự án này.

Phiên đo cũ dưới `spt/sessions` vẫn nằm ở đường dẫn cũ. Account mode bắt đầu ghi dữ liệu mới từ lúc ghép và yêu cầu mở phiên đo mới cho ESP32 đã có phiên chạy trước đó.

## Hiệu chỉnh tư thế chuẩn cá nhân

Hướng dẫn chuẩn bị hiển thị lần lượt **Chân & ghế → Vai & cổ → Đai cảm biến**. Sau bước cuối, popup mở mô hình **3D lớn** để xoay/xem tư thế, kèm **2D thu nhỏ bên dưới**, số đo P1–P4 và nút **Hiệu chỉnh & lưu mốc**. Cả hai hình dùng cùng số đo MPU. Có thể đóng bằng nút X hoặc Escape rồi mở lại; lưu thành công hiển thị xác nhận trong popup và nút **Hoàn tất**. Các dấu tick hoàn tất và checkbox dùng chung icon `mdi-check`.

Sau khi đăng nhập, tài khoản chưa có mốc được đưa vào màn hình thiết lập gồm **Đăng nhập → Kết nối thiết bị → Hiệu chỉnh mốc**. Menu điều hướng, nút đo, biểu đồ, nhật ký và tiến trình chưa hiển thị và chưa tải lịch sử. Mở trực tiếp đường dẫn Nhật ký/Tiến trình/Cài đặt cũng hiển thị thiết lập khi chưa hoàn tất. Lưu mốc thành công tự mở các tab; trạng thái hoàn tất được khôi phục từ mốc trong Firebase khi đăng nhập hoặc tải lại. Với tài khoản đã thiết lập, lịch sử vẫn dùng được khi thiết bị offline; cấu hình cảm biến thay đổi thì yêu cầu lấy lại mốc.

Tài khoản chưa có mốc sẽ thấy hướng dẫn chỉnh ghế, đặt chân, đỡ lưng dưới và thả lỏng theo [OSHA](https://www.osha.gov/etools/computer-workstations/positions). Hình người và các góc P1–P4 cập nhật từ `idle_sample` của ESP32, không dùng dữ liệu giả. Người dùng xác nhận đã chỉnh cách ngồi rồi bấm **Hiệu chỉnh tư thế chuẩn** và giữ yên khoảng 5 giây. Mất mẫu, thiếu MPU hoặc góc biến động quá 2° làm cửa sổ ổn định bắt đầu lại; hệ thống chỉ ghi mốc khi đủ bốn cảm biến hợp lệ. Hình lưng dùng tỷ lệ tương đối nếu chưa có khoảng cách lắp đo thực tế.

Backend lấy trung bình góc theo vòng tròn từ các mẫu sau thời điểm bấm, không nhận góc do trình duyệt gửi. Mốc hiện tại và lịch sử lưu tại `spt/users/<uid>/posture_calibrations/<device_id>/{current,history}` trong Firebase. Mỗi tài khoản tự hiệu chỉnh mốc; mốc lưu sẵn trên ESP32 của người trước không tự trở thành mốc của tài khoản mới. Mở **Cài đặt → Hiệu chỉnh lại** để đổi mốc. Có thể chọn dung sai hiển thị 1–45°, mặc định 10°; đây là ngưỡng so sánh do ứng dụng chọn, không phải ngưỡng y khoa. Mốc mới chỉ thay thế mốc cũ sau khi lưu thành công.

Khi bấm **Bắt đầu kiểm tra**, backend lấy mốc của tài khoản từ Firebase và sao chép vào `sessions/<session_id>/personal_reference`. Firmware có `personal_reference_supported: true` nhận cùng mốc trong `START.personal_reference`, chạy phiên `reference`, tính RMS độ lệch của cả bốn MPU với wrap ±180° và đưa chỉ số đó vào bộ điều khiển rung sẵn có. Mốc được đóng băng trong `config_snapshot` của phiên; ESP32 chỉ giữ bản này trong phiên, không ghi đè mốc NVS của thiết bị. Phiên mới luôn nhận lại mốc của chủ tài khoản hiện tại. So sánh góc cá nhân không yêu cầu khoảng cách hoặc thay đổi xác nhận hình học.

Luồng setup, giữ yên 5 giây, lưu Firebase và popup 3D/2D được giữ nguyên. Thao tác hiệu chỉnh không gửi lệnh bật hoặc thử rung. Khi thiếu bất kỳ MPU nào, RMS không hợp lệ và bộ điều khiển dừng nhắc tự động. Giao diện vẫn so sánh từng P1–P4 theo dung sai cá nhân; cấu hình ngưỡng, thời gian và bật/tắt rung của firmware được giữ riêng. Firmware cũ chưa hỗ trợ nhận mốc cá nhân tiếp tục chạy `measurement_only` đến khi nạp bản mới.

Kiểm thử giao diện hiệu chỉnh: với Dashboard đang chạy, đặt `SPT_DASHBOARD_MODE=calibration` rồi chạy `node tests/frontend/dashboard-browser.js` từ thư mục gốc. Chế độ kiểm thử chặn API bằng dữ liệu giả trong Chrome headless; không hiệu chỉnh hoặc gửi lệnh tới ESP32 thật.

## Chuyển động trực tiếp

Firmware lấy góc MPU ở 50 Hz và gửi mẫu mới nhất lên topic MQTT `posture/<device_id>/live` tối đa 20 Hz (50 ms), QoS 0, không retain, không xếp hàng gửi lại. Mẫu này được chụp riêng từ sensor task nên không phải chờ cụm telemetry nhận xác nhận ghi Firebase. Heartbeat, phiên đo, mốc hiệu chỉnh và lịch sử vẫn giữ đường ghi bền vững hiện có.

Dashboard xem trước 2D/3D qua SSE được xác thực cookie tại `GET /spt/account/api/v1/devices/<device_id>/live`. Backend chỉ phát các trường góc/cảm biến cho chủ thiết bị, kiểm tra boot và revision, loại mẫu cũ; gateway chuyển từng chunk ngay thay vì đợi JSON hoàn tất. Luồng tự nối lại để kiểm tra phiên đăng nhập và quyền sở hữu. Trình duyệt gộp cập nhật theo animation frame, không phát lại hàng đợi chuyển động cũ. Mẫu trực tiếp quá 800 ms không được giữ như số đo hiện tại; REST 1 giây vẫn cập nhật trạng thái lệnh/mốc và làm đường dự phòng cho firmware cũ.

Luồng preview không ghi mọi khung hình vào Firebase và không phát receipt. Khi dùng Mosquitto riêng, tạo lại ACL bằng `npm run broker:config` để backend được đọc và từng thiết bị chỉ được ghi topic `/live` của chính nó. Không thay đổi thuật toán lọc MPU hoặc chức năng rung.

## Thông báo trong Dashboard

Chuông bên cạnh tài khoản hiển thị thông báo ghép ESP32 và ngắt USB. Mỗi tài khoản giữ tối đa 100 thông báo mới nhất tại `spt/users/<uid>/notifications` trong Firebase Realtime Database (tiền tố theo `FIREBASE_ROOT`). Thông báo được tạo ở backend, không tạo lại khi Dashboard kiểm tra USB định kỳ. Bấm một thông báo hoặc **Đọc tất cả** để lưu trạng thái đã đọc; trạng thái này giữ nguyên khi tải lại trang hoặc đăng nhập trên máy khác. Danh sách chỉ đọc và cập nhật qua API xác thực của chính tài khoản.

## Gửi cảnh báo

Cấu hình tài khoản gửi mã đăng ký và cảnh báo ở `backend/.env` rồi khởi động lại backend.

```dotenv
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587
SMTP_USER=your-smtp-user
SMTP_PASSWORD=your-smtp-password
SMTP_FROM=alerts@your-domain.example
```

Cổng 587 dùng STARTTLS. Cổng 465 dùng TLS ngay khi kết nối. Mở **Cài đặt → Cảnh báo qua email**, chọn ngưỡng và thời gian liên tục rồi bật cảnh báo. Mặc định ngưỡng là 15° trong 180 giây. Firmware F07 nhận ngưỡng và thời gian khi bắt đầu phiên dùng mốc, rồi phát một sự kiện khi độ lệch P1 duy trì đủ lâu. Mất mẫu, mẫu không hợp lệ hoặc góc giảm dưới ngưỡng làm bắt đầu lại khoảng thời gian theo dõi. Đổi ngưỡng hoặc thời gian áp dụng cho phiên mới trên firmware F07. Tắt cảnh báo được kiểm tra tại backend trước khi gửi. Firmware cũ vẫn dùng luồng theo dõi mẫu hợp lệ tại backend.

Backend lưu sự kiện và mục chờ gửi cùng một lần ghi Firebase, rồi mới gửi xác nhận lưu cho ESP32. Khi gửi, backend kiểm tra lại email đã xác minh của chủ tài khoản. Lỗi mạng xảy ra trước khi gửi nội dung hoặc mã SMTP 4xx được thử lại tối đa hai lần. SMTP từ chối vĩnh viễn được ghi là thất bại. Nếu mất kết nối lúc gửi nội dung hoặc kết quả còn dở khi backend khởi động lại, nhật ký giữ trạng thái chưa rõ và dừng thử lại để hạn chế gửi trùng. **Máy chủ email đã nhận** là xác nhận SMTP. Khi nghiệm thu, đối chiếu thêm thư trong hộp thư của tài khoản thử. Email chỉ dùng để nhắc tư thế.

## Kiểm thử cục bộ

Trong `backend`, chạy `npm run test:firebase` với JDK 21 để kiểm tra Auth và Realtime Database Emulator. Dùng `SPT_TEST_ACCOUNT_BROWSER=1` để chạy thêm Chrome headless sau khi build Dashboard. Dùng `demo-spt` cùng hai biến `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099` và `FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000` khi tự chạy với `npm run emulators`. Kiểm thử email dùng địa chỉ giả và mô phỏng kết quả SMTP.

Experiment logger chỉ cần `API_TOKEN` và thông tin MQTT khi `ACCOUNT_ENABLED=false`. Nếu bật account mode, đặt `EXPERIMENT_EMAIL` và `EXPERIMENT_PASSWORD` cho chủ sở hữu thiết bị trong `backend/.env`; logger sẽ đăng nhập Firebase lấy cookie phiên trước khi mở MQTT. Không dùng mật khẩu tài khoản chia sẻ hoặc ghi các giá trị này vào log.
