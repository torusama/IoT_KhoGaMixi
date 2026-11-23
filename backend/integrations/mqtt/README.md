# MQTT v2

`transport.js` dùng MQTT.js, reconnect và publish timeout; `protocol.js` kiểm tra envelope, chất lượng/relative, summary accounting và event. `examples/` chứa message mẫu. Chỉ state được retained; command/receipt dùng QoS 1 từ backend, summary/event của firmware dùng QoS 0 kèm receipt ứng dụng.

Xem [hợp đồng MQTT v2](../../../docs/mqtt-contract.md). Backend dùng cùng bộ kiểm tra cho ESP32 thật và simulator.

`MqttTransport` subscribe `posture/+/{state,ack,data,summary,event}` rồi đưa message qua các node MQTT ingress và `PostureService.ingest()`. Validator yêu cầu schema v2 và kiểm tra state/boot/session/revision. Lệnh backend đi `/cmd`, xác nhận lưu summary/event đi `/receipt`.

Xem [sơ đồ đấu mạch](../../../hardware/README.md) và [cách chạy broker LAN có xác thực cho ESP32](../../../docs/device-integration.md). Aedes chọn địa chỉ nghe bằng `MQTT_LISTEN_HOST`, Compose dùng `MQTT_PUBLISHED_HOST`. `mosquitto-config.js` tạo tệp password hash và ACL.
