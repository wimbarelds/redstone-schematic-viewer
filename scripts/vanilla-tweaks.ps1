param(
  [Parameter(Mandatory = $true)]
  [string]$ZipPath
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Drawing

$zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
try {
  $blockstates = @{}
  $models = @{}
  $images = New-Object System.Collections.Generic.List[object]

  foreach ($entry in $zip.Entries) {
    $name = $entry.FullName
    if ($name -like "assets/minecraft/blockstates/*.json") {
      $id = [System.IO.Path]::GetFileNameWithoutExtension($name)
      $sr = New-Object System.IO.StreamReader($entry.Open())
      $blockstates[$id] = ($sr.ReadToEnd() | ConvertFrom-Json)
      $sr.Close()
    } elseif ($name -like "assets/minecraft/models/*.json") {
      $id = $name.Substring("assets/minecraft/models/".Length)
      $id = $id.Substring(0, $id.Length - 5)
      $sr = New-Object System.IO.StreamReader($entry.Open())
      $models[$id] = ($sr.ReadToEnd() | ConvertFrom-Json)
      $sr.Close()
    } elseif ($name -match "^assets/minecraft/textures/(block|item)/.+\.png$") {
      $id = $name.Substring("assets/minecraft/textures/".Length)
      $id = $id.Substring(0, $id.Length - 4)
      $ms = New-Object System.IO.MemoryStream
      $s = $entry.Open()
      $s.CopyTo($ms)
      $s.Close()
      $ms.Position = 0
      $bmp = New-Object System.Drawing.Bitmap($ms)
      # Animated textures are vertical frame strips; keep only the first frame.
      $frameHeight = if ($bmp.Height -gt $bmp.Width -and ($bmp.Height % $bmp.Width -eq 0)) { $bmp.Width } else { $bmp.Height }
      $images.Add([pscustomobject]@{
        Id = $id
        Bitmap = $bmp
        Stream = $ms
        Width = $bmp.Width
        Height = $frameHeight
      })
    }
  }

  # Sort tallest-first for simple shelf packing.
  $sorted = $images | Sort-Object @{Expression = { $_.Height }; Descending = $true}, @{Expression = { $_.Width }; Descending = $true}
  $atlasWidth = 512
  $x = 0
  $y = 0
  $rowHeight = 0
  $placements = New-Object System.Collections.Generic.List[object]

  foreach ($img in $sorted) {
    if ($x + $img.Width -gt $atlasWidth) {
      $x = 0
      $y += $rowHeight
      $rowHeight = 0
    }
    $placements.Add([pscustomobject]@{
      Id = $img.Id
      Bitmap = $img.Bitmap
      X = $x
      Y = $y
      W = $img.Width
      H = $img.Height
    })
    $x += $img.Width
    if ($img.Height -gt $rowHeight) { $rowHeight = $img.Height }
  }
  $atlasHeight = [Math]::Max(16, $y + $rowHeight)

  $atlas = New-Object System.Drawing.Bitmap($atlasWidth, $atlasHeight, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($atlas)
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor

  $uvMap = @{}
  foreach ($p in $placements) {
    $srcRect = New-Object System.Drawing.Rectangle(0, 0, $p.W, $p.H)
    $dstRect = New-Object System.Drawing.Rectangle($p.X, $p.Y, $p.W, $p.H)
    $g.DrawImage($p.Bitmap, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
    $uvMap[$p.Id] = @($p.X, $p.Y, $p.W, $p.H)
  }
  $g.Dispose()

  New-Item -ItemType Directory -Force -Path "public" | Out-Null
  $atlas.Save((Join-Path (Get-Location) "public\vanilla-tweaks-atlas.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $atlas.Dispose()

  foreach ($img in $images) {
    $img.Bitmap.Dispose()
    $img.Stream.Dispose()
  }

  $payload = @{
    blockstates = $blockstates
    models = $models
    uvMap = $uvMap
  }
  $json = $payload | ConvertTo-Json -Depth 32 -Compress
  [System.IO.File]::WriteAllText((Join-Path (Get-Location) "public\vanilla-tweaks.json"), $json, [System.Text.UTF8Encoding]::new($false))

  Write-Output "Packed $($placements.Count) textures into public/vanilla-tweaks-atlas.png (${atlasWidth}x${atlasHeight}), $($blockstates.Count) blockstates, $($models.Count) models."
} finally {
  $zip.Dispose()
}
