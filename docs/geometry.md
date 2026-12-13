# Từ góc MPU6050 đến đường cong 2D

Đầu vào gồm bốn góc Pitch theo thứ tự P1–P4 và ba khoảng cách dọc theo đai. Đường cong đi từ P4 lên P1. Dashboard và simulator dùng chung [spine2d.js](../shared/geometry/spine2d.js). Firmware xử lý phép đo tại thiết bị. Xem [định dạng MQTT](mqtt-contract.md) để đối chiếu dữ liệu truyền đi.

## 1. Ba công việc khác nhau

```text
MPU6050: gia tốc + vận tốc góc
          ↓ F01 / angle_calculator.cpp
Bốn góc Pitch của P1, P2, P3, P4
          ↓ F02.1 / spine2d.js
Ba đoạn cong và các tọa độ trên đường lưng
          ↓ widget.vue / geometry()
Hình vẽ trên dashboard
```

**Đo góc** là tính hướng nghiêng của từng cảm biến. **Tính góc tương đối** là lấy hiệu hai góc. **Dựng cung** là dùng hai góc và chiều dài dọc đai để tìm tọa độ. Ba bước này không phải cùng một phép tính.

## 2. Cảm biến nào nằm ở đâu?

| Tên | Vị trí | Vị trí trong mảng |
|---|---|---|
| P1 | Lưng trên cùng | 0 |
| P2 | Giữa trên | 1 |
| P3 | Giữa dưới | 2 |
| P4 | Lưng dưới cùng | 3 |

Tọa độ bắt đầu tại P4=(0,0), dựng **từ dưới lên**: P4→P3→P2→P1. X dương hướng về trước cơ thể, Y dương hướng lên trên.

`d12`, `d23`, `d34` là tên theo cặp cảm biến, không phải biến viết tắt tùy ý: ví dụ `d34` là chiều dài đai từ P3 đến P4. Đây là chiều dài **dọc theo cung**, không phải đoạn thẳng nối hai cảm biến.

## 3. F01 tính Pitch từ MPU6050 như thế nào?

Mở [angle_calculator.cpp](../hardware/firmware/src/angle_calculator.cpp).

### 3.1. Góc từ gia tốc kế

Khi tương đối đứng yên, gia tốc kế chủ yếu đo hướng trọng lực. Code hiện tại tính:

```text
giaTocTrenMatPhangYZ = sqrt(accelY² + accelZ²)
gocRadian = atan2(-accelX, giaTocTrenMatPhangYZ)
gocDo = gocRadian × 180 / pi
```

Hàm `calculatePitchFromAccelerometer` làm đúng ba dòng ý nghĩa trên. Dấu âm ở accelX thuộc quy ước trục hiện có của F01; phải kiểm tra hướng lắp thực tế, không suy ra chỉ từ tên chân/module.

### 3.2. Góc dự đoán từ con quay hồi chuyển

Con quay trả **vận tốc góc**, đơn vị độ/giây. Vì vậy:

```text
gocDuDoan = gocLanTruoc + vanTocGoc × thoiGianDaTroiQua
```

Ví dụ góc cũ 10°, vận tốc 20°/giây, khoảng cách hai mẫu 0.02 giây: dự đoán mới = 10 + 20×0.02 = 10.4°.

Trong code: `predictedPitchDegrees`, `reading.gyroY`, `elapsedSeconds` là các tên tương ứng. Timestamp đầu vào là microsecond nên nhân 0.000001 để đổi sang second. Phép trừ unsigned xử lý một lần quay vòng của micros() trong khoảng đo ngắn.

### 3.3. Ghép hai nguồn bằng bộ lọc bổ sung

Gia tốc kế giúp giữ hướng theo trọng lực nhưng có thể bị chuyển động làm nhiễu. Gyro cho thay đổi góc mượt nhưng tích phân lâu có thể trôi. Code chỉnh một phần góc dự đoán về góc gia tốc kế:

