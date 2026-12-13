# MQTT contract v2

Validator thực thi nằm ở `backend/integrations/mqtt/protocol.js`. Ví dụ có thể kiểm tra ở `backend/integrations/mqtt/examples/`. Firmware ESP32 phát MQTT v2 cho `measurement_only` và hỗ trợ chế độ `reference` khi cấu hình lắp bốn cảm biến đã được xác nhận. Các khả năng được công bố trong snapshot cấu hình.

## Topic và QoS

Gốc `posture/{device_id}/`; ID chỉ gồm chữ/số/`_`/`-`, dài 1–64, bắt đầu bằng chữ hoặc số. Payload UTF-8 JSON object, tối đa **16 KiB**; broker cho phép packet đến 32 KiB để có phần topic/header. Thiết bị vẫn phải đo buffer JSON và MQTT thực tế, không mặc định buffer 512 byte đủ.

| Topic | Bên phát → nhận | QoS | Retained |
|---|---|---|---|
| `live` | ESP32 → backend, xem trước tối đa 20 Hz | 0 | false |
| `data` | ESP32 → backend | 0 + receipt/retry ứng dụng | false |
| `state` | ESP32 → backend | 0, kể cả LWT | true |
| `ack` | ESP32 → backend | 0 | false |
| `summary` | ESP32 → backend | 0 + receipt/retry ứng dụng | false |
| `event` | ESP32 → backend | 0 + receipt/retry ứng dụng | false |
| `cmd` | backend → ESP32 | 1, ESP32 subscribe 1 | false |
| `receipt` | backend → ESP32 | 1, ESP32 subscribe 1 | false |

PubSubClient hiện tại chỉ publish QoS 0; không coi PUBACK là ACK thực thi. MQTT.js backend dùng TLS kiểm tra certificate khi URL là mqtts. Không retained lệnh, không phát lệnh cũ với deadline mới. Xóa retained cmd cũ nếu broker thử nghiệm trước đây từng lưu.

Riêng `live` giới hạn 2 KiB, không retry và không nhận receipt. Nếu mẫu quá cũ, giao diện ngừng dùng mẫu đó làm tư thế hiện tại. [Broker Aedes](../backend/scripts/dev-broker.js) giới hạn thiết bị ghi các topic của chính nó và đọc `cmd`, `receipt` cùng ID.

## Trường chung và thời gian

Message thiết bị có `schema_version:2`, `device_id`, `boot_id`, `t_mono_us` số nguyên an toàn không âm. Các ID không dùng từ dành riêng `constructor`, `prototype`, `__proto__`. `boot_id` mới mỗi lần boot; `t_mono_us` lấy từ clock đơn điệu 64 bit, không là Unix time. `ts_unix_ms` là UTC nếu đã đồng bộ, có thể null/vắng khi chưa có. Backend thêm `received_at_ms` riêng.

Message thuộc phiên có `session_id` do backend cấp trong START. ESP32 đánh dấu phiên lúc thu nhận, dùng mẫu tích lũy theo thời gian và bỏ qua mẫu còn trong hàng đợi từ phiên khác. Số thứ tự là integer an toàn không âm; các summary/event ID phải ổn định qua retry. Mọi giá trị số phải hữu hạn; không gửi NaN/Infinity. `__spt_type__` được dành riêng cho lớp lưu trữ, không dùng trong payload.

## State và cấu hình

State heartbeat mục tiêu mỗi giây, có `online:true`, `state_seq` tăng theo boot, `state` thuộc IDLE/PREFLIGHT/RUNNING/STOPPING. IDLE có `session_id:null`, trạng thái còn lại có ID phiên. Có `config` đầy đủ:

```json
{
  "config_rev": "cfg_1",
  "geometry_rev": "g_1",
  "calibration_rev": "c_1",
  "reference_rev": null,
  "algorithm_version": "arc2d_v1",
  "distances_mm": [70, 70, 70],
  "sensor_map": [0, 1, 2, 3],
  "mounting_confirmed": true,
  "reference": null
}
```

