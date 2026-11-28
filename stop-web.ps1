$ErrorActionPreference = 'Stop'
$ports = @(1880, 1881, 1883)
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -in $ports } | Select-Object -ExpandProperty OwningProcess -Unique)
foreach ($serviceId in $listeners) {
  $service = Get-CimInstance Win32_Process -Filter "ProcessId=$serviceId" -ErrorAction SilentlyContinue
  if ($service -and $service.Name -eq 'node.exe' -and $service.CommandLine -match 'scripts[\\/]dev-broker\.js|node-red[\\/]red\.js') {
    Stop-Process -Id $serviceId -Force -ErrorAction SilentlyContinue
    Write-Host "Stopped web service PID $serviceId"
  }
  else { Write-Warning "Port is held by another application (PID $serviceId); it was left running." }
}
# Simulator has no listening port. Only stop one launched in this backend directory.
$manifest = Join-Path $PSScriptRoot '.runtime\services\processes.json'
if (Test-Path -LiteralPath $manifest) {
  foreach ($entry in @(Get-Content -Raw -LiteralPath $manifest | ConvertFrom-Json)) {
    $service = Get-CimInstance Win32_Process -Filter "ProcessId=$($entry.pid)" -ErrorAction SilentlyContinue
    if ($service -and $service.CreationDate.ToUniversalTime().Ticks.ToString() -eq $entry.started -and
        $service.CommandLine -like '*-EncodedCommand*') {
      & taskkill.exe /PID $entry.pid /T /F | Out-Host
    }
  }
  Remove-Item -LiteralPath $manifest -Force
}
Write-Host 'Web services stopped.'