```text
trongSoGyro = 0.5 / (0.5 + thoiGianDaTroiQua)
gocCanChinh = chuanHoa(gocGiaTocKe - gocDuDoan)
gocMoi = chuanHoa(gocDuDoan + (1 - trongSoGyro) × gocCanChinh)
```

Hàm `calculatePitchWithComplementaryFilter` có comment Bước 1–5. Lần đầu, sau mẫu lỗi hoặc sau khoảng đo quá dài, nó khởi tạo lại bằng góc gia tốc kế. Không dùng 0° để thay mẫu cảm biến lỗi.

Các hằng số lọc hiện có được giữ nguyên. Đây chưa phải bằng chứng độ chính xác của cảm biến hoặc chất lượng calibration.

## 4. Góc Pitch khác góc tương đối ở đâu?

Pitch là góc nghiêng **của một cảm biến** so với hướng chuẩn. Góc tương đối là **độ thay đổi hướng giữa hai cảm biến liền nhau**.

Ví dụ bốn Pitch từ trên xuống là `[30,20,10,0]` độ:

```text
q12 = Pitch P1 - Pitch P2 = 30 - 20 = 10 độ
q23 = Pitch P2 - Pitch P3 = 20 - 10 = 10 độ
q34 = Pitch P3 - Pitch P4 = 10 -  0 = 10 độ
```

Nếu cả bốn Pitch cùng 30°, ba góc tương đối bằng 0. Đường lưng sẽ **thẳng nhưng nghiêng 30°**, không phải thẳng đứng. Đây là lý do không trừ đồng loạt Pitch P4 để đưa nó về 0°.

Mảng `relative[]` cũ trong `angle_calculator.cpp` dùng dấu ngược. [Adapter F01](../shared/geometry/f01-adapter.js) tính lại góc tương đối từ bốn Pitch để khớp quy ước MQTT v2.

## 5. Tại sao phải chuẩn hóa chênh góc?

Một góc được biểu diễn trong [-180°,180°). Gần biên, 179° và -179° chỉ cách nhau 2° theo hướng quay ngắn nhất:

```text
hiệu trực tiếp = -179 - 179 = -358 độ
hiệu chuẩn hóa = -358 + 360 = 2 độ
```

Hàm `wrapDegrees` thực hiện việc này. Nó không xóa góc nghiêng toàn thân. Nó chỉ tránh hiểu sai biên biểu diễn thành một vòng quay rất lớn.

## 6. Dựng một cung từ hai góc và chiều dài

Đọc hàm `buildSegment` trong [spine2d.js](../shared/geometry/spine2d.js).

Ta biết điểm đầu, góc tiếp tuyến đầu, góc tiếp tuyến cuối và chiều dài L. Giả sử độ cong không đổi trong đoạn này:

```text
chenhGocDo = chuanHoa(gocCuoiDo - gocDauDo)
chenhGocRadian = chenhGocDo × pi / 180
doCong = chenhGocRadian / chieuDaiCung
banKinh = chieuDaiCung / abs(chenhGocRadian)
```

Ví dụ P4=0°, P3=10°, d34=7 cm:

```text
chênh góc = 10 độ = 0.174532925... radian
độ cong = 0.174532925... / 7 = 0.024933275... /cm
bán kính = 7 / 0.174532925... = 40.107045659... cm
```

Bán kính luôn dương. Dấu của độ cong cho biết hướng uốn. Hai cung ngược chiều có thể cùng bán kính nhưng độ cong khác dấu.

Tọa độ cuối cung:

```text
xCuoi = xDau + L × (cos(gocDau) - cos(gocCuoi)) / chenhGoc
yCuoi = yDau + L × (sin(gocCuoi) - sin(gocDau)) / chenhGoc
```

Tất cả góc trong sin/cos và mẫu số trên là **radian**. Với ví dụ này, P3≈(0.609316,6.964515) cm. Code chỉ làm tròn khi hiển thị, không làm tròn tọa độ dùng cho đoạn kế tiếp.

