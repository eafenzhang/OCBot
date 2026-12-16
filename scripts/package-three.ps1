# Builds the three distributable OC Bot artifacts and keeps dist clean:
#   OCBot-Standalone-0.1.4.exe
#   OCBot-Standalone-Setup-0.1.4.exe
#   OCBot-Setup-0.1.4.exe
#
# Intermediate payload folders, zips and the loose engine are removed after the Inno
# Setup installers are compiled.
param(
  [switch]$SkipUi
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$pkg = Join-Path $PSScriptRoot 'package.ps1'

Push-Location $root
try {
  & $pkg -Embedded
  & $pkg -Slim -SkipUi -SkipEngine
  & $pkg -SkipUi -SkipEngine

  $iscc = Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'
  if (-not (Test-Path $iscc)) { throw "ISCC not found: $iscc" }
  & $iscc /DSlim=1 (Join-Path $root 'packaging\ocbot.iss')
  if ($LASTEXITCODE -ne 0) { throw 'slim installer build failed' }
  & $iscc (Join-Path $root 'packaging\ocbot.iss')
  if ($LASTEXITCODE -ne 0) { throw 'full installer build failed' }

  $keep = @(
    'OCBot-Setup-0.1.4.exe',
    'OCBot-Standalone-0.1.4.exe',
    'OCBot-Standalone-Setup-0.1.4.exe'
  )
  Get-ChildItem $dist -ErrorAction SilentlyContinue | Where-Object { $keep -notcontains $_.Name } | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (-not $SkipUi) {
    & (Join-Path $PSScriptRoot 'check-ui.ps1')
  }
  Get-ChildItem $dist | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB,1)}}, LastWriteTime | Format-Table -AutoSize
} finally {
  Pop-Location
}
exit 0
