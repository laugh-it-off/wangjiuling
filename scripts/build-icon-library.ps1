# Build the offline app icon library from local desktop / Start Menu shortcuts.
# Output: data/app-catalog/icons/*.png + data/app-catalog/icon-library.json
# Keep this script ASCII-only so Windows PowerShell 5.1 parses it safely.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$dataDir = $env:WANGJIULING_DATA_DIR
if (-not $dataDir) { $dataDir = $env:WANGJIULING_USERDATA }
if (-not $dataDir) { $dataDir = Join-Path $root 'data' }
$outDir = Join-Path $dataDir 'app-catalog\icons'
$manifestPath = Join-Path $dataDir 'app-catalog\icon-library.json'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
Get-ChildItem -LiteralPath $outDir -File -Filter '*.png' -ErrorAction SilentlyContinue | Remove-Item -Force

Add-Type -AssemblyName System.Drawing
$sh = New-Object -ComObject WScript.Shell

$dirs = @(
  @{ dir = [Environment]::GetFolderPath('Desktop'); from = 'desktop' },
  @{ dir = 'C:\Users\Public\Desktop'; from = 'desktop' },
  @{ dir = (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'); from = 'startMenu' },
  @{ dir = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'); from = 'startMenu' }
)

$skip = 'uninstall|unins|help|readme|manual|docs|website|https?://|update|about|\u5378\u8f7d|\u5e2e\u52a9|\u8bf4\u660e|\u7f51\u5740|\u66f4\u65b0|\u542f\u52a8\u684c\u5ba0|\u5927\u80a5\u9c7c|\u5173\u4e8e|\u8bed\u8a00\u9996\u9009\u9879|\u8bed\u97f3\u8bc6\u522b'
$genericTargets = @('applicationframehost', 'explorer', 'rundll32', 'cmd', 'powershell', 'wscript', 'mshta', 'launcher', 'update', 'setup', 'install', 'uninstall', 'helper')
$groups = @{}

foreach ($d in $dirs) {
  if (-not $d.dir -or -not (Test-Path -LiteralPath $d.dir)) { continue }
  $files = Get-ChildItem -LiteralPath $d.dir -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue
  foreach ($f in $files) {
    $name = [IO.Path]::GetFileNameWithoutExtension($f.Name).Trim()
    if (-not $name -or ($name -match $skip)) { continue }
    $target = ''
    try {
      $shortcut = $sh.CreateShortcut($f.FullName)
      $target = [Environment]::ExpandEnvironmentVariables([string]$shortcut.TargetPath)
    } catch { $target = '' }
    $targetExists = $false
    if ($target -and (Test-Path -LiteralPath $target)) { $targetExists = $true }
    $base = ''
    if ($target) { $base = [IO.Path]::GetFileNameWithoutExtension($target).ToLowerInvariant() }
    if ($targetExists -and $base -and ($genericTargets -notcontains $base)) {
      $key = $target.ToLowerInvariant()
    } else {
      $key = 'name:' + $name.ToLowerInvariant()
    }
    if (-not $groups.ContainsKey($key)) {
      $storeTarget = ''
      if ($targetExists) { $storeTarget = $target }
      $groups[$key] = [pscustomobject]@{
        key = $key
        target = $storeTarget
        fallback = $f.FullName
        names = New-Object System.Collections.Generic.List[string]
        shortcuts = New-Object System.Collections.Generic.List[object]
      }
    }
    $g = $groups[$key]
    if (-not $g.names.Contains($name)) { $g.names.Add($name) }
    $g.shortcuts.Add(@{ name = $name; from = $d.from })
  }
}

$usedIds = @{}
$apps = New-Object System.Collections.Generic.List[object]
foreach ($g in ($groups.Values | Sort-Object key)) {
  $src = $g.fallback
  if ($g.target) { $src = $g.target }
  $icon = $null
  try { $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($src) } catch { $icon = $null }
  if (-not $icon) { continue }

  $baseName = ''
  if ($g.target) { $baseName = [IO.Path]::GetFileNameWithoutExtension($g.target) }
  if (-not $baseName) { $baseName = $g.names[0] }
  $id = ([regex]::Replace($baseName.ToLowerInvariant(), '[^a-z0-9_-]+', '-')).Trim('-')
  if (-not $id) { $id = 'app' }
  if ($usedIds.ContainsKey($id)) {
    $n = 2
    while ($usedIds.ContainsKey("$id-$n")) { $n++ }
    $id = "$id-$n"
  }
  $usedIds[$id] = $true

  $png = Join-Path $outDir ($id + '.png')
  $saved = $false
  try {
    $bmp = New-Object System.Drawing.Bitmap 64, 64
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $gfx.Clear([System.Drawing.Color]::Transparent)
    $rect = New-Object System.Drawing.Rectangle 0, 0, 64, 64
    $gfx.DrawIcon($icon, $rect)
    $gfx.Dispose()
    $bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    $saved = $true
  } catch {
    $saved = $false
  }
  $icon.Dispose()
  if (-not $saved) { continue }

  $names = New-Object System.Collections.Generic.List[string]
  foreach ($n in $g.names) {
    $exists = $false
    foreach ($x in $names) { if ($x.ToLowerInvariant() -eq $n.ToLowerInvariant()) { $exists = $true } }
    if ($n -and (-not $exists)) { $names.Add($n) }
  }
  $proc = New-Object System.Collections.Generic.List[string]
  if ($g.target) {
    $p = [IO.Path]::GetFileNameWithoutExtension($g.target)
    $pl = $p.ToLowerInvariant()
    if ($p -and ($genericTargets -notcontains $pl)) {
      $exists = $false
      foreach ($x in $names) { if ($x.ToLowerInvariant() -eq $pl) { $exists = $true } }
      if (-not $exists) { $names.Add($p) }
      $proc.Add($p)
    }
  }
  $entry = @{
    id = $id
    names = @($names.ToArray())
    exe = $g.target
    process = @($proc.ToArray())
    icon = 'icons/' + $id + '.png'
    shortcuts = @($g.shortcuts.ToArray())
  }
  $apps.Add($entry)
}

$generatedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
$appsArray = $apps.ToArray()
$manifest = @{
  version = 1
  generatedAt = $generatedAt
  apps = $appsArray
}
$json = $manifest | ConvertTo-Json -Depth 8
[IO.File]::WriteAllText($manifestPath, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ("icons: " + $apps.Count + " -> " + $manifestPath)
