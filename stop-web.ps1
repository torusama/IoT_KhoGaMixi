$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot '.runtime\services\processes.json'

if (-not (Test-Path -LiteralPath $manifest)) {
  Write-Host 'No services registered by run-web.ps1.'
  return
}

function Get-RegisteredService {
  param($Entry)

  $service = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$Entry.pid)"
  if (-not $service) { return $null }
  # A reused PID must never be stopped. Windows may hide CommandLine across
  # elevation boundaries; the recorded executable and exact start time still
  # identify the registered process, and taskkill will enforce permissions.
  if ($service.Name -ne 'powershell.exe' -or
      $service.CreationDate.ToUniversalTime().Ticks.ToString() -ne $Entry.started) { return $null }
  if ($service.CommandLine -and $service.CommandLine -notlike '*-EncodedCommand*') {
    throw "Cannot verify registered $($Entry.task) process (PID $($Entry.pid)); keeping the service manifest."
  }
  return $service
}

$manifestEntries = Get-Content -Raw -LiteralPath $manifest | ConvertFrom-Json
$entries = @($manifestEntries)
[Array]::Reverse($entries)
foreach ($entry in $entries) {
  $service = Get-RegisteredService $entry
  if (-not $service) { continue }
  & taskkill.exe /PID $service.ProcessId /T /F | Out-Null
  if ($LASTEXITCODE -ne 0 -and (Get-RegisteredService $entry)) {
    throw "Could not stop $($entry.task) (PID $($service.ProcessId)). Run PowerShell as Administrator; the service manifest was kept."
  }
}

Remove-Item -LiteralPath $manifest -Force
Write-Host 'Web services stopped.'
