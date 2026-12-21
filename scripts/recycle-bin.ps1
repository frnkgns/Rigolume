param(
  [ValidateSet('info', 'empty')]
  [string]$Action = 'info',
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

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class RigoRecycle {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern int SHEmptyRecycleBin(IntPtr hwnd, string pszRootPath, uint dwFlags);
}
"@

function Get-BinInfo {
  $items = 0
  $bytes = 0
  try {
    $shell = New-Object -ComObject Shell.Application
    $bin = $shell.Namespace(0xA)
    if ($bin) {
      foreach ($it in @($bin.Items())) {
        $items += 1
        try {
          $sz = $it.Size
          if ($null -ne $sz) { $bytes += [int64]$sz }
        } catch { }
      }
    }
  } catch { }
  return @{ items = $items; bytes = $bytes }
}

try {
  if ($Action -eq 'info') {
    $info = Get-BinInfo
    Write-Result @{ ok = $true; items = $info.items; bytes = $info.bytes }
    exit 0
  }

  if ($Action -eq 'empty') {
    $before = Get-BinInfo
    $hr = [RigoRecycle]::SHEmptyRecycleBin([IntPtr]::Zero, $null, 7) # NOCONFIRMATION | NOPROGRESSUI | NOSOUND
    $after = Get-BinInfo
    $ok = ($hr -eq 0)
    $err = $null
    if (-not $ok) { $err = ('Windows could not empty the Recycle Bin (0x{0:X8}).' -f $hr) }
    Write-Result @{
      ok = $ok
      hresult = $hr
      error = $err
      beforeItems = $before.items
      beforeBytes = $before.bytes
      afterItems = $after.items
      afterBytes = $after.bytes
      itemsRemoved = [Math]::Max(0, $before.items - $after.items)
      bytesFreed = [Math]::Max(0, $before.bytes - $after.bytes)
    }
    exit 0
  }
} catch {
  Write-Result @{ ok = $false; error = $_.Exception.Message }
}
