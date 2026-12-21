# Generates assets/icon.ico (multi-size, 256px PNG frame) from assets/icon.png
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'assets\icon.png'
$dest = Join-Path $root 'assets\icon.ico'
if (-not (Test-Path -LiteralPath $source)) { throw "Missing source icon: $source" }

$src = [System.Drawing.Image]::FromFile($source)
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$frames = @()

try {
  foreach ($size in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($src, 0, 0, $size, $size)
    $g.Dispose()

    if ($size -ge 256) {
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $frames += @{ Size = $size; Data = $ms.ToArray() }
      $ms.Dispose()
    } else {
      # Uncompressed 32-bit DIB + AND mask for maximum compatibility.
      $ms = New-Object System.IO.MemoryStream
      $bw = New-Object System.IO.BinaryWriter($ms)
      $bw.Write([uint32]40)
      $bw.Write([int32]$size)
      $bw.Write([int32]($size * 2))
      $bw.Write([uint16]1)
      $bw.Write([uint16]32)
      $bw.Write([uint32]0)
      $bw.Write([uint32]($size * $size * 4))
      $bw.Write([int32]0)
      $bw.Write([int32]0)
      $bw.Write([uint32]0)
      $bw.Write([uint32]0)
      for ($y = $size - 1; $y -ge 0; $y--) {
        for ($x = 0; $x -lt $size; $x++) {
          $c = $bmp.GetPixel($x, $y)
          $bw.Write([byte]$c.B)
          $bw.Write([byte]$c.G)
          $bw.Write([byte]$c.R)
          $bw.Write([byte]$c.A)
        }
      }
      $maskRow = [int][Math]::Ceiling($size / 32) * 4
      $mask = New-Object byte[] ($maskRow * $size)
      $bw.Write($mask)
      $bw.Flush()
      $frames += @{ Size = $size; Data = $ms.ToArray() }
      $bw.Dispose()
      $ms.Dispose()
    }
    $bmp.Dispose()
  }
} finally {
  $src.Dispose()
}

$out = New-Object System.IO.MemoryStream
$writer = New-Object System.IO.BinaryWriter($out)
$writer.Write([uint16]0)
$writer.Write([uint16]1)
$writer.Write([uint16]$frames.Count)
$offset = 6 + (16 * $frames.Count)
foreach ($frame in $frames) {
  $dim = if ($frame.Size -ge 256) { 0 } else { [byte]$frame.Size }
  $writer.Write([byte]$dim)
  $writer.Write([byte]$dim)
  $writer.Write([byte]0)
  $writer.Write([byte]0)
  $writer.Write([uint16]1)
  $writer.Write([uint16]32)
  $writer.Write([uint32]$frame.Data.Length)
  $writer.Write([uint32]$offset)
  $offset += $frame.Data.Length
}
foreach ($frame in $frames) { $writer.Write($frame.Data) }
$writer.Flush()
[System.IO.File]::WriteAllBytes($dest, $out.ToArray())
$writer.Dispose()
$out.Dispose()
Write-Output "Generated $dest ($((Get-Item $dest).Length) bytes, $($frames.Count) sizes)"
