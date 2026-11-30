function Get-SptLocalIPv4 {
    $ipv4 = [Net.Sockets.AddressFamily]::InterNetwork
    foreach ($adapter in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
        if ($adapter.OperationalStatus -ne [Net.NetworkInformation.OperationalStatus]::Up) { continue }
        $network = $adapter.GetIPProperties()
        $hasGateway = [bool]($network.GatewayAddresses | Where-Object {
            $_.Address.AddressFamily -eq $ipv4 -and !$_.Address.Equals([Net.IPAddress]::Any)
        })
        foreach ($unicast in $network.UnicastAddresses) {
            if ($unicast.Address.AddressFamily -eq $ipv4) {
                [pscustomobject]@{
                    Address = $unicast.Address.IPAddressToString
                    Adapter = $adapter.Name
                    HasGateway = $hasGateway
                    IsWireless = $adapter.NetworkInterfaceType -eq [Net.NetworkInformation.NetworkInterfaceType]::Wireless80211
                }
            }
        }
    }
}

function Get-SptWifiConnection {
    $ErrorActionPreference = 'SilentlyContinue'
    $adapter = $null
    foreach ($line in (& netsh.exe wlan show interfaces 2>$null)) {
        if ($line -match '^\s*Name\s*:\s*(.+?)\s*$') {
            $adapter = $Matches[1]
        }
        elseif ($adapter -and $line -match '^\s*SSID\s*:\s*(.+?)\s*$') {
            [pscustomobject]@{ Adapter = $adapter; Ssid = $Matches[1] }
        }
    }
}

function Get-SptLanCandidates {
    param([object[]]$Addresses, [string]$WifiAdapter)

    $usable = @($Addresses | Where-Object { $_.Address -notmatch '^(127\.|169\.254\.)' })
    $candidates = if ($WifiAdapter) {
        $usable | Where-Object Adapter -eq $WifiAdapter
    } else {
        $wireless = @($usable | Where-Object IsWireless)
        if ($wireless.Count) { $wireless }
        else { $usable | Where-Object HasGateway }
    }
    $candidates | Select-Object -ExpandProperty Address -Unique
}
