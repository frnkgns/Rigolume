# Rigolume GPU telemetry helper.
# Streams one compact JSON line every IntervalMs (default ~0.9s; the app asks
# for a slower interval on low-spec PCs) with GPU engine utilization
# and adapter memory usage from Windows performance counters.
param([int]$IntervalMs = 900)
if ($IntervalMs -lt 300) { $IntervalMs = 300 }
$ErrorActionPreference = 'SilentlyContinue'
while ($true) {
  $items = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine
  $engineMap = @{}
  foreach ($it in $items) {
    if ($it.Name -match '^pid_\d+_(.+)$') {
      $key = $Matches[1]
      if (-not $engineMap.ContainsKey($key)) { $engineMap[$key] = 0.0 }
      $val = [double]$it.UtilizationPercentage
      if ($val -lt 0) { $val = 0 }
      $engineMap[$key] += $val
    }
  }
  $util = 0.0
  foreach ($v in $engineMap.Values) { if ($v -gt $util) { $util = $v } }
  if ($util -gt 100) { $util = 100 }

  $mem = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory
  $shared = 0.0
  $dedicated = 0.0
  foreach ($m in $mem) {
    $shared += [double]$m.SharedUsage
    $dedicated += [double]$m.DedicatedUsage
  }

  $out = [ordered]@{
    t              = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    util           = [math]::Round($util, 1)
    sharedBytes    = [double]$shared
    dedicatedBytes = [double]$dedicated
  }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds $IntervalMs
}