Khoảng cách >0, ≤1000 mm là giới hạn kiểm tra cấu hình bản đầu, không là ngưỡng giải phẫu. Bốn kênh sensor khác nhau trong 0–7. Mapping mặc định index 0–3=P1–P4, từ trên xuống; phải xác minh dây/gá thật. Khi có reference, `reference_rev` khác null và `reference` chứa cùng revision và `pitch_deg[4]`; bias/axis mapping là hiệu chuẩn thiết bị riêng.

Snapshot có thể khai báo `diagnostic_only:true` với `mounting_confirmed:false`, `distances_mm:null`, `reference_rev:null` và `reference:null`. Backend cho START `measurement_only` dạng này, còn firmware yêu cầu ít nhất một kênh có mẫu mới hợp lệ qua preflight. `pitch_deg` và `sensor_quality` vẫn có bốn phần tử theo vị trí P1→P4. Các kênh thiếu ghi `null` và `MISSING`. Cấu hình có thể đặt `reference_supported:false` hoặc `vibration_supported:false` để công bố tính năng chưa hỗ trợ. Firmware ESP32 này quảng bá rung được hỗ trợ khi `SPT_VIBRATION_ENABLED=1`; cấu hình reminder hiện hành nằm ở `reminder_config` cấp state, tách khỏi snapshot hình học/reference.

`reminder_config` gồm `enabled`, `trigger_deg`, `release_deg`, `hold_ms`, `cooldown_ms`, `pulse_ms`. Giá trị mặc định firmware/backend: bật, 5°, 4°, 0 ms, 0 ms và 200 ms; cấu hình được lưu trong NVS. Khi `reminder_enabled` cùng tồn tại, giá trị phải khớp `reminder_config.enabled`. `hold_ms:0` kích hoạt ngay ở mẫu hợp lệ đầu tiên đạt ngưỡng; `cooldown_ms:0` bắt đầu cụm nhắc tiếp theo ngay sau cụm hiện tại. Mỗi cụm vẫn gồm năm nhịp, nghỉ 120 ms giữa các nhịp. `TEST_VIBRATION` hoạt động khi nhắc tự động đã tắt.

Thiết bị đeo dùng tỷ lệ `1:1:1` gửi `mounting_confirmed:true`, `diagnostic_only:false` và `distances_mm:null`. Phiên có mốc gửi `metric_valid` và `deviation` khi đủ bốn cảm biến hợp lệ; metric là `rms_reference_deviation` phiên bản 1, tính RMS của bốn góc pitch so với mốc. Các khung gửi `curve_valid:false` và `curve:null` vì tọa độ MQTT dùng đơn vị mm. Dashboard dựng đường lưng chuẩn hóa từ bốn góc. Bản tổng hợp chốt ngưỡng thống kê theo `reminder_config.trigger_deg` lúc bắt đầu phiên. Thời gian và số đợt vượt ngưỡng tính trên các khoảng đo liên tục hợp lệ. Cảnh báo email dùng ngưỡng và thời gian giữ riêng trong lệnh `START`.

Firmware ESP32 lưu reference hiện hành trong Preferences/NVS. Chỉ nạp lại reference khi revision hiệu chuẩn và hình học vẫn khớp cấu hình đang chạy. Trong lúc chụp, state IDLE có thể kèm `reference_capture:{command_id,status,stable_ms,required_ms}`; trạng thái phản ánh cửa sổ liên tục 5 giây, đủ bốn MPU, không gap và spread từng góc không quá 2°. `SET_REFERENCE` chỉ ACK applied sau khi blob reference mới được ghi và đọc xác nhận từ NVS; ACK applied và state kế tiếp cùng chứa config/reference mới.

State RUNNING nên kèm `started_at_mono_us`, `started_at_unix_ms` nếu biết; kèm `last_command_id`, `last_closed_session_id` để phục hồi mất ACK. LWT tối thiểu `schema_version/device_id/boot_id/online:false`. LWT sai boot bị bỏ qua. Retained state không chứng minh online; state trùng/lùi sequence không làm mới heartbeat. Mặc định 6 giây stale, 15 giây offline, cấu hình được.

## Commands

