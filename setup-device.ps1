param(
  [string]$WifiSsid,
  [string]$MqttHost,
  [string]$Port,
  [switch]$ReuseWifi,
  [switch]$SkipUpload
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Driver/firewall setup requires Administrator. Open PowerShell as Administrator, cd to this project, then run .\setup-device.ps1'
}

function Assert-Exit([string]$Step) {
  if ($LASTEXITCODE -ne 0) { throw "$Step failed (exit $LASTEXITCODE)." }
}

function Get-ReadyCp210xPort {
  Get-CimInstance Win32_SerialPort | Where-Object {
    $_.PNPDeviceID -match 'VID_10C4&PID_EA60' -and $_.ConfigManagerErrorCode -eq 0 -and
      (-not $Port -or $_.DeviceID -eq $Port)
  }
}

Push-Location $root
try {
  if (-not $MqttHost) {
    $addresses = @(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
      ForEach-Object { $_.IPv4Address.IPAddress } | Select-Object -Unique)
    if ($addresses.Count -ne 1) { throw 'Specify -MqttHost with the computer LAN IPv4 address.' }
    $MqttHost = $addresses[0]
  }
  if (-not (Get-NetIPAddress -AddressFamily IPv4 | Where-Object IPAddress -eq $MqttHost)) { throw 'MqttHost must belong to this computer.' }
  if (-not $WifiSsid) {
    $wlan = & netsh.exe wlan show interfaces
    $match = $wlan | Select-String '^\s*SSID\s*:\s*(.+)$' | Select-Object -First 1
    if ($match) { $WifiSsid = $match.Matches[0].Groups[1].Value.Trim() }
    else { $WifiSsid = Read-Host 'Wi-Fi name (2.4 GHz)' }
  }

  & npm.cmd --prefix backend run configure
  Assert-Exit 'Backend configuration'
  Write-Host "ESP32 Wi-Fi: $WifiSsid; MQTT broker: ${MqttHost}:1883"
  $settings = @{ host = $MqttHost; ssid = $WifiSsid; reuseWifi = $ReuseWifi.IsPresent }
  $passwordPointer = [IntPtr]::Zero
  $oldEncoding = $OutputEncoding
  try {
    if (-not $ReuseWifi) {
      $securePassword = Read-Host 'Wi-Fi password (hidden; saved only to ignored firmware config)' -AsSecureString
      $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
      $settings.password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    }
    $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $settings | ConvertTo-Json -Compress | & node backend/scripts/device-setup.js
    Assert-Exit 'Firmware configuration'
  }
  finally {
    if ($passwordPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer) }
    $settings.Clear()
    $securePassword = $null
    $OutputEncoding = $oldEncoding
  }

  $setup = Join-Path $root '.runtime\setup'
  $driverDirectory = Join-Path $setup 'cp210x-driver'
  $driverInf = Join-Path $driverDirectory 'silabser.inf'
  if (-not (Test-Path -LiteralPath $driverInf)) {
    New-Item -ItemType Directory -Path $driverDirectory -Force | Out-Null
    # Silicon Labs CP210x 11.5.0.417, distributed by Microsoft Update Catalog.
    $driverUrl = 'https://catalog.s.download.windowsupdate.com/c/msdownload/update/driver/drvs/2026/02/3bc68c22-eb83-4383-b451-4c581d06d3fb_6092f1062939e09f524b5d8e9108530f7f516f13.cab'
    $cab = Join-Path $setup 'cp210x-driver.cab'
    Invoke-WebRequest -Uri $driverUrl -OutFile $cab -UseBasicParsing
    & expand.exe $cab '-F:*' $driverDirectory
    Assert-Exit 'Driver extraction'
  }
  $signature = Get-AuthenticodeSignature -LiteralPath (Join-Path $driverDirectory 'silabser.cat')
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft Windows Hardware Compatibility Publisher') {
    throw 'The CP210x driver catalog does not have the expected valid Microsoft signature.'
  }
  & pnputil.exe /add-driver $driverInf /install
  $driverExit = $LASTEXITCODE
  if ($driverExit -eq 259 -and (Get-ReadyCp210xPort)) {
    Write-Host 'CP210x driver already active on the connected board.'
  }
  elseif ($driverExit -notin @(0, 3010)) { throw "CP210x driver installation failed (exit $driverExit)." }
  & pnputil.exe /scan-devices | Out-Host

  $ruleName = 'SPT-MQTT-Local-1883'
  $nodePath = (Get-Command node.exe).Source
  Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -Name $ruleName -DisplayName 'Smart Posture Tracker MQTT on local LAN' -Direction Inbound `
    -Action Allow -Protocol TCP -LocalPort 1883 -LocalAddress $MqttHost -RemoteAddress LocalSubnet -Profile Any `
    -Program $nodePath | Out-Null
  Write-Host "Firewall allows MQTT from the local subnet to ${MqttHost}:1883."

  if (-not $SkipUpload) {
    if (-not $Port) {
      $deadline = (Get-Date).AddSeconds(15)
      do {
        $ports = @(Get-ReadyCp210xPort)
        if ($ports.Count -eq 1) { $Port = $ports[0].DeviceID; break }
        if ($ports.Count -gt 1) { throw 'Multiple CP210x boards found; specify -Port COMx.' }
        Start-Sleep -Milliseconds 500
      } while ((Get-Date) -lt $deadline)
      if (-not $Port) { throw 'No CP210x COM port yet. Reconnect ESP32 USB, then run this script again.' }
    }
    Write-Host "Uploading firmware to $Port. Close other Serial Monitors first."
    Write-Host 'First upload may take several minutes while PlatformIO downloads the ESP32 framework.'
    & (Join-Path $root 'firmware.ps1') -Task Upload -Port $Port
  }

  & (Join-Path $root 'stop-web.ps1')
  & (Join-Path $root 'run-web.ps1') -MqttHost $MqttHost
  if (-not $SkipUpload) {
    Write-Host 'Waiting up to 45 seconds for a physical ESP32 heartbeat...'
    & node backend/scripts/device-status.js --wait
    if ($LASTEXITCODE -eq 2) {
      Write-Host "Open Serial Monitor to see the board connection error:"
      Write-Host ".\firmware.ps1 -Task Monitor -Port $Port"
      throw 'ESP32 did not send a physical heartbeat. Check the Wi-Fi password, Serial log and LAN client isolation.'
    }
    Assert-Exit 'Device status'
  }
  Write-Host 'Dashboard: http://127.0.0.1:1881/spt/dashboard'
}
finally { Pop-Location }
