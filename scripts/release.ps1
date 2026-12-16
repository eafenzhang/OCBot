# Builds a versioned zip of the packaged program plus the manifest the launcher reads.
#
#   powershell -File scripts\release.ps1
#   powershell -File scripts\release.ps1 -BaseUrl https://example.com/ocbot
#
# Output: dist\release\OCBot-<ver>-win-x64.zip and manifest.json

param(
  [string]$Version,
  [string]$BaseUrl = '',
  [string]$Payload = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\OCBot-slim'),
  # Ed25519 private key (PEM); without it the manifest is published unsigned.
  [string]$SignKey = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) {
  $cargo = Get-Content (Join-Path $root 'Cargo.toml') -Raw
  $match = [regex]::Match($cargo, '(?m)^version\s*=\s*"([^"]+)"')
  if (-not $match.Success) { throw 'cannot read the workspace version from Cargo.toml' }
  $Version = $match.Groups[1].Value
}

if (-not (Test-Path (Join-Path $Payload 'OCBot.exe'))) { throw "no packaged program at $Payload" }

$out = Join-Path $root 'dist\release'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$name = "OCBot-$Version-win-x64.zip"
$zip = Join-Path $out $name
Remove-Item $zip -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $Payload '*') -DestinationPath $zip

$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
$url = if ($BaseUrl) { $BaseUrl.TrimEnd('/') + '/' + $name } else { $name }
$manifest = [ordered]@{
  version = $Version
  url = $url
  sha256 = $hash
  notes = ''
  builtAt = (Get-Date).ToUniversalTime().ToString('o')
}
$manifestPath = Join-Path $out 'manifest.json'
# UTF-8 without BOM: a BOM breaks JSON.parse on the reading side.
$manifest | ConvertTo-Json | ForEach-Object { [IO.File]::WriteAllText($manifestPath, $_, (New-Object System.Text.UTF8Encoding($false))) }

if ($SignKey) {
  node (Join-Path $PSScriptRoot 'sign-manifest.mjs') $manifestPath $SignKey
  if ($LASTEXITCODE -ne 0) { throw 'signing the manifest failed' }
}

$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "release: $zip ($size MB)"
Write-Host "manifest: $manifestPath"
Write-Host "version $Version, sha256 $hash"