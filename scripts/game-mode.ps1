param(
  [ValidateSet('status', 'enable', 'disable')]
  [string]$Action = 'status',
  [string]$BackupFile,
  [string]$ResultFile
)

$ErrorActionPreference = 'Stop'

function Write-Result($obj) {
  $json = $obj | ConvertTo-Json -Depth 10 -Compress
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

$HIVES = @{
  HKCU = [Microsoft.Win32.Registry]::CurrentUser
  HKLM = [Microsoft.Win32.Registry]::LocalMachine
}

$PLAN_HIGH = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
$PLAN_ULTIMATE = 'e9a42b02-d5df-448d-aa00-03f14749eb61'
$TASK_GAMES = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile\Tasks\Games'
$SYS_PROFILE = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'

function Split-RegPath([string]$path) {
  if ($path -match '^(HKCU|HKLM):\\(.+)$') {
    return @{ hive = $Matches[1]; sub = $Matches[2] }
  }
  throw ('Unsupported registry path: ' + $path)
}

function Get-Tweaks {
  return @(
    @{ id = 'auto-game-mode'; label = 'Windows Game Mode'; group = 'Windows gaming'; desc = 'Turns Windows Game Mode on so Windows prioritises games and quiets background activity.'; scope = 'user'; path = 'HKCU:\Software\Microsoft\GameBar'; name = 'AutoGameModeEnabled'; kind = 'DWord'; value = 1 },
    @{ id = 'allow-game-mode'; label = 'Allow Game Mode'; group = 'Windows gaming'; desc = 'Allows Windows to turn Game Mode on automatically for games.'; scope = 'user'; path = 'HKCU:\Software\Microsoft\GameBar'; name = 'AllowAutoGameMode'; kind = 'DWord'; value = 1 },
    @{ id = 'game-bar-startup'; label = 'Game Bar startup panel'; group = 'Windows gaming'; desc = 'Stops the Xbox Game Bar welcome panel from popping up.'; scope = 'user'; path = 'HKCU:\Software\Microsoft\GameBar'; name = 'ShowStartupPanel'; kind = 'DWord'; value = 0 },
    @{ id = 'game-dvr'; label = 'Background game recording'; group = 'Capture off'; desc = 'Disables Game DVR background recording that uses CPU, GPU and disk while playing.'; scope = 'user'; path = 'HKCU:\System\GameConfigStore'; name = 'GameDVR_Enabled'; kind = 'DWord'; value = 0 },
    @{ id = 'app-capture'; label = 'Game capture'; group = 'Capture off'; desc = 'Turns off Game DVR capture of game clips.'; scope = 'user'; path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR'; name = 'AppCaptureEnabled'; kind = 'DWord'; value = 0 },
    @{ id = 'historical-capture'; label = 'Background recording history'; group = 'Capture off'; desc = 'Stops Windows keeping a rolling recording history in the background.'; scope = 'user'; path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR'; name = 'HistoricalCaptureEnabled'; kind = 'DWord'; value = 0 },
    @{ id = 'network-throttling'; label = 'Network throttling'; group = 'CPU & memory priority'; desc = 'Disables Windows network throttling for multimedia and games.'; scope = 'system'; path = $SYS_PROFILE; name = 'NetworkThrottlingIndex'; kind = 'DWord'; value = -1 },
    @{ id = 'system-responsiveness'; label = 'Multimedia CPU reserve'; group = 'CPU & memory priority'; desc = 'Gives games the full CPU instead of reserving a slice for background multimedia.'; scope = 'system'; path = $SYS_PROFILE; name = 'SystemResponsiveness'; kind = 'DWord'; value = 0 },
    @{ id = 'games-gpu-priority'; label = 'Games GPU priority'; group = 'CPU & memory priority'; desc = 'Raises the GPU scheduling priority for games to maximum.'; scope = 'system'; path = $TASK_GAMES; name = 'GPU Priority'; kind = 'DWord'; value = 8 },
    @{ id = 'games-priority'; label = 'Games CPU priority'; group = 'CPU & memory priority'; desc = 'Raises the CPU priority for games to High.'; scope = 'system'; path = $TASK_GAMES; name = 'Priority'; kind = 'DWord'; value = 6 },
    @{ id = 'games-scheduling'; label = 'Games scheduling category'; group = 'CPU & memory priority'; desc = 'Puts games in the High scheduling category for the MMCSS scheduler.'; scope = 'system'; path = $TASK_GAMES; name = 'Scheduling Category'; kind = 'String'; value = 'High' },
    @{ id = 'games-sfio'; label = 'Games SFIO priority'; group = 'CPU & memory priority'; desc = 'Puts game storage I/O in the High priority queue.'; scope = 'system'; path = $TASK_GAMES; name = 'SFIO Priority'; kind = 'String'; value = 'High' },
    @{ id = 'games-clock-rate'; label = 'Games clock rate'; group = 'CPU & memory priority'; desc = 'Allows the MMCSS scheduler its full clock rate for games.'; scope = 'system'; path = $TASK_GAMES; name = 'Clock Rate'; kind = 'DWord'; value = 10000 },
    @{ id = 'games-affinity'; label = 'Games CPU affinity'; group = 'CPU & memory priority'; desc = 'Lets Windows choose the best CPU cores for games.'; scope = 'system'; path = $TASK_GAMES; name = 'Affinity'; kind = 'DWord'; value = 0 },
    @{ id = 'games-background'; label = 'Games background only'; group = 'CPU & memory priority'; desc = 'Marks the Games task as a foreground workload.'; scope = 'system'; path = $TASK_GAMES; name = 'Background Only'; kind = 'String'; value = 'False' },
    @{ id = 'hags'; label = 'Hardware-accelerated GPU scheduling'; group = 'Graphics & input'; desc = 'Turns on hardware GPU scheduling to reduce latency. A restart may be needed to take effect.'; scope = 'system'; path = 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers'; name = 'HwSchMode'; kind = 'DWord'; value = 2 },
    @{ id = 'priority-separation'; label = 'Foreground CPU scheduling'; group = 'Graphics & input'; desc = 'Gives foreground games longer, more stable CPU time slices.'; scope = 'system'; path = 'HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl'; name = 'Win32PrioritySeparation'; kind = 'DWord'; value = 38 },
    @{ id = 'power-throttling'; label = 'Power throttling'; group = 'Graphics & input'; desc = 'Stops Windows throttling background and packaged app CPU power.'; scope = 'system'; path = 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling'; name = 'PowerThrottlingOff'; kind = 'DWord'; value = 1 },
    @{ id = 'mouse-speed'; label = 'Enhance pointer precision'; group = 'Graphics & input'; desc = 'Turns off mouse acceleration for consistent aim.'; scope = 'user'; path = 'HKCU:\Control Panel\Mouse'; name = 'MouseSpeed'; kind = 'String'; value = '0' },
    @{ id = 'mouse-threshold-1'; label = 'Mouse acceleration threshold 1'; group = 'Graphics & input'; desc = 'Clears the first mouse acceleration threshold.'; scope = 'user'; path = 'HKCU:\Control Panel\Mouse'; name = 'MouseThreshold1'; kind = 'String'; value = '0' },
    @{ id = 'mouse-threshold-2'; label = 'Mouse acceleration threshold 2'; group = 'Graphics & input'; desc = 'Clears the second mouse acceleration threshold.'; scope = 'user'; path = 'HKCU:\Control Panel\Mouse'; name = 'MouseThreshold2'; kind = 'String'; value = '0' }
  )
}

function Read-RegValue($t) {
  $parts = Split-RegPath $t.path
  $root = $HIVES[$parts.hive]
  $keyExisted = $false
  $existed = $false
  $kind = 'None'
  $value = $null
  $key = $null
  try {
    $key = $root.OpenSubKey($parts.sub, $false)
    if ($key) {
      $keyExisted = $true
      $names = @($key.GetValueNames())
      if ($names -contains $t.name) {
        $existed = $true
        $kind = $key.GetValueKind($t.name).ToString()
        $raw = $key.GetValue($t.name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($kind -eq 'DWord') { $value = [int]$raw }
        elseif ($kind -eq 'QWord') { $value = [int64]$raw }
        elseif ($kind -eq 'Binary') { $value = [Convert]::ToBase64String([byte[]]$raw) }
        elseif ($kind -eq 'MultiString') { $value = @([string[]]$raw) }
        else { $value = [string]$raw }
      }
      $key.Close()
    }
  } catch { }
  return @{ keyExisted = $keyExisted; existed = $existed; kind = $kind; value = $value }
}

function Get-RegValueKindEnum([string]$name) {
  switch ($name) {
    'DWord' { return [Microsoft.Win32.RegistryValueKind]::DWord }
    'QWord' { return [Microsoft.Win32.RegistryValueKind]::QWord }
    'String' { return [Microsoft.Win32.RegistryValueKind]::String }
    'ExpandString' { return [Microsoft.Win32.RegistryValueKind]::ExpandString }
    'Binary' { return [Microsoft.Win32.RegistryValueKind]::Binary }
    'MultiString' { return [Microsoft.Win32.RegistryValueKind]::MultiString }
    default { return [Microsoft.Win32.RegistryValueKind]::String }
  }
}

function Convert-StoredValue($kind, $value) {
  switch ($kind) {
    'DWord' { return [int]$value }
    'QWord' { return [int64]$value }
    'Binary' { return [Convert]::FromBase64String([string]$value) }
    'MultiString' {
      if ($value -is [System.Array]) { return [string[]]$value }
      return @([string]$value)
    }
    default { return [string]$value }
  }
}

function Set-Tweak($t) {
  $parts = Split-RegPath $t.path
  $root = $HIVES[$parts.hive]
  $key = $root.CreateSubKey($parts.sub)
  try {
    if ($t.kind -eq 'DWord') {
      $key.SetValue($t.name, [int]$t.value, [Microsoft.Win32.RegistryValueKind]::DWord)
    } else {
      $key.SetValue($t.name, [string]$t.value, [Microsoft.Win32.RegistryValueKind]::String)
    }
  } finally {
    if ($key) { $key.Close() }
  }
}

function Get-PowerPlans {
  $map = @{}
  $out = & powercfg.exe /list 2>$null
  foreach ($line in @($out)) {
    $m = [regex]::Match([string]$line, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s+\((.*?)\)')
    if ($m.Success) { $map[$m.Groups[1].Value.ToLowerInvariant()] = $m.Groups[2].Value }
  }
  return $map
}

function Get-ActivePlanGuid {
  $out = & powercfg.exe /getactivescheme 2>$null
  foreach ($line in @($out)) {
    $m = [regex]::Match([string]$line, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})')
    if ($m.Success) { return $m.Groups[1].Value.ToLowerInvariant() }
  }
  return $null
}

function Capture-Backup {
  $tweaks = Get-Tweaks
  $entries = @()
  foreach ($t in $tweaks) {
    $cur = Read-RegValue $t
    $entries += @{
      id = $t.id
      path = $t.path
      name = $t.name
      keyExisted = $cur.keyExisted
      existed = $cur.existed
      kind = $cur.kind
      value = $cur.value
    }
  }
  $active = Get-ActivePlanGuid
  $plans = Get-PowerPlans
  $planName = ''
  if ($active -and $plans.ContainsKey($active)) { $planName = $plans[$active] }
  return @{
    version = 1
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    powerPlan = @{ guid = $active; name = $planName }
    createdPlan = $null
    entries = @($entries)
  }
}

function Restore-Backup($backup) {
  $errors = @()
  foreach ($e in @($backup.entries)) {
    try {
      $parts = Split-RegPath ([string]$e.path)
      $root = $HIVES[$parts.hive]
      if ($e.existed) {
        $key = $root.CreateSubKey($parts.sub)
        try {
          $kindEnum = Get-RegValueKindEnum ([string]$e.kind)
          $val = Convert-StoredValue ([string]$e.kind) $e.value
          $key.SetValue([string]$e.name, $val, $kindEnum)
        } finally {
          if ($key) { $key.Close() }
        }
      } else {
        $key = $null
        try {
          $key = $root.OpenSubKey($parts.sub, $true)
          if ($key) {
            $names = @($key.GetValueNames())
            if ($names -contains [string]$e.name) { $key.DeleteValue([string]$e.name, $false) }
            $key.Close()
            $key = $null
          }
        } catch {
          $errors += ([string]$e.name + ': ' + $_.Exception.Message)
        } finally {
          if ($key) { $key.Close() }
        }
        if (-not $e.keyExisted) {
          try { $root.DeleteSubKey($parts.sub, $false) } catch { }
        }
      }
    } catch {
      $errors += ([string]$e.name + ': ' + $_.Exception.Message)
    }
  }
  if ($backup.powerPlan -and $backup.powerPlan.guid) {
    & powercfg.exe /setactive ([string]$backup.powerPlan.guid) 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { $errors += 'Could not restore the previous power plan.' }
  }
  if ($backup.createdPlan) {
    try { & powercfg.exe /delete ([string]$backup.createdPlan) 2>$null | Out-Null } catch { }
  }
  return $errors
}

function Read-Backup {
  if (-not $BackupFile -or -not (Test-Path -LiteralPath $BackupFile)) { return $null }
  try {
    $raw = [System.IO.File]::ReadAllText($BackupFile, [System.Text.Encoding]::UTF8)
    $obj = $raw | ConvertFrom-Json
    return $obj
  } catch { return $null }
}

try {
  $tweaks = Get-Tweaks

  if ($Action -eq 'status') {
    $backup = Read-Backup
    $active = Get-ActivePlanGuid
    $plans = Get-PowerPlans
    $activeName = ''
    if ($active -and $plans.ContainsKey($active)) { $activeName = $plans[$active] }
    $tw = @()
    foreach ($t in $tweaks) {
      $cur = Read-RegValue $t
      $matchesTarget = $false
      if ($cur.existed) {
        if ($t.kind -eq 'DWord') { $matchesTarget = ([int]$cur.value -eq [int]$t.value) }
        else { $matchesTarget = ([string]$cur.value -eq [string]$t.value) }
      }
      $tw += @{
        id = $t.id
        label = $t.label
        group = $t.group
        desc = $t.desc
        scope = $t.scope
        path = $t.path
        name = $t.name
        kind = $t.kind
        target = $t.value
        current = $cur.value
        existed = $cur.existed
        matches = $matchesTarget
      }
    }
    Write-Result @{
      ok = $true
      enabled = ($null -ne $backup)
      appliedAt = $(if ($backup) { [string]$backup.createdAt } else { $null })
      hasBackup = ($null -ne $backup)
      admin = (Test-Admin)
      powerPlan = @{ guid = $active; name = $activeName }
      backupPowerPlan = $(if ($backup) { $backup.powerPlan } else { $null })
      tweaks = @($tw)
    }
    exit 0
  }

  if (-not (Test-Admin)) {
    Write-Result @{ ok = $false; needsElevation = $true; error = 'Administrator permission is required to switch Game Mode.' }
    exit 0
  }

  if ($Action -eq 'enable') {
    if (-not $BackupFile) {
      Write-Result @{ ok = $false; error = 'No Game Mode backup path was configured.' }
      exit 0
    }
    if (Test-Path -LiteralPath $BackupFile) {
      Write-Result @{ ok = $true; enabled = $true; alreadyEnabled = $true }
      exit 0
    }
    $dir = Split-Path -Parent $BackupFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }

    $backup = Capture-Backup
    $plans = Get-PowerPlans
    $targetPlan = $null
    $targetPlanName = ''
    if ($plans.ContainsKey($PLAN_ULTIMATE)) {
      $targetPlan = $PLAN_ULTIMATE
      $targetPlanName = $plans[$PLAN_ULTIMATE]
    } elseif ($plans.ContainsKey($PLAN_HIGH)) {
      $targetPlan = $PLAN_HIGH
      $targetPlanName = $plans[$PLAN_HIGH]
    } else {
      $dup = & powercfg.exe /duplicatescheme $PLAN_HIGH 2>$null
      $m = [regex]::Match(([string]($dup -join ' ')), '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})')
      if ($m.Success) {
        $targetPlan = $m.Groups[1].Value.ToLowerInvariant()
        $targetPlanName = 'High performance'
        $backup.createdPlan = $targetPlan
      }
    }

    $json = $backup | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($BackupFile, $json, (New-Object System.Text.UTF8Encoding($false)))

    try {
      if (-not $targetPlan) { throw 'No High performance power plan is available on this PC.' }
      foreach ($t in $tweaks) { Set-Tweak $t }
      & powercfg.exe /setactive $targetPlan 2>$null | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Windows rejected the High performance power plan.' }

      $failed = @()
      foreach ($t in $tweaks) {
        $cur = Read-RegValue $t
        $isOk = $false
        if ($cur.existed) {
          if ($t.kind -eq 'DWord') { $isOk = ([int]$cur.value -eq [int]$t.value) }
          else { $isOk = ([string]$cur.value -eq [string]$t.value) }
        }
        if (-not $isOk) { $failed += $t.label }
      }
      $activeNow = Get-ActivePlanGuid
      if ($activeNow -ne $targetPlan) { $failed += 'Power plan' }
      if ($failed.Count -gt 0) { throw ('Windows did not keep these changes: ' + ($failed -join ', ')) }

      Write-Result @{
        ok = $true
        enabled = $true
        appliedAt = $backup.createdAt
        powerPlan = @{ guid = $targetPlan; name = $targetPlanName }
        previousPlan = $backup.powerPlan
        changed = $tweaks.Count + 1
      }
      exit 0
    } catch {
      $msg = $_.Exception.Message
      $restoreErrors = @()
      try { $restoreErrors = Restore-Backup $backup } catch { $restoreErrors = @($_.Exception.Message) }
      try { if (Test-Path -LiteralPath $BackupFile) { Remove-Item -LiteralPath $BackupFile -Force } } catch { }
      $extra = ''
      if (@($restoreErrors).Count -gt 0) { $extra = ' Rollback issue: ' + ((@($restoreErrors)) -join '; ') }
      Write-Result @{ ok = $false; enabled = $false; error = ($msg + $extra) }
      exit 0
    }
  }

  if ($Action -eq 'disable') {
    $backup = Read-Backup
    if ($null -eq $backup) {
      Write-Result @{ ok = $true; enabled = $false; note = 'There was no saved Game Mode backup; nothing to restore.' }
      exit 0
    }
    $errors = @(Restore-Backup $backup)
    if ($errors.Count -gt 0) {
      Write-Result @{ ok = $false; enabled = $true; error = ('Some settings could not be restored: ' + ($errors -join '; ')); errors = @($errors) }
      exit 0
    }
    try { Remove-Item -LiteralPath $BackupFile -Force } catch { }
    Write-Result @{ ok = $true; enabled = $false; restored = @($backup.entries).Count }
    exit 0
  }
} catch {
  Write-Result @{ ok = $false; error = $_.Exception.Message }
}
