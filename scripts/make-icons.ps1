# Generates the Rigolume app icon (256px) and tray icon (32px).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$assets = Join-Path $root 'assets'
New-Item -ItemType Directory -Force -Path $assets | Out-Null

function New-RoundedRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

function New-RigolumeIcon([int]$size, [string]$outPath, [bool]$tileOnly) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = [float]$size
  $pad = $s * 0.055
  $w = $s - $pad * 2
  $r = $w * 0.24

  $tile = New-RoundedRect $pad $pad $w $w $r
  $b1 = [System.Drawing.Color]::FromArgb(255, 17, 28, 48)
  $b2 = [System.Drawing.Color]::FromArgb(255, 6, 10, 19)
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Object System.Drawing.PointF(0, 0)), (New-Object System.Drawing.PointF($s, $s)), $b1, $b2)
  $g.FillPath($bg, $tile)

  # subtle top sheen
  $sheenRect = New-Object System.Drawing.RectangleF($pad, $pad, $w, ($w * 0.48))
  $sheen = New-Object System.Drawing.Drawing2D.LinearGradientBrush($sheenRect, [System.Drawing.Color]::FromArgb(46, 120, 210, 255), [System.Drawing.Color]::FromArgb(0, 120, 210, 255), 90)
  $g.SetClip($tile)
  $g.FillRectangle($sheen, $sheenRect)
  $g.ResetClip()

  # outer ring
  $ring = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(120, 100, 190, 255)), ([float]($s * 0.018))
  $g.DrawPath($ring, $tile)

  # pulse waveform
  $pts = @(
    @(0.17, 0.54), @(0.31, 0.54), @(0.395, 0.30), @(0.50, 0.74),
    @(0.595, 0.44), @(0.665, 0.54), @(0.83, 0.54)
  )
  $linePts = New-Object 'System.Collections.Generic.List[System.Drawing.PointF]'
  foreach ($pt in $pts) { $linePts.Add((New-Object System.Drawing.PointF(($pt[0] * $s), ($pt[1] * $s)))) }

  $c1 = [System.Drawing.Color]::FromArgb(255, 64, 220, 255)
  $c2 = [System.Drawing.Color]::FromArgb(255, 165, 125, 255)
  # glow pass
  for ($gi = 3; $gi -ge 1; $gi--) {
    $glowPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb($(18 + (3 - $gi) * 14), 90, 180, 255), ([float]($s * (0.085 + $gi * 0.03))))
    $glowPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $glowPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $glowPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLines($glowPen, $linePts.ToArray())
    $glowPen.Dispose()
  }
  $pulsePen = New-Object System.Drawing.Pen($c1, ([float]($s * 0.072)))
  $pulsePen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $pulsePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pulsePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLines($pulsePen, $linePts.ToArray())

  $waveRect = New-Object System.Drawing.RectangleF(($s * 0.2), ($s * 0.24), ($s * 0.6), ($s * 0.56))
  $pulseBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($waveRect, $c1, $c2, 0)
  $pulsePen2 = New-Object System.Drawing.Pen($pulseBrush, ([float]($s * 0.072)))
  $pulsePen2.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $pulsePen2.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pulsePen2.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLines($pulsePen2, $linePts.ToArray())

  # bright peak dot
  $dotR = $s * 0.045
  $dotX = $pts[2][0] * $s
  $dotY = $pts[2][1] * $s
  $g.FillEllipse((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 230, 252, 255))), ($dotX - $dotR), ($dotY - $dotR), ($dotR * 2), ($dotR * 2))

  $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $pulsePen.Dispose(); $pulsePen2.Dispose(); $pulseBrush.Dispose(); $bg.Dispose(); $ring.Dispose(); $sheen.Dispose(); $tile.Dispose()
  $g.Dispose(); $bmp.Dispose()
}

New-RigolumeIcon 256 (Join-Path $assets 'icon.png') $false
New-RigolumeIcon 32 (Join-Path $assets 'tray.png') $false
Get-ChildItem $assets | ForEach-Object { "$($_.Name) $($_.Length) bytes" }
