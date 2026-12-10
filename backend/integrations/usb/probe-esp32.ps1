param(
  [Parameter(Mandatory = $true, ParameterSetName = 'Proof')]
  [ValidatePattern('^[a-f0-9]{64}$')]
  [string]$Nonce,
  [Parameter(Mandatory = $true, ParameterSetName = 'Ports')]
  [switch]$ListPorts
)

$ErrorActionPreference = 'Stop'
$present = [System.IO.Ports.SerialPort]::GetPortNames()
if (-not $present.Count) { return }
$usbInstances = 'HKLM:\SYSTEM\CurrentControlSet\Enum\USB\VID_10C4&PID_EA60'
$ports = Get-ChildItem -LiteralPath $usbInstances -ErrorAction SilentlyContinue |
  ForEach-Object {
    Get-ItemPropertyValue -LiteralPath (Join-Path $_.PSPath 'Device Parameters') -Name PortName -ErrorAction SilentlyContinue
  } | Where-Object { $_ -in $present } | Sort-Object -Unique
if ($ListPorts) { $ports; return }
$deadline = [DateTime]::UtcNow.AddSeconds(5)
foreach ($port in $ports) {
  if ([DateTime]::UtcNow -ge $deadline) { break }
  $serial = [System.IO.Ports.SerialPort]::new($port, 115200, 'None', 8, 'One')
  $serial.WriteTimeout = 250
  try {
    $serial.Open()
    $response = ''
    $until = [DateTime]::UtcNow.AddMilliseconds(1400)
    while ([DateTime]::UtcNow -lt $until) {
      $serial.WriteLine("SPT_USB_PAIR_V1 $Nonce")
      Start-Sleep -Milliseconds 250
      $response += $serial.ReadExisting()
      $proofs = [regex]::Matches($response, '(?m)^SPT_USB_PAIR_V1 [A-Za-z0-9_-]{1,64} [a-f0-9]{64}\r?$')
      foreach ($proof in $proofs) { Write-Output "$port $($proof.Value)" }
      if ($proofs.Count) { break }
      if ($response.Length -gt 4096) { $response = $response.Substring($response.Length - 128) }
    }
  }
  catch [System.IO.IOException], [System.UnauthorizedAccessException], [System.InvalidOperationException], [System.TimeoutException] {
    # A port can disappear or be in use by another program.
  }
  finally { $serial.Dispose() }
}
