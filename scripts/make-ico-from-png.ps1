param(
  [string]$SourcePng = "C:\Users\Chris\.gemini\antigravity\scratch\hoyoplay-unified\assets\auroraplay-icon-2k.png",
  [string]$OutPng = "C:\Users\Chris\.gemini\antigravity\scratch\hoyoplay-unified\assets\auroraplay-icon.png",
  [string]$OutIco = "C:\Users\Chris\.gemini\antigravity\scratch\hoyoplay-unified\assets\auroraplay-icon.ico"
)

Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile($SourcePng)

# Slight inset crop (4%) removes any tiny corner AI badge while keeping full artwork centered
$cropX = [int]($src.Width * 0.04)
$cropY = [int]($src.Height * 0.04)
$cropW = [int]($src.Width * 0.92)
$cropH = [int]($src.Height * 0.92)

function Make-RoundedIcon([System.Drawing.Bitmap]$source, [int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $r = [float]($size * 0.22)
  $d = $r * 2
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0, 0, $d, $d, 180, 90)
  $path.AddArc($size - $d, 0, $d, $d, 270, 90)
  $path.AddArc($size - $d, $size - $d, $d, $d, 0, 90)
  $path.AddArc(0, $size - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $g.SetClip($path)

  $destRect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
  $srcRect = New-Object System.Drawing.Rectangle($cropX, $cropY, $cropW, $cropH)
  $g.DrawImage($source, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)

  $path.Dispose()
  $g.Dispose()
  return $bmp
}

$bmp256 = Make-RoundedIcon $src 256
$bmp256.Save($OutPng, [System.Drawing.Imaging.ImageFormat]::Png)

$sizes = @(256, 64, 32, 16)
$pngBytesList = @()
foreach ($sz in $sizes) {
  $b = if ($sz -eq 256) { $bmp256 } else { Make-RoundedIcon $src $sz }
  $ms = New-Object System.IO.MemoryStream
  $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngBytesList += ,($ms.ToArray())
  $ms.Dispose()
  if ($sz -ne 256) { $b.Dispose() }
}
$bmp256.Dispose()
$src.Dispose()

$icoMs = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($icoMs)
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$sizes.Count)

$offset = 6 + (16 * $sizes.Count)
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]
  $bytes = $pngBytesList[$i]
  $dim = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
  $bw.Write($dim)
  $bw.Write($dim)
  $bw.Write([byte]0)
  $bw.Write([byte]0)
  $bw.Write([uint16]1)
  $bw.Write([uint16]32)
  $bw.Write([uint32]$bytes.Length)
  $bw.Write([uint32]$offset)
  $offset += $bytes.Length
}
foreach ($bytes in $pngBytesList) {
  $bw.Write($bytes)
}
$bw.Flush()
[System.IO.File]::WriteAllBytes($OutIco, $icoMs.ToArray())
$bw.Dispose()
$icoMs.Dispose()
Write-Output "Updated $OutPng and $OutIco"
