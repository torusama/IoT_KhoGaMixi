<#
.SYNOPSIS
Starts the local MQTT broker and Node-RED backend in one terminal.
.EXAMPLE
PowerShell -NoProfile -ExecutionPolicy Bypass -File .\backend\run-backend.ps1
.EXAMPLE
PowerShell -NoProfile -ExecutionPolicy Bypass -File .\backend\run-backend.ps1 -BrokerHost 192.168.1.149
.EXAMPLE
PowerShell -NoProfile -ExecutionPolicy Bypass -File .\backend\run-backend.ps1 -Lan
#>

[CmdletBinding(DefaultParameterSetName = 'Explicit')]
param(
    [Parameter(ParameterSetName = 'Explicit')]
    [string]$BrokerHost = '127.0.0.1',
    [Parameter(Mandatory, ParameterSetName = 'Lan')]
    [switch]$Lan,
    [ValidateRange(1, 65535)]
    [int]$BrokerPort = 1883,
    [ValidateSet('file', 'firebase')]
    [string]$StoreDriver = 'file'
)

$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe -ErrorAction Stop).Source
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
if ([version](& $node -p 'process.versions.node') -lt [version]'22.9') {
    throw 'Node.js 22.9 or later is required.'
}

. (Join-Path $PSScriptRoot 'scripts/windows-network.ps1')
$localAddresses = @(Get-SptLocalIPv4)
$wifi = @(Get-SptWifiConnection)
$wifiAdapter = if ($wifi.Count -eq 1) { $wifi[0].Adapter }
$lanAddresses = @(Get-SptLanCandidates -Addresses $localAddresses -WifiAdapter $wifiAdapter)

if ($Lan) {
    if ($lanAddresses.Count -eq 0) {
        throw 'No active LAN IPv4 found. Connect to a network or use -BrokerHost with an IPv4 shown by ipconfig.'
    }
    if ($lanAddresses.Count -gt 1) {
        throw "Multiple LAN IPv4 addresses found ($($lanAddresses -join ', ')). Use -BrokerHost with the address on the ESP32 network."
    }
    $BrokerHost = $lanAddresses[0]
}

$brokerAddress = $null
if ($BrokerHost -notmatch '^\d{1,3}(\.\d{1,3}){3}$' -or
    ![Net.IPAddress]::TryParse($BrokerHost, [ref]$brokerAddress) -or
    $brokerAddress.ToString() -cne $BrokerHost -or
    $brokerAddress.Equals([Net.IPAddress]::Any)) {
    throw 'BrokerHost must be 127.0.0.1 or a specific IPv4 address assigned to this PC.'
}
$assignedAddresses = @($localAddresses | Select-Object -ExpandProperty Address)
if ($BrokerHost -ne '127.0.0.1' -and $BrokerHost -notin $assignedAddresses) {
    $hint = if ($lanAddresses.Count -eq 1) { "Use -Lan to select $($lanAddresses[0])." }
        else { 'Run ipconfig and pass an active IPv4 address using -BrokerHost.' }
    throw "BrokerHost $BrokerHost is not assigned to this PC. $hint"
}

$environment = @{
    MQTT_LISTEN_HOST = $BrokerHost
    MQTT_LISTEN_PORT = [string]$BrokerPort
    MQTT_URL = "mqtt://${BrokerHost}:$BrokerPort"
    STORE_DRIVER = $StoreDriver
}
$previousEnvironment = @{}
$broker = $null

Push-Location -LiteralPath $PSScriptRoot
try {
    if (!(Test-Path -LiteralPath 'node_modules/node-red/red.js') -or
        !(Test-Path -LiteralPath 'node_modules/aedes/package.json')) {
        & $npm ci --include=dev
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    }

    & $npm run configure
    if ($LASTEXITCODE -ne 0) { throw 'npm run configure failed.' }

    foreach ($name in $environment.Keys) {
        $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $environment[$name], 'Process')
    }

    $runtime = Join-Path $PSScriptRoot '.runtime'
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    $brokerOut = Join-Path $runtime "run-backend-$PID.broker.log"
    $brokerError = Join-Path $runtime "run-backend-$PID.broker-error.log"
    $broker = Start-Process -FilePath $node -ArgumentList '--env-file=.env', 'scripts/dev-broker.js' `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $brokerOut -RedirectStandardError $brokerError

    $expectedLog = "Authenticated development MQTT broker listening at ${BrokerHost}:$BrokerPort"
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        if ($broker.HasExited) {
            $details = Get-Content -LiteralPath $brokerError -Raw
            throw "MQTT broker could not start at ${BrokerHost}:$BrokerPort. $details"
        }
        $brokerReady = Select-String -LiteralPath $brokerOut -Pattern $expectedLog -SimpleMatch -Quiet
        if ($brokerReady) { break }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)

    if (!$brokerReady) { throw "MQTT broker startup timed out. See $brokerError" }

    Write-Host $expectedLog
    Write-Host 'Press Ctrl+C to stop the backend and its broker.'
    & $npm start
    if ($LASTEXITCODE -ne 0) { throw "Backend exited with code $LASTEXITCODE." }
} finally {
    if ($broker -and !$broker.HasExited) {
        Stop-Process -InputObject $broker -ErrorAction SilentlyContinue
    }
    foreach ($name in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
    Pop-Location
}
