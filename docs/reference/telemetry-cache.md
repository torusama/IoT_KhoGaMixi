# Cấu hình rung và cache dữ liệu

### Cache dữ liệu khi ESP32 mất Wi‑Fi

#### Hiện trạng

Firmware đọc cảm biến mỗi 20 ms và gom 5 mẫu thành một cluster. Trong phiên, cluster được giữ trong ring buffer RAM đến khi backend trả receipt `stored`. Firmware gửi theo batch tối đa 10 cluster và retry nếu chưa nhận receipt. Cách này chịu được gián đoạn ngắn, nhưng **không phải cache offline dài hạn**:

- Ring hiện chứa tối đa 256 cluster, xấp xỉ 25,6 giây ở tốc độ hiện tại.
- Khi ring đầy, cluster mới có thể bị drop; state có bộ đếm `cluster_overflows`, `cluster_gaps`, `partial_cluster_drops`.
- Ring, batch đang gửi và outbox đều ở RAM; reboot làm mất dữ liệu chưa được xác nhận.
- Firmware dùng `boot_id` mới sau mỗi lần khởi động. Backend hiện kiểm tra boot/session khi nhận telemetry; muốn đọc lại dữ liệu tồn tại qua reboot, backend cần có quy tắc nhận replay từ boot cũ mà không biến dữ liệu cũ thành live telemetry.
- Firmware ghi `delivery_mode` cho từng cluster khi Wi-Fi/MQTT mất kết nối hoặc batch chờ receipt từ 2 giây trở lên lúc thu thập; backend lưu và dashboard hiển thị trong chi tiết phiên. `received_at_ms` vẫn là lúc backend nhận; dữ liệu cũ không có metadata được hiển thị là chưa rõ. `live` chỉ cho biết firmware chưa nhận biết mất kết nối hay batch chờ receipt từ 2 giây lúc đo, không bảo đảm backend đã lưu ngay.

#### Thiết kế đề nghị

1. **Giữ ring RAM làm lớp đệm nhanh**, nhưng bổ sung hàng đợi bền vững trong LittleFS. Không nên ghi mỗi mẫu xuống NVS: NVS phù hợp cấu hình ít thay đổi, không phù hợp ghi dữ liệu cảm biến liên tục. Chỉ xóa record khỏi hàng đợi sau receipt `stored`.
2. **Lưu từng cluster hoặc record theo batch có thể kiểm tra tính toàn vẹn**, gồm phiên bản format, `boot_id`, `session_id`, sequence mẫu, thời điểm đo, payload và checksum. Dùng khóa ổn định để retry không tạo bản ghi trùng.
3. **Định cỡ flash theo thời lượng mất mạng cần hỗ trợ**, không đoán theo dung lượng JSON:
   `số cluster cần giữ = số giây offline × số cluster/giây`;
   sau đó đo kích thước serialized trung bình và cộng overhead/checksum. Quy định rõ chính sách khi flash đầy và phát gap/drop counter thay vì báo thành công giả.
4. **Gắn metadata riêng trên từng frame**, vì một batch có thể chứa frame đo ở thời điểm khác nhau:
   ```json
   {
     "delivery_mode": "offline_cache",
     "cache_seq": 12345,
     "captured_at_mono_us": 987654321,
     "message_id": "cl_boot_12345"
   }
   ```
   Dùng `delivery_mode: "live"` cho dữ liệu truyền ngay. Có thể dùng `cache_hit: true/false` làm cờ hiển thị; không dùng thời điểm backend nhận làm thời điểm đo.
5. **Backend cần lưu và receipt metadata đó.** Khi replay, lưu frame vào lịch sử của đúng session; không để frame cũ ghi đè telemetry đang live. Với record từ boot cũ, chỉ chấp nhận nếu xác thực được device, session, sequence và cutoff của phiên; phải xử lý riêng phiên interrupted/final. Không chỉ đổi `boot_id` cũ thành boot mới vì sẽ làm sai nguồn và thứ tự dữ liệu.
6. **Dashboard hiển thị nhãn trên từng frame/keyframe** như `LIVE` hoặc `CACHE HIT · Đồng bộ lại`, đồng thời hiển thị `captured_at` và `received_at` nếu có. Không vẽ frame replay như số đo mới nhất. Nếu ESP32 không có thời gian UTC đáng tin cậy, giữ thứ tự bằng `boot_id + sample_seq`, ghi rõ thời gian lịch sử chỉ là ước tính.
7. **Kiểm thử** mất Wi‑Fi ngắn/dài, receipt bị mất, backend restart, ESP32 reboot khi còn cache, cache đầy, record trùng, sai checksum, sai session và final cutoff. Kiểm tra frontend không đảo thứ tự hay hiển thị dữ liệu replay như live.

Để triển khai theo đúng hướng này, cần thay đổi firmware, MQTT schema/validator và backend persistence/receipt; dashboard cũng cần giữ metadata và render badge. Thay đổi chỉ ở frontend sẽ không biết frame nào là cache.

### Debug ngưỡng rung và tuning

#### Ý nghĩa các ngưỡng