Mọi lệnh có `schema_version`, `device_id`, `command_id`, `command`, `target_boot_id`, `expected_config_rev`, `not_after_mono_us` theo boot đích. Thiết bị kiểm tra boot, idempotency cache rồi deadline/config trước thực thi mới. Lệnh đã thực thi trả lại kết quả cũ ngay cả khi deadline cũ đã qua; cùng ID khác nội dung bị từ chối.

| Command | Trường bổ sung | Điều kiện |
|---|---|---|
| START | `session_id`, `mode:measurement_only/reference`, `preflight_timeout_ms:5000` | IDLE, đủ sensor/cấu hình/hướng lắp/tín hiệu; chế độ chẩn đoán cho phép một MPU; reference mode cần mốc |
| STOP | `session_id` | Chỉ dừng đúng phiên RUNNING |
| SET_REFERENCE | `reference_rev`, `capture:current_stable`, `posture:seated/standing` | IDLE; lấy mốc theo hướng dẫn, mặc định tư thế ngồi nếu request cũ bỏ qua |
| SET_REMINDER | `enabled:boolean`; tùy chọn `trigger_deg`, `release_deg`, `hold_ms`, `cooldown_ms`, `pulse_ms` | Bật cần có reference; ngưỡng kích hoạt > ngưỡng nhả ≥0; `pulse_ms` 20–2000; `hold_ms` và `cooldown_ms` có thể bằng 0, tối đa 3600000 ms |
| TEST_VIBRATION | `duration_ms`, 20–2000 | Xung hữu hạn; retry cùng command ID/nội dung không rung lặp |
| CONFIG | `publish_interval_ms`, 50–5000 | Chỉ đổi nhịp truyền, không đổi thời gian tích lũy |

Node-RED chỉ cho một command pending/device. Đổi geometry/calibration/reference/algorithm khi RUNNING bị từ chối; snapshot phiên bất biến. Chưa có API chỉnh geometry/calibration từ backend: firmware phải cung cấp config đã xác nhận qua state trước khi START.

Firmware nhận mốc cá nhân công bố `config.personal_reference_supported:true`. Backend lấy mốc của chủ tài khoản từ Firebase, gắn `START.personal_reference` gồm `reference_rev`, `calibration_rev`, `geometry_rev`, `posture:"seated"`, `pitch_deg` (bốn góc), `relative_deg` và `source:"personal_calibration"`, với `mode:"reference"`. Firmware kiểm tra revision và các góc, yêu cầu đủ bốn MPU trong preflight, rồi dùng mốc đó cho RMS và nhắc rung trong đúng phiên. Mốc không ghi vào NVS. State/data của phiên công bố cùng `reference_rev`; state IDLE sau phiên trở lại cấu hình thiết bị. Khi `diagnostic_only:true`, vẫn giữ `mounting_confirmed:false` và `distances_mm:null`; chỉ cho reference góc nếu capability trên và `reference.source` đúng. Firmware cũ không có capability tiếp tục nhận phiên cá nhân ở chế độ `measurement_only`.

## ACK

Có envelope thiết bị, `command_id`, `session_id` của START/STOP, `status:accepted/applied/rejected`, `state`.

- accepted/PREFLIGHT: đã nhận, chưa xác nhận phiên chạy.
- applied/RUNNING cho START: đã bắt đầu thật; cung cấp thời điểm bắt đầu thực tế.
- accepted/STOPPING cho STOP: ngừng nhận mẫu mới và đang chờ cluster cache được receipt; applied/IDLE chỉ phát sau khi hàng đợi xử lý hoàn tất.
- applied/IDLE cho STOP: đã dừng cục bộ, chưa đồng nghĩa final đã lưu.
- SET_REFERENCE applied **phải** kèm config đầy đủ và reference revision backend yêu cầu; chỉ lúc này backend lưu mốc đã xác nhận.
- SET_REMINDER applied kèm `reminder_config` đúng với request; firmware chỉ ACK applied sau khi cấu hình được ghi và đọc xác nhận từ NVS.
- rejected có `reason` dạng ID như `SENSOR_MISSING`, `REFERENCE_REQUIRED`, `COMMAND_EXPIRED`; có thể thêm `failed_checks`.

