# Builds the standalone OC Bot program and a distributable folder/zip.
#
#   OCBot.exe            launcher
#   ocbot-engine.exe     engine (Bun single-file)
#   resources/ui/        DS Bot UI build
#   resources/opencode/  opencode CLI, when one can be found locally
#
# Run: pwsh scripts/package.ps1

param(
  [switch]$SkipUi,
  [switch]$SkipEngine,
  # Leave the opencode CLI out. The engine then uses a locally installed one
  # (%LOCALAPPDATA%\Programs\OpenCode Rune, %APPDATA%\rune-opencode\cli, PATH).
  [switch]$Slim
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$out = if ($Slim) { Join-Path $root "dist\OCBot-slim" } else { Join-Path $root "dist\OCBot" }
$ui = Join-Path $root "ui\dist"

function Build-Ui {
  if ($SkipUi) { return }
  $app = Join-Path $root "third_party/DS-Bot/app"
  if (-not (Test-Path (Join-Path $app "node_modules"))) {
    Write-Host "installing UI dependencies..."
    npm ci --prefix $app
  }
  Push-Location $app
  try {
    npx vite build --config (Join-Path $root "ui/vite.config.mjs")
    if ($LASTEXITCODE -ne 0) { throw "vite build failed" }
  } finally { Pop-Location }
}

function Build-Engine {
  if ($SkipEngine) { return }
  Write-Host "compiling ocbot-engine"
  Push-Location (Join-Path $root "apps/engine")
  try {
    bun build --compile --target=bun-windows-x64 src/index.mjs --outfile (Join-Path $root "dist/ocbot-engine.exe")
    if ($LASTEXITCODE -ne 0) { throw "bun build failed" }
  } finally { Pop-Location }
}

Write-Host "building launcher"
Push-Location $root
try {
  cargo build -p ocbot-launcher --release
  if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
} finally { Pop-Location }

Build-Ui
if (-not (Test-Path (Join-Path $ui "index.html"))) { throw "ui/dist is missing; run without -SkipUi" }
Build-Engine
if (-not (Test-Path (Join-Path $root "dist/ocbot-engine.exe"))) { throw "ocbot-engine.exe is missing" }

Write-Host "assembling $out"
# A running copy holds ocbot-engine.exe open; stop only the packaged one.
Get-CimInstance Win32_Process -Filter "Name='ocbot-engine.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($out, [StringComparison]::OrdinalIgnoreCase) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500
Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $out | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $out "resources/ui") | Out-Null

Copy-Item (Join-Path $root "target/release/OCBot.exe") (Join-Path $out "OCBot.exe")
Copy-Item (Join-Path $root "dist/ocbot-engine.exe") (Join-Path $out "ocbot-engine.exe")
Copy-Item (Join-Path $ui "*") (Join-Path $out "resources/ui") -Recurse -Force

# The engine can start its own opencode. Ship the CLI when this machine has one,
# unless this is the slim build.
$cliCandidates = if ($Slim) { @() } else { @(
  (Join-Path $env:LOCALAPPDATA "Programs/OpenCode Rune/opencode-cli.exe"),
  (Get-ChildItem (Join-Path $env:APPDATA "rune-opencode/cli") -Recurse -Filter opencode-cli.exe -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName)
) }
$cli = $cliCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($Slim) {
  Write-Host "slim build: no opencode CLI bundled"
} elseif ($cli) {
  New-Item -ItemType Directory -Force -Path (Join-Path $out "resources/opencode") | Out-Null
  Copy-Item $cli (Join-Path $out "resources/opencode/opencode-cli.exe")
  Write-Host "bundled opencode CLI from $cli"
} else {
  Write-Warning "no opencode CLI found; the app will look on PATH"
}

foreach ($file in @("LICENSE", "README.md")) {
  $source = Join-Path $root $file
  if (Test-Path $source) { Copy-Item $source (Join-Path $out $file) }
}

$zipName = if ($Slim) { "OCBot-slim-win-x64.zip" } else { "OCBot-win-x64.zip" }
$zip = Join-Path $root ("dist/" + $zipName)
Remove-Item $zip -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $out "*") -DestinationPath $zip
$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "packaged: $out"
Write-Host "zip:      $zip ($size MB)"