### Trường hợp hai góc gần bằng nhau

Không chia cho chênh góc bằng 0. Khi chênh góc nhỏ hơn epsilon, dùng đoạn thẳng:

```text
xCuoi = xDau + L × sin(gocDau)
yCuoi = yDau + L × cos(gocDau)
độ cong = 0; bán kính = null; tâm = null
```

Mặc định epsilon=0.3° là tham số thử nghiệm. Nhánh này xấp xỉ thẳng, nên sai lệch tiếp tuyến tại chỗ nối có thể nhỏ hơn epsilon. Đặt epsilon=0 để giữ mọi cung có chênh góc khác 0.

### Vì sao code có công thức nửa góc?

Khi hai góc rất gần nhau, `cos(góc đầu) - cos(góc cuối)` là phép trừ hai số gần bằng nhau, có thể mất độ chính xác. Code dùng công thức tương đương:

```text
nuaChenhGoc = chenhGocRadian / 2
gocGiua = gocDauRadian + nuaChenhGoc
chieuDaiDayCung = L × sin(nuaChenhGoc) / nuaChenhGoc
xCuoi = xDau + chieuDaiDayCung × sin(gocGiua)
yCuoi = yDau + chieuDaiDayCung × cos(gocGiua)
```

`calculateSineOverAngle` chỉ tính phần sin(góc)/góc và xử lý gần 0. Phần này được giữ vì có test góc rất nhỏ; không phải một thuật toán dựng lưng khác. Bạn có thể đọc hàm chính trước, rồi quay lại chi tiết này.

## 7. Nối ba đoạn và tạo hình mượt

Hàm `reconstructSpine2D` khai báo rõ:

1. P4→P3 dùng Pitch P4, q34, d34.
2. P3→P2 dùng Pitch P3, q23, d23.
3. P2→P1 dùng Pitch P2, q12, d12.

Điểm cuối đoạn vừa dựng được gán làm điểm đầu đoạn tiếp theo. Khi lấy mẫu, chia mỗi đoạn thành nhiều vị trí và áp dụng cùng công thức tại từng vị trí. Điểm nối chỉ thêm một lần vào `curvePoints`.

Ví dụ `[30,20,10,0]`, mỗi đoạn 7 cm:

| Điểm | X (cm) | Y (cm) |
|---|---:|---:|
| P4 | 0 | 0 |
| P3 | 0.609316 | 6.964515 |
| P2 | 2.418751 | 13.717418 |
| P1 | 5.373325 | 20.053523 |

Tổng chiều dài cung vẫn là 21 cm, dù khoảng cách thẳng từ P4 đến P1 nhỏ hơn 21 cm.

## 8. Hiển thị

[view-math.js](../frontend/dashboard/view-math.js) chuyển kết quả hình học sang hệ tọa độ SVG, đảo chiều trục Y và giữ cùng tỷ lệ hai trục. Nếu thiếu khoảng cách lắp, dashboard có thể vẽ theo tỷ lệ tương đối. Chỉ dùng đơn vị vật lý khi có ba khoảng cách hợp lệ. Khi mất dữ liệu cảm biến, giao diện xóa đường hiện tại.

## Giao diện lập trình

Ví dụ dưới đây dùng Node.js từ thư mục gốc.

### Dữ liệu đầu vào

```js
const { reconstructSpine2D } = require('./shared/geometry/spine2d');
const result = reconstructSpine2D({
  pitchDeg: { P1: 32, P2: 22, P3: 12, P4: 5 },
  distances: { d12: 7, d23: 7, d34: 7 },
  unit: 'cm',
  frameValid: true,
  synchronized: true,
  sensorStatus: { P1: 'OK', P2: 'OK', P3: 'OK', P4: 'OK' }
}, { epsilonDeg: 0.3, samplesPerSegment: 25, maxAngleChangeDeg: 90 });
```

