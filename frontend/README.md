# Frontend

Bản thử nghiệm Node-RED Dashboard 2.0 nằm trong [dashboard](dashboard/README.md). Demo chạy độc lập. Chế độ connected dùng API REST để đọc thiết bị, điều khiển phiên và xem lịch sử. `assets/js/posture-api.js` cung cấp client REST/SSE. Xem [API](../docs/api.md) cho hợp đồng và trạng thái lệnh.

Core [F02.1](../docs/F02.1.md) đã dùng chung cho đường cong demo dashboard và simulator. Developer demo độc lập nằm ở `geometry-demo/`: từ root chạy `node frontend/geometry-demo/serve.js`, mở http://127.0.0.1:1882/frontend/geometry-demo/ (Simulation).

Nối mạch thật bắt đầu tại [hardware README](../hardware/README.md), sau đó làm theo [hướng dẫn chạy MQTT v2 và thử một MPU](../docs/device-integration.md).
