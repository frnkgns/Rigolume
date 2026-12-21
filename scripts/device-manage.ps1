param(
  [ValidateSet('list', 'remove-bluetooth', 'remove-printer')]
  [string]$Action = 'list',
  [string]$Id,
  [string]$Mac,
  [string]$Name,
  [string]$ResultFile
)

$ErrorActionPreference = 'Stop'

function Write-Result($obj) {
  $json = $obj | ConvertTo-Json -Depth 8 -Compress
  if ($ResultFile) {
    try { [System.IO.File]::WriteAllText($ResultFile, $json, (New-Object System.Text.UTF8Encoding($false))) } catch {}
  }
  [Console]::Out.WriteLine($json)
}

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class RigoBluetooth {
  [StructLayout(LayoutKind.Sequential)]
  public struct BLUETOOTH_ADDRESS { public ulong ullLong; }
  [DllImport("bthprops.cpl", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern uint BluetoothRemoveDevice(ref BLUETOOTH_ADDRESS pAddress);
  public static uint Remove(ulong address) {
    BLUETOOTH_ADDRESS a;
    a.ullLong = address;
    return BluetoothRemoveDevice(ref a);
  }
}
"@

function Get-BluetoothEntities {
  param([string]$MacHex)
  $items = @()
  try {
    $items = @(Get-CimInstance Win32_PNPEntity -Filter "PNPClass='Bluetooth'" -ErrorAction Stop)
  } catch {
    $items = @(Get-CimInstance Win32_PNPEntity -ErrorAction SilentlyContinue | Where-Object { $_.PNPClass -eq 'Bluetooth' })
  }
  $out = @()
  foreach ($d in $items) {
    $pnp = [string]$d.PNPDeviceID
    if (-not $pnp) { continue }
    if ($pnp -notmatch '^(BTHENUM|BTHLE)\\DEV_([0-9A-Fa-f]{12})') { continue }
    $devMac = $Matches[2].ToUpperInvariant()
    if ($MacHex -and $devMac -ne $MacHex) { continue }
    $nm = [string]$d.Name
    if (-not $nm) { $nm = 'Bluetooth device' }
    $out += @{
      id = $pnp
      name = $nm
      mac = $devMac
      present = [bool]$d.Present
      status = [string]$d.Status
    }
  }
  return $out
}

function Get-BluetoothList {
  $list = @(Get-BluetoothEntities -MacHex '')
  $unique = @()
  $seen = @{}
  foreach ($b in $list) {
    $key = $b.mac + '|' + $b.name
    if ($seen.ContainsKey($key)) { continue }
    $seen[$key] = $true
    $unique += $b
  }
  return $unique
}

try {
  if ($Action -eq 'list') {
    Write-Result @{ ok = $true; bluetooth = @(Get-BluetoothList); admin = (Test-Admin) }
    exit 0
  }

  if ($Action -eq 'remove-bluetooth') {
    $hex = ''
    if ($Mac) { $hex = ([string]$Mac -replace '[^0-9A-Fa-f]', '').ToUpperInvariant() }
    if ($hex.Length -ne 12 -and $Id -match 'DEV_([0-9A-Fa-f]{12})') { $hex = $Matches[1].ToUpperInvariant() }
    if ($hex.Length -ne 12) {
      Write-Result @{ ok = $false; error = 'This Bluetooth device has no valid address to unpair.' }
      exit 0
    }

    $admin = Test-Admin
    $addr = [Convert]::ToUInt64($hex, 16)
    $btResult = -1
    $btError = $null
    try {
      $btResult = [int][RigoBluetooth]::Remove([uint64]$addr)
    } catch {
      $btError = $_.Exception.Message
    }

    $targets = @(Get-BluetoothEntities -MacHex $hex)
    $removedEntities = 0
    $pnpErrors = @()

    if ($admin -and $targets.Count -gt 0) {
      $removeCmd = Get-Command Remove-PnpDevice -ErrorAction SilentlyContinue
      if ($removeCmd) {
        foreach ($d in $targets) {
          try {
            Remove-PnpDevice -InstanceId $d.id -Confirm:$false -ErrorAction Stop
            $removedEntities += 1
          } catch {
            $pnpErrors += $_.Exception.Message
          }
        }
      } else {
        foreach ($d in $targets) {
          try {
            $r = & pnputil.exe /remove-device $d.id 2>&1
            if ($LASTEXITCODE -eq 0) { $removedEntities += 1 } else { $pnpErrors += [string]$r }
          } catch {
            $pnpErrors += $_.Exception.Message
          }
        }
      }
    }

    # Clean up the saved pairing key left behind by BLE-only removals.
    if ($admin -and ($btResult -ne 0 -or $pnpErrors.Count -gt 0)) {
      try {
        $keyPath = 'SYSTEM\CurrentControlSet\Services\BTHPORT\Parameters\Devices\' + $hex.ToLowerInvariant()
        $base = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Services\BTHPORT\Parameters\Devices', $true)
        if ($base) {
          $existing = $base.OpenSubKey($hex.ToLowerInvariant())
          if ($existing) { $existing.Close(); $base.DeleteSubKeyTree($hex.ToLowerInvariant(), $false) }
          $base.Close()
        }
      } catch { }
    }

    $remaining = @(Get-BluetoothEntities -MacHex $hex)
    if ($btResult -eq 0 -or ($targets.Count -gt 0 -and $remaining.Count -eq 0)) {
      Write-Result @{
        ok = $true
        mac = $hex
        elevated = $admin
        btResult = $btResult
        removedEntities = $removedEntities
        remaining = $remaining.Count
      }
      exit 0
    }

    if (-not $admin -and ($targets.Count -gt 0 -or $btResult -eq 5)) {
      Write-Result @{
        ok = $false
        needsElevation = $true
        mac = $hex
        btResult = $btResult
        remaining = $remaining.Count
        error = 'Administrator permission is required to unpair this Bluetooth device.'
      }
      exit 0
    }

    $detail = @()
    if ($btResult -ne 0) { $detail += ('BluetoothRemoveDevice returned ' + $btResult) }
    if ($btError) { $detail += $btError }
    foreach ($e in $pnpErrors) { if ($e) { $detail += $e } }
    $msg = 'Windows could not remove this Bluetooth device.'
    if ($btResult -eq 1168 -and $detail.Count -le 1) { $msg = 'This Bluetooth device is no longer paired.' }
    elseif ($detail.Count -gt 0) { $msg = $msg + ' ' + (($detail | Select-Object -First 2) -join ' ') }
    Write-Result @{ ok = $false; mac = $hex; remaining = $remaining.Count; btResult = $btResult; error = $msg }
    exit 0
  }

  if ($Action -eq 'remove-printer') {
    $printerName = [string]$Name
    if (-not $printerName) {
      Write-Result @{ ok = $false; error = 'No printer name was provided.' }
      exit 0
    }
    $found = @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $printerName })
    if ($found.Count -eq 0) {
      Write-Result @{ ok = $false; error = 'That printer is no longer installed.' }
      exit 0
    }
    $admin = Test-Admin
    if (-not $admin) {
      Write-Result @{ ok = $false; needsElevation = $true; error = 'Administrator permission is required to remove a printer.' }
      exit 0
    }
    try {
      Remove-Printer -Name $printerName -Confirm:$false -ErrorAction Stop
    } catch {
      Write-Result @{ ok = $false; error = ('Could not remove the printer: ' + $_.Exception.Message) }
      exit 0
    }
    $still = @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $printerName })
    if ($still.Count -gt 0) {
      Write-Result @{ ok = $false; error = 'The printer is still installed after the removal request.' }
      exit 0
    }
    Write-Result @{ ok = $true; name = $printerName; elevated = $admin }
    exit 0
  }
} catch {
  Write-Result @{ ok = $false; error = $_.Exception.Message }
}
