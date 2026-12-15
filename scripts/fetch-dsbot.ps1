# Fetches the latest DS-Bot main tarball and replaces third_party/DS-Bot.
#
#   pwsh scripts\fetch-dsbot.ps1 [-Ref main] [-Keep]
#
# -Keep leaves the previous copy under _downloads\DS-Bot-prev so a broken upgrade can be
# rolled back by hand; Node modules under app/node_modules are not carried over (run
# npm ci in third_party/DS-Bot/app afterwards, or restore the backup).

param(
  [string]$Ref = 'main',
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$thirdParty = Join-Path $root 'third_party'
$downloads = Join-Path $root '_downloads'
$target = Join-Path $thirdParty 'DS-Bot'
New-Item -ItemType Directory -Force -Path $downloads | Out-Null

$archive = Join-Path $downloads "DS-Bot-$Ref.tar.gz"
Remove-Item $archive -ErrorAction SilentlyContinue
Write-Host "downloading DS-Bot $Ref ..."
curl.exe -sL --fail --retry 3 --retry-delay 2 --max-time 900 -A ocbot "https://codeload.github.com/Fei-Craft/DS-Bot/tar.gz/refs/heads/$Ref" -o $archive
if ($LASTEXITCODE -ne 0) { throw "download failed: $LASTEXITCODE" }
$size = [math]::Round((Get-Item $archive).Length / 1MB, 1)
Write-Host "  archive: $size MB"

$staging = Join-Path $downloads 'DS-Bot-new'
Remove-Item -Recurse -Force $staging -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $staging | Out-Null
tar.exe -xzf $archive -C $staging
if ($LASTEXITCODE -ne 0) { throw 'extract failed' }
$inner = Get-ChildItem $staging -Directory | Select-Object -First 1
if ($null -eq $inner) { throw 'archive had no top-level directory' }

$pkg = Join-Path $inner.FullName 'ds-bot\package.json'
if (Test-Path $pkg) {
  $version = (Get-Content $pkg -Raw | ConvertFrom-Json).version
  Write-Host "  ds-bot version: $version"
}

if ($Keep -and (Test-Path $target)) {
  $prev = Join-Path $downloads 'DS-Bot-prev'
  Remove-Item -Recurse -Force $prev -ErrorAction SilentlyContinue
  Move-Item $target $prev
}

Remove-Item -Recurse -Force $target -ErrorAction SilentlyContinue
Move-Item $inner.FullName $target
Remove-Item -Recurse -Force $staging -ErrorAction SilentlyContinue
Write-Host "-> third_party\DS-Bot"
Write-Host "next: npm ci --prefix third_party\DS-Bot\app ; rebuild UI (scripts\package.ps1)"