Tất cả trường input trong ví dụ là bắt buộc. Không suy ra trạng thái cảm biến hay đồng bộ chỉ từ đủ bốn góc. Pitch hữu hạn trong [-180,180] độ; +180 được chấp nhận ở core, v2 dùng [-180,180). Distances là số hữu hạn >0, không phải dây cung Euclid. `unit` chỉ nhận `cm` hoặc `mm`, toàn bộ tọa độ/chiều dài/bán kính dùng cùng đơn vị; curvature có đơn vị nghịch đảo. Không ép string/null về số.

Options mặc định như ví dụ, cho phép bỏ cả options. `epsilonDeg` hữu hạn, 0 ≤ epsilon ≤ maxAngleChangeDeg; `maxAngleChangeDeg` >0 và <180; `samplesPerSegment` nguyên từ 2 đến 10000, **bao gồm hai đầu** mỗi đoạn. Ngưỡng góc 90° là giới hạn kỹ thuật cấu hình được của demo, không phải giới hạn y khoa hay kiểm tra tốc độ quay theo thời gian. Đúng 180° không xác định được chiều ngắn nhất nên luôn bị từ chối. Core không giữ frame trước để phân tích chuyển động.

`sensorTimestampsUs: {P1,P2,P3,P4}` và `maxSkewUs` là cặp tùy chọn: nếu cung cấp một trường phải có cả hai. Timestamp là integer an toàn không âm, cùng clock đơn điệu đã unwrap. Core kiểm tra max−min ≤ maxSkewUs kể cả khi `synchronized:true`. Không so clock microseconds thiết bị với thời gian Unix. F01 chưa chốt ngưỡng skew; không tự đặt ngưỡng thực nghiệm thành yêu cầu phần cứng.

## Output và lỗi

Khi thành công: `valid:true`, `unit`, `points:{P4,P3,P2,P1}`, `relativeAnglesDeg:{q12,q23,q34}`, `segments[3]`, `curvePoints`, `totalLength`, `error:null`.

Mỗi segment có `from`, `to`, `type`, `length`, `deltaDeg`, `curvature`, `radius`, `center`, `start`, `end`, `thetaStartRad`, `thetaEndRad`, `polyline`. Hai góc radian mô tả tiếp tuyến **thực tế của hình dựng**; ở line thetaEndRad=thetaStartRad. `start`/`end`/points và các điểm nối dùng chung giá trị chính xác. Góc cuối arc có thể ra ngoài [-pi,pi) sau unwrap; lượng giác vẫn nhất quán.

`curvePoints` có `3 × (samplesPerSegment − 1) + 1` điểm từ P4 đến P1 sau khi bỏ điểm trùng ở chỗ nối. Tổng chiều dài được tính bằng tổng chiều dài ba cung. Chỉ làm tròn khi hiển thị. Chạy [script tạo JSON mẫu](../tests/geometry/write-example.js) bằng `node tests/geometry/write-example.js` từ gốc để xem kết quả với góc `[32,22,12,5]`, đơn vị cm và 5 điểm mỗi đoạn.

Khi lỗi: `valid:false`, `unit:null`, `points:null`, `relativeAnglesDeg:null`, `segments:[]`, `curvePoints:[]`, `totalLength:null`, `error:{code,message}`. Không có geometry từng phần hoặc cached curve. Mọi output hữu hạn hoặc null, không NaN/Infinity. Thứ tự validation ưu tiên options/unit/frame/sync trước pitch/distances/domain.

| Code | Ý nghĩa |
|---|---|
| INVALID_SENSOR_FRAME | Thiếu frameValid/status, sensor lỗi, thiếu bằng chứng convention ở adapter |
| UNSYNCHRONIZED_FRAME | Thiếu synchronized:true, timestamp/skew không hợp lệ |
| INVALID_PITCH | Thiếu góc, không phải số hữu hạn, ngoài miền biểu diễn |
| INVALID_DISTANCE | Thiếu chiều dài, không hữu hạn, không dương |
| INVALID_UNIT / INVALID_OPTIONS | Đơn vị/cấu hình thuật toán không hợp lệ |
| UNSUPPORTED_ANGLE_CHANGE | Chênh góc liền kề vượt miền cấu hình |
| INVALID_CONFIG | Revision geometry không khớp telemetry/snapshot |
| NUMERICAL_OVERFLOW | Số hữu hạn đầu vào nhưng kết quả vượt miền số hữu hạn |

