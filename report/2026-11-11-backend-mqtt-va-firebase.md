# 11/11/2026 — Xây dựng backend MQTT và lưu phiên trên Firebase

[Nhật ký thay đổi](README.md) · `dd86c09` · `8c641df` · `8bef482`

> Bản ghi dưới đây mô tả trạng thái của dự án ngày 11/11/2026. Các liên kết đã được cập nhật theo cấu trúc hiện nay. Để chạy phiên bản hiện tại, xem [hướng dẫn cài đặt](../docs/setup.md).

- **Dự án:** IoT_KhoGaMixi — Smart Posture Tracker.
- **Căn cứ:** [PLAN.md](../docs/PLAN.md), bốn hướng giải quyết đã thống nhất và kết quả triển khai/kiểm thử trong ngày.
- **Phiên bản codebase đã commit:** `8c641df` — `feat: add MQTT and Firebase backend with Node-RED APIs`.

## 1. Kết quả đạt được trong ngày

Đã xây dựng nền tảng backend, cấu hình Firebase Realtime Database thật và chạy thử thành công luồng:

```text
Simulator ESP32 → MQTT Broker → Node-RED/backend → Firebase Realtime Database
       ↑                              ↓
       └──────── Lệnh và ACK ──────────┘
```

Người dùng đã thực hành chạy các tiến trình, gửi Start/Stop, xem số đo mô phỏng và kiểm tra phiên được lưu trên Firebase. Sau khi thử nghiệm, người dùng xác nhận mọi bước đã hoàn thành tốt. API hiện tại cũng xác nhận một phiên đã kết thúc và được lưu bền.

Kết quả này xác nhận đường truyền và phần backend hoạt động với thiết bị mô phỏng. Chưa dùng kết quả đó để nghiệm thu độ chính xác cảm biến, đường cong lưng trên người hoặc hoạt động motor thật.

## 2. Công việc về kế hoạch và tài liệu

- Đã đọc proposal và tài liệu hướng giải quyết, xác định phạm vi bản đầu: ESP32, bốn MPU6050, TCA9548A, ba cung 2D và motor rung.
- Đã tạo [PLAN.md](../docs/PLAN.md), gồm mục tiêu, kiến trúc, các giai đoạn G0–G6, lộ trình 8 tuần, phân công, yêu cầu F01–F08 và các nhóm nghiệm thu T01–T17.
- Đã cập nhật [architecture.md](../docs/architecture.md), [mqtt-contract.md](../docs/mqtt-contract.md), [setup.md](../docs/setup.md) và README các phần backend/frontend/tests.
- Đã bổ sung [API](../docs/api.md) cho frontend và [hướng dẫn tích hợp thiết bị](../docs/setup.md) cho firmware v2.

### Đối chiếu bốn hướng giải quyết

| Hướng đã thống nhất | Công việc đã thực hiện | Giới hạn hiện tại |
|---|---|---|
| D01 — Đồng bộ tài liệu | Có kế hoạch, kiến trúc, setup, contract và hướng dẫn API/firmware phản ánh codebase | Chưa có đầy đủ các tài liệu riêng về geometry conventions và decision ownership dự kiến trong G0 |
| D02 — ESP32 là nguồn tính chính | Backend nhận/kiểm tra/lưu kết quả; không tạo một bộ thống kê tư thế khác từ số gói MQTT | Tính toán phía thiết bị hiện được simulator thực hiện; còn phải triển khai trên firmware thật |
| D03 — Thống nhất dấu và hệ trục | Contract/validator dùng thứ tự P1–P4, relative P1−P2/P2−P3/P3−P4; có fixture và curve mô phỏng | Chưa xác minh dây, hướng trục, hiệu chuẩn hoặc sửa/kiểm chứng đầy đủ trên phần cứng |
| D04 — Phiên có kiểm tra và xác nhận | Backend điều phối command/session; simulator có PREFLIGHT, ACK, boot/session ID và xử lý lệnh lặp | Firmware ESP32 hiện có chưa hoàn thiện cơ chế v2 này |

