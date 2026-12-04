# Email

`alerts.js` queues prolonged deviation events from compatible ESP32 firmware and supports validated telemetry from older firmware. It stores delivery status under each Firebase UID, checks the verified recipient in Firebase Auth, and uses TLS for SMTP. Delivery retries are limited to failures that occurred before message submission or explicit temporary SMTP refusals. See the [account and SMTP configuration guide](../../../docs/accounts.md).
