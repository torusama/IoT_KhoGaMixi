<div align="center">

# Smart Posture Tracker

### IoT posture monitoring with ESP32 and four MPU6050 sensors

Follow back movement in 2D and 3D, save measurement sessions, and review how posture changes over time.

[![English](https://img.shields.io/badge/Language-English-2563eb?style=for-the-badge)](README.md)
[![Tiếng Việt](https://img.shields.io/badge/Ngôn%20ngữ-Tiếng%20Việt-236654?style=for-the-badge)](README.vi.md)

![ESP32](https://img.shields.io/badge/ESP32-000000?logo=espressif&logoColor=white)
![Arduino](https://img.shields.io/badge/Arduino-00878F?logo=arduino&logoColor=white)
![MQTT](https://img.shields.io/badge/MQTT-660066?logo=mqtt&logoColor=white)
![Node-RED](https://img.shields.io/badge/Node--RED-8F0000?logo=nodered&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-DD2C00?logo=firebase&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black)

[Overview](#overview) · [Features](#features) · [Gallery](#gallery) · [Architecture](#architecture) · [Quick start](#quick-start) · [Verification](#verification) · [Documentation](#documentation)

</div>

---

## Overview

Smart Posture Tracker reads the pitch of four sensors placed along the back. It reconstructs an approximate back profile, shows live sensor measurements, and compares a measurement session with a posture reference saved by the user. It is an IoT coursework project for observing posture and movement. The estimated back profile and AI feedback are intended for posture review. See the [geometry notes](docs/geometry.md) for the model assumptions.

| Dashboard page | What you can do |
| --- | --- |
| **Overview** (`/spt/dashboard`) | View the live 2D and 3D models, inspect sensor quality, and start or stop a measurement session. |
| **History** (`/spt/history`) | Browse saved sessions with the newest first. Filter by date and expand a row to view angle traces, gaps, events, and measurement details. |
| **Progress** (`/spt/progress`) | Compare saved sessions with date and source filters, charts, and optional AI feedback. |
| **Settings** (`/spt/settings`) | Pair an ESP32 in account mode, calibrate a posture reference, and manage available reminder or email preferences. |
| **Demo** (`/spt/demo`) | Explore the models with simulated sensor angles and create sample sessions stored in the browser. |

## Features

- **Four-point posture model.** P1 through P4 run from the upper to the lower back. The 2D and 3D views share the same sensor angles and back geometry. Measured sensor spacing is used when configured.
- **Personal reference.** The guided capture checks for stable measurements from all four sensors before saving the reference. Live reference sessions use the four-sensor RMS angular deviation. Older single-sensor sessions retain their original metric.
- **Confirmed session recording.** The backend tracks command acknowledgements and the final stored summary. The interface shows invalid measurement time and gaps alongside valid data.
- **Reminders and reports.** Compatible firmware can trigger vibration. Account mode can send email alerts through SMTP. Progress can request an NVIDIA assessment when the provider is configured.
- **Device access and storage.** Local runs can use a file store. Firebase account mode adds sign-in, device pairing, account-scoped history, and pairing notifications.

## Gallery

<table>
  <tr><th>Live 2D model</th><th>Live 3D model</th></tr>
  <tr>
    <td width="50%"><img src="material/2D-vid.gif" alt="Animated 2D back profile" width="100%"></td>
    <td width="50%"><img src="material/3D-vid.gif" alt="Rotatable 3D back model" width="100%"></td>
  </tr>
  <tr><th>Sensor charts</th><th>Session analysis</th></tr>
  <tr>
    <td><img src="material/bieu-do-vid.gif" alt="Live sensor angles updating while a session runs" width="100%"></td>
    <td><img src="material/bieu-do-1.png" alt="Charts summarizing saved measurement sessions" width="100%"></td>
  </tr>
  <tr><th>Dashboard overview</th><th>AI feedback</th></tr>
  <tr>
    <td><img src="material/bieu-do-tong.png" alt="Dashboard overview and sensor readings" width="100%"></td>
    <td><img src="material/danh-gia-ai.png" alt="AI feedback based on saved-session statistics" width="100%"></td>
  </tr>
</table>

## Architecture

```mermaid
flowchart LR
    MPU[4 MPU6050 sensors] -->|I²C| TCA[TCA9548A]
    TCA -->|I²C| ESP[ESP32 firmware]
    ESP --> MOTOR[Vibration motor]
    ESP <-->|MQTT v2| BROKER[MQTT broker]
    SIM[MQTT simulator] <-->|MQTT v2| BROKER
    BROKER <-->|MQTT v2| API[Node-RED backend]
    API <--> STORE[(File store or Firebase RTDB)]
    API <--> AUTH[Firebase Authentication]
    API --> SMTP[SMTP]
    API <-->|REST and SSE| WEB[FlowFuse Dashboard server]
    WEB <--> AI[NVIDIA API]
    BROWSER[Browser] <-->|HTTP| WEB
```

The firmware reads and clusters samples and handles vibration locally. MQTT carries telemetry, commands, acknowledgements, and summaries. The backend validates and stores device data and serves history through REST. SSE supplies the live preview. The Dashboard server builds AI requests from session reports when NVIDIA is configured. Direct backend integrations can also use the AI endpoint described in the [API reference](docs/api.md).

The MQTT simulator exercises the device-to-backend path. The Demo page generates its own sessions in the browser and uses the Dashboard's preview analysis endpoint. See the [architecture](docs/architecture.md), [MQTT contract](docs/mqtt-contract.md), and [telemetry caching notes](docs/reference/telemetry-cache.md).

## Quick start

Install **Node.js 22.9 or newer** and npm. Run the PowerShell examples from the repository root.

### 1. Browser Demo

```powershell
npm ci --prefix frontend/dashboard
npm run demo --prefix frontend/dashboard
```

Open the [Demo page](http://127.0.0.1:1881/spt/demo). Follow the guided setup, set all four simulated angles, and save a Demo reference. Start and stop a session to populate Demo history, or choose **Tạo 14 phiên ngẫu nhiên** to explore filters and charts with sample sessions. On a machine already configured for Firebase accounts, set `$env:ACCOUNT_ENABLED = 'false'` in the Demo terminal if you want the rest of the application to run in local demo mode.

For the standalone geometry sandbox, run `node frontend/geometry-demo/serve.js` and open the [geometry demo](http://127.0.0.1:1882/frontend/geometry-demo/).

### 2. Full MQTT stack with the simulator on Windows

```powershell
.\run-web.ps1 -Simulator
```

The launcher starts the broker, backend, simulator, and connected Dashboard. Open [Overview](http://127.0.0.1:1881/spt/dashboard) to inspect readings, then start and stop a measurement session. For a local run, use `ACCOUNT_ENABLED=false` and `STORE_DRIVER=file` in `backend/.env`. The launcher creates local configuration when the file is missing and respects existing configuration. Run `.\stop-web.ps1` before switching modes. Service logs are in `.runtime/services/`. For separate terminal commands and health checks, see [local setup](docs/setup.md).

### 3. Physical ESP32 on Windows

1. Wire the sensors using the [hardware guide](hardware/README.md). The default firmware uses an ESP32 Dev Module, SDA on GPIO21, SCL on GPIO22, a TCA9548A at `0x70`, and an MPU6050 at `0x68` on each channel. Connect P1–P4 to channels 0–3 in order and use the guide's wiring and power table for your modules.
2. Plug in the ESP32 with a data-capable USB cable. Run `.\setup-device.ps1` from an Administrator PowerShell. The script sets up the local Wi-Fi and MQTT configuration, uploads the firmware, starts the web stack, and checks for a heartbeat. Use `-Port COM3` to select a board or `-PromptWifiPassword` to re-enter the Wi-Fi password.
3. On subsequent runs, use `.\run-web.ps1`. If the board cannot connect, check the LAN IPv4 address, 2.4 GHz Wi-Fi, and broker settings. Use `-MqttHost <LAN_IPV4>` if the computer has several network interfaces, and rerun device setup when the Wi-Fi or LAN address changes.
4. Open [Overview](http://127.0.0.1:1881/spt/dashboard). In account mode, pair the device before recording. With all four sensors online, save a reference and record a session. Confirm the final summary in [History](http://127.0.0.1:1881/spt/history) and review trends in [Progress](http://127.0.0.1:1881/spt/progress).

For a manual upload use `.\firmware.ps1 -Task Upload -Port COM3`. Use `.\firmware.ps1 -Task Monitor -Port COM3` for Serial at 115200. See [device integration](docs/device-integration.md) for checking a single sensor, all four sensors, and the final MQTT receipt.

### Configuration and ports

| Default | Service |
| --- | --- |
| TCP `1883` | MQTT broker. The ESP32 reaches it over Wi-Fi. |
| HTTP `1880` | Backend REST/SSE API under `/api/v1`. |
| HTTP `1881` | Dashboard under `/spt`. Use `-DashboardPort` with the Windows launcher if the port is occupied. |
| HTTP `1882` | Standalone geometry demo. |

Keep local credentials in `backend/.env` and `hardware/firmware/include/device_config.local.h`. Firebase account mode requires `STORE_DRIVER=firebase`, `ACCOUNT_ENABLED=true`, and the project's Authentication and Realtime Database configuration. SMTP enables email delivery. NVIDIA credentials enable AI feedback on the Dashboard. See the [environment template](backend/.env.example), [account setup](docs/accounts.md), and [AI configuration](docs/reference/analytics-and-ai.md#đánh-giá-ai-bằng-nvidia-và-danh-sách-key).

## Verification

```powershell
npm ci --prefix backend
npm ci --prefix frontend/dashboard
npm run build --prefix frontend/dashboard
npm test --prefix backend
npm test --prefix frontend/dashboard
node tests/firmware/run-tests.js
```

The C++ host tests need `g++`. For an ESP32 build, use `.\firmware.ps1 -Task Build` on Windows or `pio run -d hardware/firmware -e esp32dev` with PlatformIO. The Firebase suite uses the local emulator with JDK 21 or newer. For browser modes, fixtures, and instructions, see the [test guide](tests/README.md).

For an experiment on a connected device, run `npm run experiment -- --device esp32_01 --seconds 60` from `backend/`. The logger writes CSV and JSON summaries for sample rates, missing data, and flat-table reference errors. A flat-table run measures one reference condition. See the [experiment logger guide](backend/README.md) and [evaluation plan](docs/PLAN.md) for the scope of verification.

## Documentation

| Area | Reference |
| --- | --- |
| Setup, hardware, and firmware | [Setup](docs/setup.md) · [Wiring and firmware](hardware/README.md) · [ESP32 integration](docs/device-integration.md) |
| Backend, interface, and protocol | [Backend](backend/README.md) · [Dashboard](frontend/dashboard/README.md) · [REST/SSE API](docs/api.md) · [MQTT v2](docs/mqtt-contract.md) |
| Geometry and analytics | [Shared geometry](shared/geometry/) · [Geometry notes](docs/geometry.md) · [Analytics rules](docs/analytics.md) · [Progress and AI](docs/reference/analytics-and-ai.md) |
| Project records | [Documentation index](docs/README.md) · [Tests](tests/README.md) · [Development history](report/README.md) · [Media assets](material/) |