## 3. Codebase đã xây dựng

| Thành phần | Nội dung đã có | Tệp/thư mục chính |
|---|---|---|
| MQTT broker phát triển | Broker local có xác thực và ACL riêng cho backend/thiết bị | [dev-broker.js](../backend/scripts/dev-broker.js) |
| Cấu hình Mosquitto | Password hash/ACL generator, cấu hình broker, template TLS và Compose | Có trong commit `8c641df`, đã gỡ ngày 13/12/2026 |
| Giao thức MQTT v2 | Validator cho state, ACK, telemetry, summary/final, event; các message mẫu | [protocol.js](../backend/integrations/mqtt/protocol.js), [examples/](../backend/integrations/mqtt/examples/) |
| MQTT transport | Subscribe/publish, reconnect, xử lý timeout; gửi command và receipt | [transport.js](../backend/integrations/mqtt/transport.js) |
| Điều phối phiên/lệnh | START, STOP, SET_REFERENCE, SET_REMINDER, TEST_VIBRATION, CONFIG; pending/accepted/applied/rejected/unknown/cancelled | [service.js](../backend/logic/service.js) |
| Node-RED | Flow nhận MQTT, kiểm tra/lưu/receipt, maintenance và HTTP API | [flows.json](../backend/node-red/flows.json), [nodes/](../backend/node-red/nodes/) |
| Lưu trữ | FileStore phát triển và FirebaseStore dùng Admin SDK; khóa ổn định, chống lưu lặp và bảo toàn JSON null | [store.js](../backend/integrations/firebase/store.js) |
| API/frontend client | REST cho lệnh/lịch sử/báo cáo, SSE cho realtime; client ES module | [api.js](../backend/node-red/api.js), [posture-api.js](../frontend/assets/js/posture-api.js) |
| Simulator | Thiết bị ảo có state/heartbeat, preflight, ACK, góc/cung mẫu, summary/final và retry đến receipt | [simulator.js](../backend/scripts/simulator.js) |
| Kiểm thử | Logic, giao thức, lưu trữ, broker ACL, Node-RED/REST/SSE và Firebase Emulator | [tests/backend/](../tests/backend/) |

Backend phân biệt việc thiết bị đã STOP với việc final đã lưu bền. State retained không tự xác nhận online; timeout không tự tạo phiên mới. Summary cộng dồn không được cộng lặp, event cũ không thay revision mới, dữ liệu đến muộn được giữ đúng danh tính phiên.

Đường nhận telemetry dùng thông tin phiên nhỏ có cache giới hạn, tránh đọc lại toàn bộ lịch sử cho mỗi gói. Queue có giới hạn; dữ liệu trực tiếp có thể được bỏ qua khi chịu tải, còn summary/event/final cần retry và receipt sau lưu thành công.

## 4. Các thao tác cấu hình và chạy thực tế đã hoàn thành

### 4.1. Môi trường local

- Đã có thư viện Node.js của backend và file cấu hình local được sinh bằng `npm run configure`.
- Đã chạy broker, backend và simulator bằng ba terminal trong `D:\IoT_KhoGaMixi\backend`:

```text
npm run broker
npm start
npm run simulator
```

- Đã xác định lệnh npm phải chạy tại `backend/`, nơi có `package.json`; có thể dùng `npm --prefix ./backend ...` nếu đứng ở thư mục gốc.
- Đã kiểm tra Node-RED khởi động, nạp đúng flow và phục vụ tại `http://127.0.0.1:1880`.
- Editor đang tắt theo cấu hình; việc điều khiển thử nghiệm thực hiện qua API/PowerShell.

### 4.2. Firebase thật

