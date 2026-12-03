# Builds Open Bot's three artifacts.
#
#   ui/dist              DS Bot UI, built from third_party sources
#   dist/openbot-engine  Bun single-file binary
#   target/release/...   Rune shell skeleton
#
# `-UiOnly` is the fast path while working on the compatibility layer.

param(
  [switch]$UiOnly,
  [switch]$SkipUi
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$thirdPartyApp = Join-Path $root "third_party/DS-Bot/app"

function BuildUi {
  if (-not (Test-Path (Join-Path $thirdPartyApp "package.json"))) {
    throw "third_party/DS-Bot is missing; run `pwsh scripts/fetch-third-party.ps1`"
  }
  if (-not (Test-Path (Join-Path $thirdPartyApp "node_modules"))) {
    Write-Host "installing UI dependencies..."
    npm ci --prefix $thirdPartyApp
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
  }

  $public = Join-Path $root "ui/public"
  New-Item -ItemType Directory -Force -Path $public | Out-Null
  Copy-Item (Join-Path $root "ui/src/bridge.js") (Join-Path $public "bridge.js") -Force
  Copy-Item (Join-Path $root "ui/src/brand.css") (Join-Path $public "brand.css") -Force

  Write-Host "building ui/dist"
  Push-Location $thirdPartyApp
  try {
    npx vite build --config (Join-Path $root "ui/vite.config.mjs")
    if ($LASTEXITCODE -ne 0) { throw "vite build failed" }
  } finally { Pop-Location }
}

function BuildEngine {
  $out = Join-Path $root "dist"
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  Write-Host "compiling openbot-engine"
  Push-Location (Join-Path $root "apps/engine")
  try {
    bun build --compile --target=bun-windows-x64 src/index.mjs --outfile (Join-Path $out "openbot-engine.exe")
    if ($LASTEXITCODE -ne 0) { throw "bun build failed" }
  } finally { Pop-Location }
}

function BuildShell {
  Write-Host "building Rust shell"
  Push-Location $root
  try {
    cargo build --release -p openbot-shell
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
  } finally { Pop-Location }
}

if (-not $SkipUi) { BuildUi }
if ($UiOnly) { Write-Host "done (ui only)."; exit 0 }
BuildEngine
BuildShell
Write-Host "done."