## Adapter F01 và MQTT v2

`reconstructF01Frame(frame, config, context, options)` trả cùng kiểu kết quả như core.

- Snapshot F01 hiện tại: `{pitch:[P1..P4],status:[1,1,1,1],timestamp:...}`; config `{distances:{d12,d23,d34},unit}`. Đây là biểu diễn JS của struct F01, **không phải tuyên bố firmware đã phát payload này**.
- Telemetry đã qua validator v2: `schema_version:2`, `pitch_deg`, `sensor_quality`, `t_mono_us`, `curve_valid:true`, `geometry_rev`; config snapshot `{geometry_rev,distances_mm:[d12,d23,d34]}`. Revision phải khớp; luôn dựng lại từ pitch, không tin curve nhận vào thay cho kiểm tra.

- Context bắt buộc gồm `frameValid:true`, `synchronized:true` và `pitchConvention:'SPT'` do nguồn thu xác nhận cho đúng khung. Khi có thời gian riêng của bốn MPU, truyền `sensorTimestampsUs` và `maxSkewUs`. Một timestamp chung cho cả cụm chưa đủ để suy ra độ lệch thời gian giữa từng MPU.

`toTelemetryCurve(result)` xuất contract gọn `{order:['P4','P3','P2','P1'],nodes_mm:[[x,y],...],kappa_per_mm:[...]}`; cm chuyển x10 và curvature/10. Trả null khi result invalid hoặc chuyển đơn vị gây overflow. Chủ sở hữu telemetry phải đặt `curve_valid` theo curve!==null. Không tự cập nhật thuật toán/geometry revision của thiết bị.

## Kiểm chứng

Chạy `node --test tests/geometry/*.test.js` từ gốc. Các ca A–K kiểm tra đường thẳng, dạng C/S, độ nghiêng tuyệt đối, trường hợp gần 0°, dấu độ cong, khoảng cách khác nhau, mất dữ liệu và tính liên tục. [Fixture](../tests/geometry/fixtures.json) dùng dữ liệu mô phỏng. Để thử bằng giao diện, xem [Demo hình học](../frontend/README.md).

## Giới hạn mô hình và nguồn

Mỗi cặp sensor được xấp xỉ độ cong không đổi; không liên tục độ cong tại chỗ nối, không đo biến dạng giữa cảm biến, torsion/roll/3D, trượt đai hoặc mô mềm. Không biến chiều dài dọc đai thành khoảng cách Euclid. Không lấy kết quả trên đồ gá hoặc paper khác làm độ chính xác phần cứng SPT. Kiểm tra hình học bằng simulation không xác nhận độ đúng mapping/calibration hay thời gian acquisition.

**Đường cong là ước lượng hình học của bề mặt lưng, không phải mô hình giải phẫu chính xác của cột sống và không dùng để chẩn đoán y khoa.**

- [Stollenwerk et al. (2018), section 4.2](https://digital-health-bonn.de/wp-content/uploads/2024/03/2018_ICCSA_PostureSensei_Preprint.pdf): chuỗi cung xác định bởi góc tiếp tuyến và khoảng cách, cấu hình năm sensor/bốn cung. Task này điều chỉnh thành bốn sensor/ba cung, giữ trục/dấu SPT và cho phép L không bằng nhau.
- [Voinea et al., Sensors 17(1), 3](https://pmc.ncbi.nlm.nih.gov/articles/PMC5298576/): mô hình hình học dùng orientation và circle arcs. Bài thuộc số năm 2017, xuất bản online 22/12/2016. Không sao chép hệ trục hoặc tuyên bố đánh giá lâm sàng sang SPT.
