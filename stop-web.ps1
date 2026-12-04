$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot '.runtime\services\processes.json'

if (-not (Test-Path -LiteralPath $manifest)) {
  Write-Host 'No services registered by run-web.ps1.'
  return
}

function Get-RegisteredService {
  param($Entry)

  $service = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$Entry.pid)"
  if ($service -and $service.Name -eq 'powershell.exe' -and
      $service.CreationDate.ToUniversalTime().Ticks.ToString() -eq $Entry.started -and
      $service.CommandLine -like '*-EncodedCommand*') {
    return $service
  }
}

$manifestEntries = Get-Content -Raw -LiteralPath $manifest | ConvertFrom-Json
$entries = @($manifestEntries)
[Array]::Reverse($entries)
foreach ($entry in $entries) {
  $service = Get-RegisteredService $entry
  if (-not $service) { continue }
  & taskkill.exe /PID $service.ProcessId /T /F | Out-Null
  if ($LASTEXITCODE -ne 0 -and (Get-RegisteredService $entry)) {
    throw "Could not stop $($entry.task) (PID $($service.ProcessId))."
  }
}

Remove-Item -LiteralPath $manifest -Force
Write-Host 'Web services stopped.'
