param(
  [switch]$Simulator,
  [switch]$UseExistingBroker,
  [string]$MqttHost,
  [ValidateRange(1, 65535)][int]$DashboardPort = 1881
)

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
. (Join-Path $backend 'scripts/windows-network.ps1')
$dashboard = Join-Path $root 'frontend\dashboard'
$backendPackages = @(
  'node_modules\node-red\red.js',
  'node_modules\mqtt\package.json',
  'node_modules\aedes\package.json',
  'node_modules\firebase-admin\package.json'
)
$dashboardPackages = @(
  'node_modules\node-red\red.js',
  'node_modules\@flowfuse\node-red-dashboard\package.json',
  'node_modules\three\build\three.min.js'
)
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$powerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$logDirectory = Join-Path $root '.runtime\services'
$manifest = Join-Path $logDirectory 'processes.json'
$serviceProcesses = [System.Collections.Generic.List[object]]::new()

function Invoke-Npm {
  param(
    [Parameter(Mandatory = $true)][string]$Directory,
    [Parameter(Mandatory = $true)][string[]]$Arguments
  )

  Push-Location $Directory
  try {
    & $npm @Arguments
    if ($LASTEXITCODE -ne 0) {
      throw "npm $($Arguments -join ' ') failed in $Directory (exit code $LASTEXITCODE)."
    }
  }
  finally {
    Pop-Location
  }
}

function Test-LocalPort {
  param([Parameter(Mandatory = $true)][int]$Port)

  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $address = if ($Port -eq 1883 -and $MqttHost) { $MqttHost } else { '127.0.0.1' }
    $client.Connect($address, $Port)
    return $true
  }
  catch {
    return $false
  }
  finally {
    $client.Dispose()
  }
}

function Wait-LocalPort {
  param(
    [Parameter(Mandatory = $true)][int]$Port,
    [Parameter(Mandatory = $true)][string]$Service,
    [Parameter(Mandatory = $true)][System.Diagnostics.Process]$Process
  )

  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline) {
    if ($Process.HasExited) {
      throw "$Service stopped before opening port $Port. Check logs in $logDirectory."
    }
    if (Test-LocalPort -Port $Port) {
      $address = if ($Port -eq 1883) { $MqttHost } else { '127.0.0.1' }
      Write-Host "$Service is ready on ${address}:$Port"
      return
    }
    Start-Sleep -Milliseconds 500
  }

  throw "$Service did not open port $Port within 60 seconds. Check logs in $logDirectory."
}

function Start-LocalService {
  param(
    [Parameter(Mandatory = $true)][string]$Directory,
    [Parameter(Mandatory = $true)][string]$Task,
    [Parameter(Mandatory = $true)][string]$Title
  )

  $childCommand = @"
`$env:MQTT_LISTEN_HOST = '$MqttHost'
`$env:MQTT_LISTEN_PORT = '1883'
`$env:MQTT_URL = 'mqtt://${MqttHost}:1883'
`$env:SPT_USB_PAIRING = '$([int](-not $Simulator))'
& npm.cmd run $Task
exit `$LASTEXITCODE
"@
  $encodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($childCommand))
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
  $logPath = Join-Path $logDirectory "$Task-$stamp"
  $process = Start-Process -FilePath $powerShell -WindowStyle Hidden -PassThru `
    -WorkingDirectory $Directory `
    -RedirectStandardOutput "$logPath.out.log" -RedirectStandardError "$logPath.err.log" `
    -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encodedCommand)
  Write-Host "$Title started (PID $($process.Id)); logs: $logPath.*.log"
  $details = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)"
  $serviceProcesses.Add(@{ pid = $process.Id; started = $details.CreationDate.ToUniversalTime().Ticks.ToString(); task = $Task })
  ConvertTo-Json -InputObject @($serviceProcesses.ToArray()) | Set-Content -Encoding UTF8 -LiteralPath $manifest
  return $process
}

