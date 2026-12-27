# 编译 Windows hands helper（系统自带 csc，不需要 .NET SDK）
$ErrorActionPreference = 'Stop'
$tmp = Join-Path (Split-Path $PSScriptRoot -Parent) '.tmp\build-tmp'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$env:TEMP = $tmp
$env:TMP = $tmp

$FW = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $FW 'csc.exe'
$outDir = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$refs = @(
  'System.dll'
  'System.Core.dll'
  'System.Drawing.dll'
  'System.Windows.Forms.dll'
  'System.Web.Extensions.dll'
  'WPF\UIAutomationClient.dll'
  'WPF\UIAutomationTypes.dll'
  'WPF\WindowsBase.dll'
) | ForEach-Object { '/r:' + (Join-Path $FW $_) }

$args = @('/nologo', '/target:exe', '/platform:x64', '/optimize+', ('/out:' + (Join-Path $outDir 'win-helper.exe'))) +
  $refs + @(Join-Path $PSScriptRoot 'win-helper.cs')

& $csc @args
if ($LASTEXITCODE -ne 0) { throw "csc failed: $LASTEXITCODE" }
Write-Host "built: $(Join-Path $outDir 'win-helper.exe')"

$wargs = @('/nologo', '/target:exe', '/platform:x64', '/optimize+', ('/out:' + (Join-Path $outDir 'inputwatch.exe')), ('/r:' + (Join-Path $FW 'System.dll')), ('/r:' + (Join-Path $FW 'System.Windows.Forms.dll')), (Join-Path $PSScriptRoot 'inputwatch.cs'))
& $csc @wargs
if ($LASTEXITCODE -ne 0) { throw "csc inputwatch failed: $LASTEXITCODE" }
Write-Host "built: $(Join-Path $outDir 'inputwatch.exe')"
