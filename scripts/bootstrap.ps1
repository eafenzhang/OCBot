# Checks the toolchain and prepares local dependencies.
#
# Nothing here builds the product; it only makes `scripts/dev.ps1` and
# `scripts/build.ps1` runnable.

param(
  [switch]$InstallUi
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Need($name, $command, $hint) {
  $found = Get-Command $command -ErrorAction SilentlyContinue
  if ($null -eq $found) {
    Write-Host "MISSING $name" -ForegroundColor Yellow
    Write-Host "  $hint"
    return $false
  }
  $version = & $command --version 2>&1 | Select-Object -First 1
  Write-Host "ok      $name  $version"
  return $true
}

Write-Host "Open Bot: toolchain"
$ready = $true
$ready = (Need "Node.js" "node" "install Node 22+ (https://nodejs.org)") -and $ready
$ready = (Need "Bun" "bun" "install Bun 1.2+ (https://bun.sh)") -and $ready
$ready = (Need "Cargo" "cargo" "install Rust stable (https://rustup.rs)") -and $ready
$ready = (Need "curl" "curl.exe" "Windows 10+ ships curl; check PATH") -and $ready

if (-not (Test-Path (Join-Path $root "third_party/DS-Bot/app/package.json"))) {
  Write-Host ""
  Write-Host "third_party is empty; fetching upstream sources"
  & (Join-Path $PSScriptRoot "fetch-third-party.ps1")
}

if ($InstallUi) {
  Write-Host ""
  Write-Host "installing DS Bot UI dependencies (this downloads @deepseek-ai/*)"
  npm ci --prefix (Join-Path $root "third_party/DS-Bot/app")
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
}

if (-not $ready) { exit 1 }

Write-Host ""
Write-Host "next:"
Write-Host "  pwsh scripts/dev.ps1                 # run the engine with a placeholder UI"
Write-Host "  pwsh scripts/build.ps1 -UiOnly       # build ui/dist from DS Bot sources"
Write-Host "  cargo build                          # link the Rust skeleton"