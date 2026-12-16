# Publishes an OC Bot GitHub release and the online-update manifest.
#
# Expects the three distributable artifacts in dist:
#   OCBot-Setup-<version>.exe, OCBot-Standalone-<version>.exe, OCBot-Standalone-Setup-<version>.exe
#
# It builds a slim payload zip (preserves resources/opencode on merge), writes
# manifest.json with the GitHub release download URL, uploads all assets and cleans
# intermediate payload/zip files so dist keeps only the three artifacts.
param(
  [string]$Version,
  [string]$Notes = '',
  [string]$Repo = 'eafenzhang/OCBot'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'

if (-not $Version) {
  $cargo = Get-Content (Join-Path $root 'Cargo.toml') -Raw
  $match = [regex]::Match($cargo, '(?m)^version\s*=\s*"([^"]+)"')
  if (-not $match.Success) { throw 'cannot read workspace version from Cargo.toml' }
  $Version = $match.Groups[1].Value
}
$tag = "v$Version"
$names = @("OCBot-Setup-$Version.exe", "OCBot-Standalone-$Version.exe", "OCBot-Standalone-Setup-$Version.exe")
foreach ($name in $names) {
  if (-not (Test-Path (Join-Path $dist $name))) { throw "missing release artifact: dist\$name" }
}

Push-Location $root
try {
  # Build the slim payload for the update zip if package-three cleaned it up.
  if (-not (Test-Path (Join-Path $root 'dist\OCBot-slim\OCBot.exe'))) {
    & (Join-Path $PSScriptRoot 'package.ps1') -Slim -SkipUi
    if ($LASTEXITCODE -ne 0) { throw 'slim payload build failed' }
  }

  $baseUrl = "https://github.com/$Repo/releases/download/$tag"
  & (Join-Path $PSScriptRoot 'release.ps1') -Version $Version -BaseUrl $baseUrl -Payload (Join-Path $root 'dist\OCBot-slim')
  if ($LASTEXITCODE -ne 0) { throw 'release manifest build failed' }

  $assets = @()
  foreach ($name in $names) { $assets += (Join-Path $dist $name) }
  $assets += (Join-Path $dist "release\OCBot-$Version-win-x64.zip")
  $assets += (Join-Path $dist 'release\manifest.json')

  $previousErrorAction = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  & gh release view $tag --repo $Repo *> $null
  $releaseExists = ($LASTEXITCODE -eq 0)
  $ErrorActionPreference = $previousErrorAction
  if ($releaseExists) {
    & gh release upload $tag @assets --repo $Repo --clobber
    if ($LASTEXITCODE -ne 0) { throw 'gh release upload failed' }
  } else {
    & gh release create $tag @assets --repo $Repo --title "OC Bot $Version" --notes $Notes
    if ($LASTEXITCODE -ne 0) { throw 'gh release create failed' }
  }
  Write-Host "published $tag to $Repo"
  Write-Host "manifest: $baseUrl/manifest.json"
} finally {
  # Restore the three-artifact dist layout.
  foreach ($extra in @('OCBot-slim', 'release')) {
    Remove-Item -Recurse -Force (Join-Path $dist $extra) -ErrorAction SilentlyContinue
  }
  foreach ($extra in @('ocbot-engine.exe', "OCBot-slim-win-x64.zip", "OCBot-win-x64.zip")) {
    Remove-Item -Force (Join-Path $dist $extra) -ErrorAction SilentlyContinue
  }
  Pop-Location
}
exit 0
