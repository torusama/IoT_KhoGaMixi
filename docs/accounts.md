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
