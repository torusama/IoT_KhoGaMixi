# Email

`alerts.js` detects continuous reference deviation from validated ESP32 telemetry when account mode and email preferences are enabled. It stores delivery status under each Firebase UID and verifies the recipient against Firebase Auth before sending via SMTP over TLS. See the [account and SMTP configuration guide](../../../docs/accounts.md).
