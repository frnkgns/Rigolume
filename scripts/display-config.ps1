param(
  [ValidateSet('list', 'apply')]
  [string]$Action = 'list',
  [string]$ConfigFile,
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
public static class RigoDisplay {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct POINTL { public int x; public int y; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields;
    public POINTL dmPosition; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Ansi)]
  public static extern bool EnumDisplayDevices(string lpDevice, uint iDevNum, ref DISPLAY_DEVICE lpDisplayDevice, uint dwFlags);
  [DllImport("user32.dll", CharSet = CharSet.Ansi)]
  public static extern bool EnumDisplaySettings(string deviceName, int modeNum, ref DEVMODE devMode);
  [DllImport("user32.dll", CharSet = CharSet.Ansi, EntryPoint = "ChangeDisplaySettingsExA")]
  public static extern int ChangeDisplaySettingsEx(string deviceName, ref DEVMODE devMode, IntPtr hwnd, uint flags, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Ansi, EntryPoint = "ChangeDisplaySettingsExA")]
  public static extern int ChangeDisplaySettingsEx(string deviceName, IntPtr devMode, IntPtr hwnd, uint flags, IntPtr lParam);

  public static string[] ListActive() {
    var list = new System.Collections.Generic.List<string>();
    int sizeDd = Marshal.SizeOf(typeof(DISPLAY_DEVICE));
    int sizeDm = Marshal.SizeOf(typeof(DEVMODE));
    for (uint i = 0; i < 32; i++) {
      DISPLAY_DEVICE dd = new DISPLAY_DEVICE();
      dd.cb = sizeDd;
      if (!EnumDisplayDevices(null, i, ref dd, 0)) break;
      if ((dd.StateFlags & 0x1) == 0) continue; // not attached to desktop
      DEVMODE dm = new DEVMODE();
      dm.dmSize = (short)sizeDm;
      if (!EnumDisplaySettings(dd.DeviceName, -1, ref dm)) continue;
      string primary = ((dd.StateFlags & 0x4) != 0) ? "1" : "0";
      list.Add(string.Join("\t", new string[] {
        dd.DeviceName ?? "",
        (dd.DeviceString ?? "").Replace("\t", " "),
        primary,
        dm.dmPosition.x.ToString(),
        dm.dmPosition.y.ToString(),
        dm.dmPelsWidth.ToString(),
        dm.dmPelsHeight.ToString(),
        dm.dmDisplayOrientation.ToString(),
        dm.dmDisplayFrequency.ToString(),
        dm.dmBitsPerPel.ToString()
      }));
    }
    return list.ToArray();
  }

  public static int[] ApplyLayout(string[] devices, int[] xs, int[] ys, int[] primary) {
    int n = devices.Length;
    int[] result = new int[n + 1];
    DEVMODE[] modes = new DEVMODE[n];
    int sizeDm = Marshal.SizeOf(typeof(DEVMODE));

    // Validate every display can be read before staging anything.
    for (int i = 0; i < n; i++) {
      DEVMODE dm = new DEVMODE();
      dm.dmSize = (short)sizeDm;
      if (!EnumDisplaySettings(devices[i], -1, ref dm)) { result[i] = -100; continue; }
      modes[i] = dm;
    }
    for (int i = 0; i < n; i++) { if (result[i] == -100) return result; }

    // Stage all changes first, then commit with a single final call.
    for (int i = 0; i < n; i++) {
      DEVMODE dm = modes[i];
      dm.dmPosition.x = xs[i];
      dm.dmPosition.y = ys[i];
      dm.dmFields |= 0x20 | 0x80000 | 0x100000; // DM_POSITION | DM_PELSWIDTH | DM_PELSHEIGHT
      uint flags = 0x1 | 0x10000000; // CDS_UPDATEREGISTRY | CDS_NORESET
      if (primary[i] == 1) flags |= 0x10; // CDS_SET_PRIMARY
      result[i] = ChangeDisplaySettingsEx(devices[i], ref dm, IntPtr.Zero, flags, IntPtr.Zero);
    }
    result[n] = ChangeDisplaySettingsEx(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
    return result;
  }
}
"@