- Đã tạo và cấu hình Realtime Database cho project **iot-khogamixi**; đã được hướng dẫn chọn locked mode phù hợp với backend Admin SDK. Chưa kiểm tra lại rules đang triển khai trên Console trong lần lập nhật ký này.
- Đã cấu hình backend dùng Firebase thay cho file local, với database URL:

```text
https://iot-khogamixi-default-rtdb.asia-southeast1.firebasedatabase.app/
```

- Đã thiết lập đường dẫn service-account JSON cục bộ và xác thực backend thành công với Firebase Admin SDK.
- Emulator không được bật trong cấu hình Firebase thật đang dùng.
- `.env` và thư mục chứa key được Git bỏ qua; báo cáo này không chứa token, mật khẩu hoặc nội dung private key.

### 4.3. Git

- Đã thêm `/review/` vào `.gitignore` theo yêu cầu.
- Đã loại cấu hình local, secrets, runtime, cache và node_modules khỏi commit.
- Đã commit 54 tệp của phần kế hoạch/codebase/tài liệu/kiểm thử tại commit `8c641df`.
- Cấu hình `.env` dùng cho Firebase thật được bổ sung sau commit và vẫn là cấu hình local không được Git theo dõi.

## 5. Bằng chứng chạy thử

### 5.1. Kiểm tra API backend

Kết quả đọc API trong lúc lập nhật ký:

| Chỉ số | Kết quả |
|---|---|
| Backend `ready` | `true` |
| Storage driver | `firebase` |
| MQTT connected | `true` |
| Protocol version | `2` |
| Project ID trong cấu hình | `iot-khogamixi` |
| Emulator trong cấu hình | Tắt |

Các lần kiểm tra thiết bị trước đó trong phiên làm việc ghi nhận `esp32_01` online, IDLE và `simulated:true`.

### 5.2. Phiên người dùng đã thực hành

Người dùng đã chạy luồng hướng dẫn: chuẩn bị Bearer header từ `.env` → gửi START → chờ applied → xem số đo → gửi STOP → kiểm tra trạng thái lưu phiên/Firebase.

API lịch sử xác nhận:

| Trường | Giá trị |
|---|---|
| Device ID | `esp32_01` |
| Session ID | `ses_1794411571685_c1611bdaefc8477a` |
| Mode | `measurement_only` |
| Trạng thái phiên | `stopped` |
| Storage driver | `firebase` |
| Storage status | `saved` |
| Cloud status | `saved` |
| Thời gian đo hợp lệ | `34766 ms`, khoảng 34,8 giây |
| Thời gian metric theo mốc | `0 ms` |

`valid_metric_ms=0` phù hợp với phiên measurement_only. Chưa ghi nhận thử nghiệm thủ công SET_REFERENCE rồi START mode reference để nghiệm thu histogram theo mốc cá nhân.

### 5.3. Kiểm thử trong quá trình phát triển codebase

Các kết quả dưới đây đã được chạy trong quá trình xây dựng codebase trước khi người dùng thực hành. Không quy chúng thành các phép thử phần cứng do người dùng đã thực hiện.

| Lệnh | Kết quả đã ghi nhận | Phạm vi |
|---|---|---|
| `npm run check` | Kiểm tra thành công 28 tệp JavaScript/JSON | Cú pháp và JSON của backend |
| `npm test` | 24 test đạt, 1 test Firebase được skip trong chế độ chạy thường | Logic/giao thức, Node-RED thật, broker MQTT, REST/SSE, lưu file và phục hồi |
| `npm run test:firebase` | 3 test đạt, không skip | Tích hợp Node-RED/MQTT, Firebase Admin SDK với RTDB Emulator và broker ACL |

Đã có test cho một số tình huống liên quan T05/T06/T08/T12 như chế độ chỉ đo, command trùng, ACK mất, boot sai, snapshot/event lặp và cập nhật đến sai thứ tự. Đây là bằng chứng cho nhánh backend/mô phỏng; chưa đánh dấu hoàn thành toàn bộ các nhóm nghiệm thu T01–T17.

