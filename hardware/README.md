# Phần cứng — ESP32 + TCA9548A + 4 MPU6050

Tài liệu dành cho người nhận lại mạch và firmware. Bảng nối dưới đây khớp **source hiện tại**, chưa phải kết quả kiểm tra trên mạch đã lắp. Chưa có ảnh/schematic của đúng breakout thực tế trong repository, nên cần đối chiếu nhãn chân và nguồn của module đang dùng.

Có thể thử đường truyền ESP32 tới Dashboard bằng một MPU. Xem [tích hợp thiết bị thật](../docs/setup.md) để cấu hình MQTT v2 và xác nhận phiên chẩn đoán.

## 1. Chuẩn bị

- Một board ESP32 classic phù hợp cấu hình PlatformIO `esp32dev`, cáp USB truyền dữ liệu và driver USB-UART tương ứng board.
- Một breakout TCA9548A, bốn breakout MPU6050, dây/breadboard hoặc mạch đã hàn.
- Breakout và nguồn phù hợp phương án logic 3.3 V; kiểm tra sơ đồ của đúng module trước khi nối VIN/VCC.
- Đồng hồ đo để kiểm tra nguồn/GND; máy tính cài PlatformIO và Serial Monitor.
- Wi-Fi 2.4 GHz cho ESP32 classic; máy chạy broker nằm cùng LAN và không bị client isolation.

GPIO21/22 là **số GPIO**, không phải vị trí chân thứ 21/22 trên hàng header. ESP32-C3/S3 hoặc board khác không tự dùng được bảng này nếu chưa đổi pin/board và kiểm tra lại.

## 2. Sơ đồ đấu mạch

### 2.1. ESP32 → TCA9548A

| ESP32 | TCA9548A | Ý nghĩa |
|---|---|---|
| GPIO21 | SDA phía upstream | Đường dữ liệu I2C |
| GPIO22 | SCL phía upstream | Xung clock I2C |
| GND | GND | Mass chung |
| Nguồn 3.3 V phù hợp module | VCC/VIN theo sơ đồ breakout | Chọn mức logic 3.3 V trong phương án này |
| GND | A0, A1, A2 | Địa chỉ 7-bit `0x70`; kiểm tra jumper/pull-down sẵn có |
| Không có GPIO reset được cấu hình | RESET/RST | Giữ HIGH bằng pull-up tới nguồn logic theo module; không nối xuống GND khi chạy |