try {
  $nodeVersionText = (& node --version).Trim().TrimStart('v')
  $nodeVersion = [version]$nodeVersionText
  if ($nodeVersion -lt [version]'22.9') {
    throw "Node.js 22.9 or newer is required; found $nodeVersionText."
  }

  $localAddresses = @(Get-SptLocalIPv4)
  if (-not $MqttHost) {
    if ($Simulator) {
      $MqttHost = '127.0.0.1'
    }
    else {
      $wifi = @(Get-SptWifiConnection)
      $wifiAdapter = if ($wifi.Count -eq 1) { $wifi[0].Adapter }
      $addresses = @(Get-SptLanCandidates -Addresses $localAddresses -WifiAdapter $wifiAdapter)
      if ($addresses.Count -ne 1) {
        throw 'Specify the broker LAN IPv4 explicitly: .\run-web.ps1 -MqttHost 192.168.1.37'
      }
      $MqttHost = $addresses[0]
    }
  }
  $parsedAddress = $null
  if (-not [System.Net.IPAddress]::TryParse($MqttHost, [ref]$parsedAddress) -or
      $parsedAddress.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or
      $MqttHost -eq '0.0.0.0') {
    throw 'MqttHost must be a specific local IPv4 address.'
  }
  if (-not $Simulator -and [System.Net.IPAddress]::IsLoopback($parsedAddress)) {
    throw 'ESP32 needs the computer LAN IPv4, not a loopback address.'
  }
  if (-not ($localAddresses | Where-Object Address -eq $MqttHost)) {
    throw "MqttHost $MqttHost is not assigned to this computer."
  }

  if ($DashboardPort -in @(1880, 1883)) {
    throw 'DashboardPort must differ from the backend (1880) and broker (1883) ports.'
  }
  $portsToCheck = if ($UseExistingBroker) { @(1880, $DashboardPort) } else { @(1883, 1880, $DashboardPort) }
  foreach ($port in $portsToCheck) {
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
      throw "Port $port is already in use. Run .\stop-web.ps1 to stop project services, or close the other app using that port."
    }
  }

  if (Test-Path -LiteralPath $manifest) {
    throw 'A previous project run is still registered. Run .\stop-web.ps1 first.'
  }

  if (@($backendPackages | Where-Object { -not (Test-Path (Join-Path $backend $_)) }).Count -gt 0) {
    Write-Host 'Installing backend dependencies...'
    Invoke-Npm -Directory $backend -Arguments @('ci')
  }
  if (@($dashboardPackages | Where-Object { -not (Test-Path (Join-Path $dashboard $_)) }).Count -gt 0) {
    Write-Host 'Installing dashboard dependencies...'
    Invoke-Npm -Directory $dashboard -Arguments @('ci')
  }

  Invoke-Npm -Directory $backend -Arguments @('run', 'configure')
  New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
  $env:SPT_PORT = [string]$DashboardPort

  if ($UseExistingBroker) {
    if (-not (Test-LocalPort -Port 1883)) { throw 'Existing MQTT broker is not reachable on the configured host and port.' }
    Write-Host "Using existing MQTT broker on ${MqttHost}:1883."
  }
  else {
    $broker = Start-LocalService -Directory $backend -Task 'broker' -Title 'SPT MQTT Broker'
    Wait-LocalPort -Port 1883 -Service 'MQTT broker' -Process $broker
  }

  $api = Start-LocalService -Directory $backend -Task 'start' -Title 'SPT Backend API'
  Wait-LocalPort -Port 1880 -Service 'Backend API' -Process $api

  if ($Simulator) {
    $simulatorProcess = Start-LocalService -Directory $backend -Task 'simulator' -Title 'SPT Simulator'
    Start-Sleep -Seconds 2
    if ($simulatorProcess.HasExited) { throw "Simulator stopped during startup. Check logs in $logDirectory." }
  }

  $web = Start-LocalService -Directory $dashboard -Task 'connected' -Title 'SPT Dashboard'
  Wait-LocalPort -Port $DashboardPort -Service 'Dashboard' -Process $web
  & node (Join-Path $backend 'scripts\device-status.js') --wait-ready
  if ($LASTEXITCODE -ne 0) { throw 'Backend health check failed. Check .runtime/services logs.' }

  Write-Host ''
  Write-Host "Web server is running: http://127.0.0.1:$DashboardPort/spt/dashboard"
  if ($env:SPT_WATCH -ne '0') {
    Write-Host 'Frontend auto-update is enabled: save source files to rebuild and reload the browser.'
  }
  if ($Simulator) {
    Write-Host 'SIMULATOR mode: sensor data is simulated.'
  }
  else {
    Write-Host "ESP32 mode: MQTT broker ${MqttHost}:1883"
    $deviceConfig = Join-Path $root 'hardware\firmware\include\device_config.local.h'
    if (-not (Test-Path -LiteralPath $deviceConfig)) {
      Write-Warning 'ESP32 firmware is not configured here. Run .\setup-device.ps1 in Administrator PowerShell.'
    }
    else {
      $hostPattern = '^\s*#\s*define\s+SPT_MQTT_HOST\s+"([^"]+)"'
      $configuredHost = Select-String -LiteralPath $deviceConfig -Pattern $hostPattern | Select-Object -First 1
      if ($configuredHost -and $configuredHost.Matches[0].Groups[1].Value -ne $MqttHost) {
        Write-Warning "Firmware config points to $($configuredHost.Matches[0].Groups[1].Value), but MQTT is listening on $MqttHost. Run .\setup-device.ps1 if the board still uses the previous address."
      }
    }
  }
  Write-Host "Service logs: $logDirectory"
  Write-Host 'Stop all project services with: .\stop-web.ps1'
}
catch {
  Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
  if ($serviceProcesses.Count -gt 0) {
    try { & (Join-Path $root 'stop-web.ps1') }
    catch { Write-Warning "Could not stop all services after the failed start. Run .\stop-web.ps1. $($_.Exception.Message)" }
  }
  exit 1
}
