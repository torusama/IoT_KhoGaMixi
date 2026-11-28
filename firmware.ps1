param(
  [ValidateSet('Build', 'Upload', 'Monitor')][string]$Task = 'Upload',
  [string]$Port
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$mappedDrive = $null
$savedUtf8 = $env:PYTHONUTF8
$savedEncoding = $env:PYTHONIOENCODING
$savedPythonExe = $env:PYTHONEXEPATH

function Invoke-FirmwarePython {
  param([string[]]$Arguments)
  $savedPreference = $ErrorActionPreference
  try {
    # Windows PowerShell represents redirected native stderr as ErrorRecords.
    # Let the process finish and use its exit code, retaining the complete log.
    $ErrorActionPreference = 'Continue'
    & $python -X utf8 @Arguments 2>&1 | ForEach-Object { Write-Output "$_" }
    $nativeExit = $LASTEXITCODE
  }
  finally { $ErrorActionPreference = $savedPreference }
  if ($nativeExit -ne 0) { throw "Firmware tool failed (exit $nativeExit)." }
}

try {
  # PlatformIO executes some Python package installers through cmd.exe without
  # quoting Python's path. A temporary drive gives those subprocesses a path
  # without spaces or non-ASCII characters; the repository stays in place.
  foreach ($letter in 'ZYXWVUTSRQP'.ToCharArray()) {
    if (Get-PSDrive -Name $letter -ErrorAction SilentlyContinue) { continue }
    $candidate = '{0}:' -f $letter
    & subst.exe $candidate $root
    if ($LASTEXITCODE -eq 0) { $mappedDrive = $candidate; break }
  }
  if (-not $mappedDrive) { throw 'No free drive letter from P: through Z: for the firmware tools.' }
  $mappedRoot = "$mappedDrive\"
  $python = Join-Path $mappedRoot '.runtime\firmware-tools\Scripts\python.exe'
  $env:PYTHONUTF8 = '1'
  $env:PYTHONIOENCODING = 'utf-8'
  if (-not (Test-Path -LiteralPath $python)) {
    & python -m venv (Join-Path $mappedRoot '.runtime\firmware-tools')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the firmware Python environment.' }
  }
  $env:PYTHONEXEPATH = $python
  & $python -X utf8 -c "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('platformio') else 1)"
  if ($LASTEXITCODE -ne 0) {
    & $python -X utf8 -m pip install 'platformio==6.1.18' --disable-pip-version-check --progress-bar off
    if ($LASTEXITCODE -ne 0) { throw 'PlatformIO installation failed.' }
  }
  if ($Task -ne 'Build' -and -not $Port) {
    $ports = @(Get-CimInstance Win32_SerialPort | Where-Object PNPDeviceID -match 'VID_10C4&PID_EA60')
    if ($ports.Count -ne 1) { throw 'Specify the ESP32 port with -Port COMx.' }
    $Port = $ports[0].DeviceID
  }
  Push-Location $mappedRoot
  try {
    if ($Task -eq 'Monitor') {
      Invoke-FirmwarePython -Arguments @('-m', 'platformio', 'device', 'monitor', '--port', $Port, '--baud', '115200')
    }
    else {
      Invoke-FirmwarePython -Arguments @('-m', 'platformio', 'pkg', 'install', '-d', 'hardware/firmware')
      # Recover a package whose earlier unquoted post-install command failed:
      # PlatformIO may already have marked esptool installed at that point.
      $esptoolDirectory = & $python -X utf8 -c "import os; from platformio.package.manager.tool import ToolPackageManager; print(os.path.join(ToolPackageManager().package_dir, 'tool-esptoolpy'))"
      if ($LASTEXITCODE -ne 0) { throw 'Could not locate esptool.' }
      $esptoolScript = Join-Path $esptoolDirectory 'esptool.py'
      $savedPreference = $ErrorActionPreference
      try {
        $ErrorActionPreference = 'Continue'
        & $python -X utf8 $esptoolScript version > $null 2>&1
        $esptoolExit = $LASTEXITCODE
      }
      finally { $ErrorActionPreference = $savedPreference }
      if ($esptoolExit -ne 0) {
        Write-Host 'Repairing esptool dependencies after the interrupted installation...'
        Push-Location $esptoolDirectory
        try { Invoke-FirmwarePython -Arguments @('package-postinstall.py') }
        finally { Pop-Location }
        Invoke-FirmwarePython -Arguments @($esptoolScript, 'version')
      }
      $arguments = @('-m', 'platformio', 'run', '-d', 'hardware/firmware')
      if ($Task -eq 'Upload') { $arguments += @('-t', 'upload', '--upload-port', $Port) }
      Invoke-FirmwarePython -Arguments $arguments
    }
  }
  finally { Pop-Location }
}
finally {
  $env:PYTHONUTF8 = $savedUtf8
  $env:PYTHONIOENCODING = $savedEncoding
  $env:PYTHONEXEPATH = $savedPythonExe
  if ($mappedDrive) { & subst.exe $mappedDrive /D }
}