TI quy định A0/A1/A2 chọn địa chỉ và RESET cần pull-up; khi cả ba chân địa chỉ LOW thì địa chỉ là `0x70`. TCA bật các nhánh I2C độc lập để dùng nhiều thiết bị cùng địa chỉ. [Datasheet TCA9548A, `7.4–7.5](https://www.ti.com/lit/ds/symlink/tca9548a.pdf).

Firmware gọi `Wire.begin(21,22)`, clock I2C 100 kHz và timeout 20 ms. Cấu hình nằm trong [sensor_setup.h](firmware/include/sensor_setup.h) và [sensor_setup.cpp](firmware/src/sensor_setup.cpp).

### 2.2. TCA9548A → từng MPU6050

| Vị trí trên lưng | Kênh TCA | TCA → SDA MPU | TCA → SCL MPU | Index trong code |
|---|---:|---|---|---:|
| P1 — lưng trên cùng | 0 | SD0 → SDA | SC0 → SCL | 0 |
| P2 — giữa trên | 1 | SD1 → SDA | SC1 → SCL | 1 |
| P3 — giữa dưới | 2 | SD2 → SDA | SC2 → SCL | 2 |
| P4 — lưng dưới cùng | 3 | SD3 → SDA | SC3 → SCL | 3 |

Trên một số breakout, SD0/SC0 được in SDA0/SCL0; kiểm tra đúng sơ đồ module. Bốn MPU dùng nguồn phù hợp 3.3 V và GND chung; nguồn không đi qua SDn/SCn. AD0 của mỗi MPU phải giữ LOW để khớp `MPU_ADDR=0x68` trong code. Nếu chọn 0x69, source hiện tại sẽ không đọc đúng vì địa chỉ slave đang cố định 0x68.

INT, XDA, XCL của MPU không được firmware hiện tại dùng; không nối chúng thay SDA/SCL. Với IC trần thay vì breakout, phải thiết kế đủ nguồn/decoupling/VLOGIC theo datasheet; bảng này không phải schematic cho IC trần. Thông tin linh kiện gốc: [TDK MPU-6050](https://product.tdk.com/en/search/sensor/mortion-inertial/imu/info?part_no=MPU-6050).

```mermaid
flowchart LR
    ESP[ESP32 GPIO21 SDA và GPIO22 SCL] --> TCA[TCA9548A 0x70]
    TCA -->|SD0 / SC0| P1[P1 lưng trên: MPU 0x68]
    TCA -->|SD1 / SC1| P2[P2 giữa trên: MPU 0x68]
    TCA -->|SD2 / SC2| P3[P3 giữa dưới: MPU 0x68]
    TCA -->|SD3 / SC3| P4[P4 lưng dưới: MPU 0x68]
```

Không đấu cả bốn MPU cùng 0x68 trực tiếp vào một nhánh SDA/SCL. Firmware chọn **một** kênh TCA bằng bit `1 << channel` rồi giao tiếp với MPU trên kênh đó.

### 2.3. Nguồn, pull-up và dây nối

1. Tắt nguồn trước khi thay dây. Xác định đúng 3V3, GND, SDA, SCL theo nhãn board.
2. Giữ toàn bộ đường I2C nối với ESP32 ở mức logic 3.3 V; không kéo SDA/SCL của ESP32 lên 5 V. Nguồn USB 5 V vào đầu USB của dev board khác với mức logic GPIO. [Đặc tính điện ESP32](https://documentation.espressif.com/esp32_datasheet_en.html).
3. Nhiều breakout có sẵn pull-up/ổn áp nhưng thiết kế khác nhau. Kiểm tra upstream và từng nhánh downstream có pull-up phù hợp, về đúng nguồn logic; không cộng điện trở pull-up một cách máy móc khi module đã có. [Hướng dẫn chân breakout TCA của Adafruit](https://learn.adafruit.com/adafruit-tca9548a-1-to-8-i2c-multiplexer-breakout/pinouts).
4. Giữ dây I2C ngắn, GND chắc; nếu chuyển sang dây dài trên đai cần kiểm chứng độ ổn định thực tế.
5. Firmware rung mặc định dùng GPIO25 active HIGH cho module 3 chân có tầng driver. IN phải nhận logic 3.3 V, GND phải chung với ESP32 và VCC theo thông số module; không cấp dòng motor từ GPIO. Có thể đổi chân/polarity hoặc disable qua macro `SPT_VIBRATION_PIN`, `SPT_VIBRATION_ACTIVE_HIGH`, `SPT_VIBRATION_ENABLED` trong `device_config.local.h`.

## 3. Gắn cảm biến và đo khoảng cách

- Dán nhãn vật lý P1/P2/P3/P4 và kênh 0/1/2/3 trước khi đeo.
- Giữ hướng trục của các module nhất quán; kiểm tra với đồ gá ở 0°, nghiêng trước và nghiêng sau. WHO_AM_I không cho biết module đang ở vị trí nào trên lưng.
- Đo `d12`, `d23`, `d34` **dọc theo đai** giữa các vị trí đo, ghi rõ mm hoặc cm; không mặc định ba khoảng cách bằng nhau.
- F02.1 dựng từ P4 lên P1, giữ góc nghiêng tuyệt đối P4; không tự zero cả bốn góc để làm đường trông thẳng.

- Đối chiếu revision hiệu chuẩn và hình học trước khi dùng lại mốc. Cấu hình khoảng cách của Demo chỉ áp dụng cho dữ liệu mô phỏng.

Xem [giải thích đo góc và dựng cung](../docs/geometry.md) để hiểu ý nghĩa Pitch, góc tương đối và cách xử lý dấu.

## 4. Nạp firmware và kiểm tra mạch

### 4.1. Cấu hình firmware

Firmware dùng GPIO21/22 cho I²C. Mặc định TCA9548A ở địa chỉ 0x70 và các MPU phía sau TCA dùng 0x68. Nếu TCA vắng mặt lúc boot, firmware thử một MPU nối thẳng cho phiên chẩn đoán. Xem các vị trí P1–P4 trong phần đấu mạch.

Sao chép firmware/include/device_config.example.h thành firmware/include/device_config.local.h và điền thông tin Wi-Fi, IPv4 LAN broker, ID và mật khẩu thiết bị. Git bỏ qua tệp local. Ghi ba khoảng cách đo thật theo d12/d23/d34 khi xác nhận cách lắp. [Chi tiết cấu hình và lệnh chạy LAN](../docs/setup.md).

### 4.2. Nạp và kiểm tra

Chọn cổng ESP32 bằng pio device list rồi chạy các lệnh dưới đây từ gốc repo. COM10 là ví dụ.

```powershell
pio run -d hardware/firmware -t upload --upload-port COM10
pio device monitor --port COM10 --baud 115200
```

Serial in loại bus, MPU 0 đến MPU 3 READY/FAILED và MQTT connected (v2). READY xác nhận đọc danh tính và cấu hình I²C. Firmware đọc cảm biến cả lúc IDLE. Phiên chẩn đoán yêu cầu ít nhất một vị trí có số đo hợp lệ, còn phiên cấu hình đã xác nhận lắp yêu cầu đủ bốn.

### 4.3. Kiểm tra qua MQTT

Khởi động một broker có auth cho ESP32 và backend trên cùng mạng LAN. Backend phát lệnh v2 và cấp session ID. Theo dõi state, ack và telemetry bằng Dashboard connected hoặc API để thấy từng MPU. [Hợp đồng MQTT v2](../docs/mqtt-contract.md).

### Motor rung 3 chân

Firmware mặc định dùng GPIO25, active HIGH: `SPT_VIBRATION_PIN` và `SPT_VIBRATION_ACTIVE_HIGH` có thể override trong `device_config.local.h`; đặt `SPT_VIBRATION_ENABLED=0` để công bố không hỗ trợ. Nối GND chung, chân IN vào GPIO25, và VCC theo thông số module 3–5.3 V. Xác nhận IN nhận mức logic 3.3 V của ESP32. Không cấp dòng motor từ GPIO; module phải có tầng driver phù hợp hoặc dùng driver/nguồn ngoài theo tài liệu phần cứng.

## 5. Tìm lỗi theo từng chặng

| Hiện tượng | Kiểm tra trước |
|---|---|
| Không có COM | Cáp dữ liệu, driver USB-UART, cổng USB, board được cấp nguồn |
| Serial ra ký tự lỗi | Baud 115200, đúng COM, reset lại board |
| Cả bốn MPU FAILED | GND/nguồn, GPIO21/22, SDA/SCL bị đảo, TCA 0x70, RESET bị LOW |
| Một MPU FAILED | Đúng cặp SDn/SCn, AD0/0x68, nguồn và mối nối của nhánh đó |
| Scanner không thấy bốn MPU trên bus chính | Phải chọn từng kênh TCA; cùng địa chỉ 0x68 không hiện thành bốn địa chỉ |
| Có READY nhưng không có /data | MQTT chưa kết nối, chưa START hoặc đang STOP; khi IDLE, kiểm tra `/live` và `/state` |
| MQTT failed | Wi-Fi 2.4 GHz, đúng IP, listener LAN/firewall; đối chiếu ID và mật khẩu MQTT với backend |
| Broker có JSON nhưng API không thấy telemetry | Kiểm tra version, boot ID, session ID và các revision trong log backend |
| API đã có telemetry mà dashboard vẫn mô phỏng | Chạy `npm run connected` trong `frontend/dashboard` rồi mở `/spt/dashboard` |
| Góc ngược/khác vị trí | Mapping 0..3, hướng trục, cách gắn và quy ước góc trên trừ góc dưới; cần kiểm chuẩn ngoài |

Chưa có I2C scanner utility riêng trong repo; không suy ra chỉ một địa chỉ 0x68 trên scanner nghĩa chỉ một module hoạt động. Firmware tự chọn lần lượt kênh để khởi tạo.

## 6. Checklist bàn giao mạch

- [ ] Ghi đúng model ESP32, model/schematic breakout, nguồn sử dụng và ảnh nhãn dây.
- [ ] Xác nhận logic 3.3 V, GND chung, RESET/pull-up đúng, không chập nguồn.
- [ ] Ghi rõ P1↔kênh0 ... P4↔kênh3; đủ bốn READY sau reset.
- [ ] Build/upload được đúng board/port; lưu commit và log thực tế.
- [ ] Kiểm tra góc 0°, nghiêng trước/sau bằng chuẩn ngoài; ghi orientation/calibration.
- [ ] Đo d12/d23/d34 dọc đai, ghi đơn vị; không mặc định 70 mm.
- [ ] Ghi broker LAN/port/device ID, cách quản lý credential, không ghi password vào README.
- [ ] Hoàn thiện và kiểm tra contract v2/heartbeat/START/STOP; không chỉ nhìn log MQTT connected.
- [ ] API xác nhận telemetry thật; frontend có adapter và nhãn nguồn dữ liệu đúng.

Những ô trên là việc cần xác nhận trên mạch thật, chưa được đánh PASS trong lần viết tài liệu này.