Reminder dùng `metric_valid` và độ lệch so với mốc. Độ lệch từ `trigger_deg` bắt đầu đếm `hold_ms`. Bộ đếm tiếp tục trong vùng giữa hai ngưỡng và đặt lại khi độ lệch ≤ `release_deg`. Mỗi lần nhắc tự động gồm năm nhịp `pulse_ms`, nghỉ 120 ms giữa hai nhịp. Khi motor dừng, ESP32 đợi ít nhất `cooldown_ms` và tối thiểu 120 ms trước lần nhắc kế tiếp. Một lần nhắc được lưu thành một sự kiện, với thời gian từ nhịp đầu đến lúc motor dừng, bao gồm các khoảng nghỉ. Mẫu không hợp lệ, khoảng mất mẫu hoặc STOP đặt lại bộ đếm và dừng motor.

Timeout backend là `unknown`, không tự mở phiên khác. Retry nguyên envelope để lấy cache/rejected; state mới đúng boot/session có thể khôi phục START, STOP hoặc SET_REFERENCE. Sau reboot, pending cũ bị cancelled và phiên bị interrupted.

## Telemetry data

Ngoài envelope/phiên: `sample_seq`, `telemetry_seq`, năm trường revision/version khớp snapshot; `pitch_deg[4]`, `relative_deg[3]`, `sensor_quality[4]`, `curve_valid`, `metric_valid`, `deviation:{metric,metric_version,value_deg}`, `curve`. Metric mới dùng `rms_reference_deviation`, `metric_version:1`.

Firmware ESP32 gửi một cluster cố định 5 mẫu (xấp xỉ 10 cluster/giây ở nhịp SensorTask 20 ms). `pitch_deg` là circular mean trong cluster; góc được chuẩn hóa [-180,180). Relative là `[wrap(θ1−θ2),wrap(θ2−θ3),wrap(θ3−θ4)]`; validator cho dung sai số học 0,05°. Đây là dung sai kiểm tra payload, không là sai số phần cứng đã chứng minh. Quality thuộc OK/MISSING/READ_ERROR/MOTION/STALE/WARMING_UP. Pitch null khi không đủ 5/5 mẫu tốt cho sensor đó; relative null khi một đầu không hợp lệ.

Telemetry cluster có `message_id` bất biến, `sample_seq_first`, `sample_seq` (mẫu cuối), `telemetry_seq`, `cluster_start_mono_us`, `cluster_end_mono_us`, `sample_count:5`, `sensor_valid_count[4]` và `sample_gap_before`. Khoảng sequence phải đúng 5 mẫu liên tiếp. Gap hoặc thiếu mẫu không được trộn qua ranh giới cluster; cluster dở dang bị bỏ, cluster kế tiếp đánh dấu gap. Backend lưu từng cluster bền vững theo khóa xác định trước khi gửi receipt. Cùng message ID/nội dung được receipt lại; cùng ID khác nội dung bị từ chối.

ESP32 có thể gửi tối đa 10 cluster cùng phiên và cùng boot trong một bản tin `data`. Bản tin có `schema_version`, `device_id`, `boot_id`, `session_id`, `t_mono_us`, `message_id` của lô và mảng `frames` chứa các cluster theo thứ tự đo. Backend lưu cả lô trong một lần ghi rồi gửi một receipt với ID của lô. ESP32 giữ nguyên các cluster trong bộ đệm tới khi nhận xác nhận. Triển khai backend hỗ trợ lô trước khi nạp firmware này. Firmware gửi từng cluster vẫn được hỗ trợ.

