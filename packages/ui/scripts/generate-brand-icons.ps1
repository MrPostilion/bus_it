# Generates derived icon PNGs (192, 512) from the official logo into an app's public/brand folder.
# The source PNG is only read, never modified. Uses System.Drawing (Windows); no npm dependency.
# Usage: powershell -File generate-brand-icons.ps1 -Source docs/brand/bus-it-logo.png -OutDir apps/<app>/public/brand
# NOTE: the logo is a raster on black with a glow; a flat SVG is needed for crisp favicons and print (ADR 0018).
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [Parameter(Mandatory = $true)][string]$OutDir
)
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile((Resolve-Path $Source))
New-Item -ItemType Directory -Force $OutDir | Out-Null
foreach ($size in 192, 512) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::Black)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $scale = [Math]::Min($size / $src.Width, $size / $src.Height)
  $w = [int]($src.Width * $scale)
  $h = [int]($src.Height * $scale)
  $g.DrawImage($src, [int](($size - $w) / 2), [int](($size - $h) / 2), $w, $h)
  $out = Join-Path (Resolve-Path $OutDir) "icon-$size.png"
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
$src.Dispose()
