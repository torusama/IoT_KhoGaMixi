<#
.SYNOPSIS
Starts the local MQTT broker and Node-RED backend in one terminal.
.EXAMPLE
PowerShell -NoProfile -ExecutionPolicy Bypass -File .\backend\run-backend.ps1
.EXAMPLE
PowerShell -NoProfile -ExecutionPolicy Bypass -File .\backend\run-backend.ps1 -BrokerHost 192.168.1.149
#>

[CmdletBinding()]
param(
    [string]$BrokerHost = '127.0.0.1',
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

$brokerAddress = $null
if ($BrokerHost -notmatch '^\d{1,3}(\.\d{1,3}){3}$' -or
    ![Net.IPAddress]::TryParse($BrokerHost, [ref]$brokerAddress) -or
    $brokerAddress.ToString() -cne $BrokerHost -or
    $brokerAddress.Equals([Net.IPAddress]::Any)) {
    throw 'BrokerHost must be 127.0.0.1 or a specific IPv4 address assigned to this PC.'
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