Curve hợp lệ khi đủ bốn sensor: `order:[P4,P3,P2,P1]`, `nodes_mm` là bốn cặp số, `kappa_per_mm` ba số có dấu. Curve không hợp lệ phải null. P4=(0,0), x trước/y trên, giữ θ4 thật. Metric hợp lệ cần đủ bốn sensor, mode reference và reference/calibration/geometry khớp snapshot phiên. Firmware tính từng `e_i = wrap(P_i - R_i)` rồi `D_RMS = sqrt((e_1² + e_2² + e_3² + e_4²) / 4)` độ; `wrap()` chuẩn hóa về `[-180°,180°)`. Cả bốn góc hiện tại và reference phải hữu hạn; thiếu bất kỳ sensor/reference nào thì `metric_valid:false`, `deviation:null`, không tính RMS từng phần. `measurement_only` luôn có `metric_valid:false`. Summary tính thời lượng/histogram metric từ các khoảng giữa cluster liên tiếp còn hợp lệ. Backend không tự dựng curve thay dữ liệu lỗi.

## Summary/final

Summary mới gắn `metric:"rms_reference_deviation"`, `metric_version:1` để định danh histogram. Bản cũ `upper_reference_deviation` không version là P1-only legacy; không đổi nhãn hay migration phá huỷ. Trường bắt buộc: `message_id`, `summary_seq`, `last_sample_seq`, `coverage_start_mono_us`, `coverage_end_mono_us`, `elapsed_ms`, `valid_measurement_ms`, `valid_metric_ms`, `invalid_ms`, `histogram_ms[6]`, `is_final`.

`valid_measurement_ms + invalid_ms = elapsed_ms`; `valid_metric_ms ≤ valid_measurement_ms`; tổng histogram bằng valid metric time. Các bin là [0,5), [5,10), [10,15), [15,20), [20,25), [25,+∞). Thời lượng do ESP32 tính từ dt mẫu hợp lệ, không lấy số gói MQTT nhân publish interval.

Summary khoảng 5 giây là **cộng dồn từ đầu phiên**. Sequence mới không được giảm counter/bin. `is_final:true` phải là snapshot mới nhất; sau final không nhận summary vượt cutoff. Retry cùng ID/sequence giữ nguyên nội dung. Backend không cộng các snapshot trong cùng phiên. Có thể bổ sung thống kê góc/event/rung theo schema mở rộng nhưng phải giữ quy ước và đơn vị.

## Event và receipt

Event có `message_id`, `event_id`, `event_seq`, `type:posture/reminder/prolonged/data_gap`, `metric`, `started_at_mono_us`, `ended_at_mono_us:null/integer`, `duration_ms`, `peak_deg` (0–180), `vibrated`, `notification_requested`. Mỗi revision mới có message ID mới; retry revision giữ ID/nội dung. Revision cũ được receipt sau lưu dấu vết nhưng không thay bản mới. Event đã đóng không được mở lại; onset bất biến, duration/peak không giảm. Gap đóng event; khi hồi phục tạo event mới.

Thiết bị hỗ trợ F07 báo `config.email_events_supported: true`. Lệnh `START` phiên có mốc có thể kèm `email_alert: {threshold_deg, hold_seconds}`. ESP32 phát `prolonged` với `notification_requested: true`, `reference_rev`, `threshold_deg` và khoảng đo từ lúc vượt ngưỡng đến mẫu đạt thời gian yêu cầu. Sự kiện giữ nguyên ID và nội dung khi gửi lại từ outbox RAM. Backend kiểm tra cấu hình phiên và lưu sự kiện cùng mục chờ gửi trước receipt.

Receipt gồm `schema_version/device_id/boot_id/session_id/message_id`, `status:stored`, `stored_at_ms`. Backend gửi sau ghi bền thành công bằng khóa xác định; lỗi storage/backpressure không receipt. Mất receipt thì firmware retry cùng cluster bất biến sau 2 giây; deadline retry không bị `publish_interval_ms` làm trễ. Backend dedupe theo message ID + hash nội dung và receipt lại bản đã lưu. Firmware chỉ tiến head của ring sau receipt khớp; giữ tối đa 256 cluster RAM, không ghi đè mục chưa receipt. Tràn cache/drop mẫu được đếm và đánh dấu gap. Cache RAM không sống qua reboot. Contract hiện không dùng NACK: không receipt nghĩa là giữ nguyên cluster và retry.

Đối chiếu [MQTT.js](https://github.com/mqttjs/MQTT.js). ID, phiên, ACK và receipt do giao thức ứng dụng của dự án quy định.