## 6. Đối chiếu tiến độ với các giai đoạn trong PLAN

| Giai đoạn | Tiến độ ghi nhận ngày 11/11/2026 | Phần còn lại |
|---|---|---|
| G0 — Quy ước và nền tảng | Đã có PLAN, architecture, setup, contract v2, API, template cấu hình, ví dụ và hướng dẫn thiết bị | Hoàn thiện tài liệu geometry/decision riêng và rà đồng bộ khi firmware được nâng cấp |
| G1 — Thu nhận và góc | Firmware thu nhận/lọc cũ đã có từ trước; hôm nay chưa có bằng chứng thử phần cứng mới | Xác minh mapping/trục, bias/offset, timestamp 64 bit, noise/skew và đồ gá |
| G2 — Ba cung | Có curve mô phỏng và fixture phục vụ backend/client | Triển khai/kiểm chứng curve builder trên ESP32, thử thẳng/C/S và khoảng cách thực |
| G3 — Phiên và tích lũy cục bộ | Backend và simulator đã điều phối phiên/ACK, cung cấp summary/final | Session manager, thống kê/event và motor driver trên firmware thật |
| G4 — MQTT và cloud | Đã triển khai nhánh backend; chạy xuyên suốt với simulator và lưu phiên lên Firebase thật | Ghép firmware v2, kiểm chứng retry/receipt/mất mạng trên ESP32 và broker dùng được ngoài loopback |
| G5 — Trải nghiệm | Đã có REST/SSE, client JavaScript và API lịch sử/báo cáo | Dashboard hoàn chỉnh, thử mốc/histogram, rung thật và dịch vụ gửi email |
| G6 — Internet/lỗi/bàn giao | Có kiểm thử tự động backend và cấu hình triển khai mẫu | TLS/HTTPS thực tế, thử hai mạng Internet, phần cứng, phiên >72 phút, số đo sai số và demo đầy đủ |

Tiến độ hiện tại tập trung vào nhánh backend/cloud có thể phát triển trước bằng simulator theo PLAN. Chưa coi G1–G6 hoặc các tuần tương ứng đã hoàn tất chỉ vì luồng mô phỏng chạy thành công.

## 7. Công việc tiếp theo theo thứ tự ưu tiên

1. Thử SET_REFERENCE khi IDLE, chờ ACK applied/config mới, rồi START với mode reference để kiểm tra histogram và lưu mốc.
2. Thử thủ công mất kết nối/restart broker hoặc simulator, theo dõi online/stale/offline và trạng thái phiên; đối chiếu giới hạn mất dữ liệu qua reboot.
3. Hoàn thiện firmware v2 theo [hướng dẫn tích hợp thiết bị](../docs/setup.md), gồm boot/session ID, preflight, ACK, heartbeat/state, summary/event/receipt và cấu hình MQTT.
4. Kiểm tra lần lượt bốn MPU6050/TCA9548A, hướng lắp và hiệu chuẩn; triển khai ba cung, thống kê và motor trên thiết bị thật.
5. Xây dashboard từ REST/SSE/client đã có, gồm điều khiển, số đo, đường cong, histogram và lịch sử.
6. Chuẩn bị broker ESP32 truy cập được, triển khai MQTT TLS/HTTPS và thử điều khiển từ mạng khác. Broker phát triển hiện chỉ nghe loopback.
7. Tích hợp dịch vụ gửi email, tiếp tục các phép thử phần cứng/đồ gá, độ trễ, phiên dài và tiêu chí còn lại trong PLAN.

Các hạng mục chưa được xác nhận trong ngày: motor thật, sai số Pitch/đường cong, tháo/đeo lại, dashboard hoàn chỉnh, gửi email thực, Docker Compose/Mosquitto chạy thực tế và nghiệm thu truy cập Internet từ hai mạng khác nhau.