function Code-Text([int]$code) {
  switch ($code) {
    0 { return 'Success' }
    1 { return 'The display change must be restarted' }
    -1 { return 'Display change failed' }
    -2 { return 'The graphics mode is not supported' }
    -3 { return 'The display driver could not be updated' }
    -4 { return 'Invalid display flags' }
    -5 { return 'Invalid display parameters' }
    -6 { return 'The display is part of a dual-view setup' }
    -100 { return 'Could not read the current display mode' }
    default { return ('Windows error code ' + $code) }
  }
}

try {
  if ($Action -eq 'list') {
    $rows = [RigoDisplay]::ListActive()
    $out = @()
    foreach ($row in $rows) {
      $p = $row -split "`t"
      if ($p.Length -lt 10) { continue }
      $out += @{
        device = $p[0]
        description = $p[1]
        primary = ($p[2] -eq '1')
        x = [int]$p[3]
        y = [int]$p[4]
        width = [int]$p[5]
        height = [int]$p[6]
        orientation = [int]$p[7]
        refresh = [int]$p[8]
        bitsPerPixel = [int]$p[9]
      }
    }
    Write-Result @{ ok = $true; displays = @($out) }
    exit 0
  }

  if ($Action -eq 'apply') {
    if (-not $ConfigFile -or -not (Test-Path -LiteralPath $ConfigFile)) {
      Write-Result @{ ok = $false; error = 'No layout configuration was provided.' }
      exit 0
    }
    $parsed = Get-Content -LiteralPath $ConfigFile -Raw -Encoding UTF8 | ConvertFrom-Json
    # ConvertFrom-Json emits a JSON array as a single Object[] value, so wrapping
    # it with @() would nest the whole layout inside one element. Flatten it.
    $cfg = @()
    if ($null -ne $parsed) {
      if ($parsed -is [System.Array]) { $cfg = $parsed } else { $cfg = @($parsed) }
    }
    if ($cfg.Count -eq 0) {
      Write-Result @{ ok = $false; error = 'The layout configuration is empty.' }
      exit 0
    }
    $devices = New-Object System.Collections.Generic.List[string]
    $xs = New-Object System.Collections.Generic.List[int]
    $ys = New-Object System.Collections.Generic.List[int]
    $prim = New-Object System.Collections.Generic.List[int]
    $meta = @()
    foreach ($c in $cfg) {
      $devices.Add([string]$c.device)
      $xs.Add([int]$c.x)
      $ys.Add([int]$c.y)
      $isP = 0
      if ($c.primary) { $isP = 1 }
      $prim.Add($isP)
      $meta += @{ device = [string]$c.device; x = [int]$c.x; y = [int]$c.y; primary = [bool]$c.primary }
    }
    $codes = [RigoDisplay]::ApplyLayout($devices.ToArray(), $xs.ToArray(), $ys.ToArray(), $prim.ToArray())
    $results = @()
    for ($i = 0; $i -lt $meta.Count; $i++) {
      $code = [int]$codes[$i]
      $results += @{
        device = $meta[$i].device
        x = $meta[$i].x
        y = $meta[$i].y
        primary = $meta[$i].primary
        code = $code
        message = (Code-Text $code)
      }
    }
    $final = [int]$codes[$meta.Count]
    $ok = $true
    $errorMsg = $null
    foreach ($r in $results) {
      if ($r.code -ne 0) { $ok = $false; if (-not $errorMsg) { $errorMsg = $r.message } }
    }
    if ($ok -and $final -ne 0) { $ok = $false; $errorMsg = (Code-Text $final) }
    Write-Result @{ ok = $ok; results = @($results); finalCode = $final; error = $errorMsg }
    exit 0
  }
} catch {
  Write-Result @{ ok = $false; error = $_.Exception.Message }
}