Motor không so trực tiếp với `tolerance_deg` của giao diện hiệu chỉnh. Firmware tính RMS của bốn góc so với mốc:

`RMS = sqrt((e1² + e2² + e3² + e4²) / 4)`

Khi RMS **≥ trigger**, firmware bắt đầu nhắc sau `hold_ms`. Khi RMS **≤ release**, bộ theo dõi được reset và motor dừng. Trong khoảng release–trigger, trạng thái hysteresis trước đó được giữ. `reference_deviation.cpp` · `vibration_controller.cpp`

`hold_ms: 0` nghĩa là bắt đầu ở **cluster hợp lệ đầu tiên** đạt ngưỡng, không phải chờ giữ tư thế. `cooldown_ms: 3000` đặt thời gian chờ 3 giây sau một cụm rung. Firmware hiện tạo một cụm gồm 5 nhịp 200 ms, nghỉ 120 ms giữa các nhịp. Nếu lệch vẫn trên release sau cooldown, cụm tiếp theo có thể bắt đầu dù RMS đang ở giữa 6° và 7°.

#### Cấu hình mục tiêu 7° / 6° / cooldown 3 giây

| Vị trí | Tham số | Giá trị mục tiêu | Ý nghĩa |
|---|---|---:|---|
| Firmware default — `vibration_controller.h` | `DefaultReminderConfig.triggerDeg` | `7.0` độ | Kích hoạt khi RMS ≥ 7°. |
| Firmware default — `vibration_controller.h` | `DefaultReminderConfig.releaseDeg` | `6.0` độ | Nhả/reset khi RMS ≤ 6°. |
| Firmware default — `vibration_controller.h` | `DefaultReminderConfig.holdMs` | `0` ms | Không yêu cầu giữ liên tục; đợi cluster hợp lệ đầu tiên. |
| Firmware default — `vibration_controller.h` | `DefaultReminderConfig.cooldownMs` | `3000` ms | Nghỉ 3 giây sau cụm rung. |
| Firmware default — `vibration_controller.h` | `DefaultReminderConfig.pulseMs` | `200` ms | Độ dài mỗi nhịp; không phải cooldown. |
| Backend default — `protocol.js` | `DEFAULT_REMINDER_CONFIG.trigger_deg`, `release_deg`, `hold_ms`, `cooldown_ms` | `7`, `6`, `0`, `3000` | Mặc định khi backend cần dựng cấu hình mới; không tự ghi đè NVS trên thiết bị. |
| Firmware/runtime | `reminder_config` trong state | Xác nhận trên board | Đây mới là cấu hình đang chạy; ESP32 có thể tải giá trị đã lưu từ NVS. |
| Mốc cá nhân/dashboard | `tolerance_deg` | Không dùng để kích hoạt motor | Chỉ dùng để đánh giá gần/lệch mốc trên giao diện. |

Ngưỡng dùng phép so sánh `>=`; nếu yêu cầu phải **lớn hơn nghiêm ngặt 7°**, đặt trigger nhỉnh hơn 7°. Giữ `release_deg < trigger_deg` để có hysteresis.

#### Áp dụng lên thiết bị thật

Sửa cả default firmware và backend cho nhất quán, nhưng **không dựa vào việc sửa default để cập nhật board đã dùng**. Gửi `SET_REMINDER` với đầy đủ trường:

```json
{
  "enabled": true,
  "trigger_deg": 7,
  "release_deg": 6,
  "hold_ms": 0,
  "cooldown_ms": 3000,
  "pulse_ms": 200
}
```

Chỉ coi đã áp dụng sau ACK `applied`; sau đó xác nhận state mới có đúng `reminder_config`. Firmware lưu và đọc xác nhận cấu hình qua NVS. `Xử lý lệnh backend` · `Lưu cấu hình NVS`

#### Nếu báo RMS khoảng 0.1° nhưng vẫn rung

- Nếu đang **IDLE/lấy mốc**, auto-reminder không có metric phiên để kích hoạt. Kiểm tra lệnh test motor, event rung và đầu ra GPIO.
- Nếu 0.1° là chênh lệch lớn nhất của các MPU trong **cùng phiên/mốc**, RMS không thể đạt ngưỡng 5° hoặc 7°. Điều này thường chỉ ra đang nhìn một giá trị UI khác với metric motor, cấu hình NVS/firmware cũ, hoặc rung do `TEST_VIBRATION`.
- Đọc `reminder_config` từ state thiết bị và `threshold_deg`/`peak_deg` từ event rung; đừng chỉ xem default trong `protocol.js`.
- Kiểm tra mức kích hoạt của driver motor: firmware mặc định GPIO25 active-high. Nếu module thực tế active-low nhưng cấu hình không khớp, motor có thể bật ở mức GPIO tưởng là OFF. `Thiết lập motor` · `Macro GPIO/polarity`

Phần lưu cache bền vững vào flash và phục hồi qua reboot ở trên vẫn là thiết kế đề xuất; chưa được triển khai. Nhãn cho cache RAM đã được nối qua firmware, backend và dashboard.