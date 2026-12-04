# Tài khoản và cảnh báo email

Mỗi người dùng đăng nhập bằng Firebase Authentication Email/Password và xác minh email trước khi vào Dashboard. Dữ liệu của mỗi tài khoản nằm dưới `spt/users/<uid>` trong cùng một Firebase Realtime Database. Node-RED lấy UID từ phiên Firebase, giới hạn lệnh và truy vấn theo UID, rồi dùng Firebase Admin SDK để ghi và đọc. Database Rules chặn truy cập trực tiếp từ trình duyệt. Dashboard gửi dữ liệu thật qua HTTP riêng cho từng phiên đăng nhập. Trang **Demo** vẫn dùng dữ liệu mô phỏng riêng.

## Bật trên Firebase

1. Trong Firebase Console, bật **Authentication → Sign-in method → Email/Password**, tạo **Realtime Database** và lấy **Web API Key** của dự án. Dùng cùng một Project ID cho Auth, Realtime Database và tài khoản dịch vụ của backend.
2. Trong `backend/.env`, giữ thông tin MQTT và `API_TOKEN` hiện có, rồi điền các giá trị dưới đây. Tệp tài khoản dịch vụ và `backend/.env` chỉ nằm ở máy chạy backend. Nếu máy chủ chạy bằng danh tính Google Cloud đã cấp quyền, có thể dùng Application Default Credentials thay cho tệp JSON.

   ```dotenv
   ACCOUNT_ENABLED=true
   STORE_DRIVER=firebase
   FIREBASE_PROJECT_ID=your-project-id
   FIREBASE_DATABASE_URL=https://your-database-url.firebasedatabase.app
   FIREBASE_WEB_API_KEY=your-web-api-key
   GOOGLE_APPLICATION_CREDENTIALS=D:/path/to/service-account.json
   FIREBASE_ROOT=spt
   ```

3. Triển khai Database Rules từ [cấu hình Firebase của dự án](../backend/integrations/firebase/firebase.json). Từ thư mục `backend` với Firebase CLI đã đăng nhập, chạy `npm exec -- firebase deploy --only database --project your-project-id --config integrations/firebase/firebase.json`.
4. Cài lại dependency backend bằng `npm ci`, khởi động lại backend và Dashboard, rồi mở `/spt/dashboard`. Cấu hình triển khai Internet áp dụng [hướng dẫn HTTPS và MQTT TLS](setup.md). Reverse proxy giữ nguyên `Host`, phục vụ cả Dashboard và các đường dẫn `/spt/account/` qua HTTPS. Bật `ACCOUNT_COOKIE_SECURE=true` nếu triển khai HTTPS với `NODE_ENV` khác `production`.

Firebase gửi thư xác minh và thư đặt lại mật khẩu. Người dùng mở liên kết trong thư rồi quay lại Dashboard để đăng nhập.

## Ghép ESP32

Đăng ký tài khoản MQTT của từng ESP32 với broker như [hướng dẫn thiết bị](device-integration.md). Người vận hành tạo mã ghép nối theo `DEVICE_ID` đã cấp cho thiết bị. Từ `backend` chạy lệnh sau.

```powershell
npm run account:pair -- esp32_01
```

Mã có hiệu lực 15 phút và chỉ dùng được một lần. Trong Dashboard, nhập **Mã thiết bị** và **Mã ghép nối**. Thiết bị gửi heartbeat mới sẽ xuất hiện ở tài khoản đã ghép. Một tài khoản có thể ghép nhiều ESP32 và chọn thiết bị đang xem. Mỗi ESP32 có một chủ sở hữu. Mã mới chỉ cấp được cho thiết bị chưa ghép. Chạy một Node-RED backend làm đầu mối MQTT cho dự án này.

Phiên đo cũ dưới `spt/sessions` vẫn nằm ở đường dẫn cũ. Account mode bắt đầu ghi dữ liệu mới từ lúc ghép và yêu cầu mở phiên đo mới cho ESP32 đã có phiên chạy trước đó.

## Gửi cảnh báo

Cấu hình tài khoản gửi thư ở `backend/.env` rồi khởi động lại backend.

```dotenv
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587
SMTP_USER=your-smtp-user
SMTP_PASSWORD=your-smtp-password
SMTP_FROM=alerts@your-domain.example
```

Cổng 587 dùng STARTTLS. Cổng 465 dùng TLS ngay khi kết nối. Mở **Cài đặt → Cảnh báo qua email**, chọn ngưỡng và thời gian liên tục rồi bật cảnh báo. Mặc định ngưỡng là 15° trong 180 giây. Cảnh báo dùng độ lệch P1 so với mốc của phiên đo thật. Mất mẫu, mẫu không hợp lệ hoặc góc giảm dưới ngưỡng làm bắt đầu lại khoảng thời gian theo dõi.

Backend lưu cảnh báo trước khi gửi và kiểm tra lại email xác minh của chủ tài khoản. Một khoảng lệch liên tục tạo tối đa một cảnh báo. Nếu backend khởi động lại, hệ thống bắt đầu đo lại thời gian lệch và tiếp tục xử lý các cảnh báo đã lưu. Lịch sử trong **Cài đặt** hiển thị trạng thái gửi. **Máy chủ email đã nhận** là xác nhận SMTP. Kết quả không xác định được giữ lại để tránh gửi trùng khi kết nối bị gián đoạn.

## Kiểm thử cục bộ

Trong `backend`, chạy `npm run test:firebase` với JDK 21 để kiểm tra Auth và Realtime Database Emulator. Dùng `SPT_TEST_ACCOUNT_BROWSER=1` để chạy thêm Chrome headless sau khi build Dashboard. Dùng `demo-spt` cùng hai biến `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099` và `FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000` khi tự chạy với `npm run emulators`. Liên kết xác minh hiện trong log Auth Emulator. Kiểm thử email dùng địa chỉ giả và mô phỏng kết quả SMTP.
