# Builds the standalone OC Bot program and distributable folder/zip/single exe.
#
#   OCBot.exe            launcher
#   ocbot-engine.exe     engine (Bun single-file)
#   resources/ui/        DS Bot UI build
#   resources/opencode/  opencode CLI, when one can be found locally (full build only)
#
# Without a bundled CLI the engine detects an installed runtime (OpenCode Rune, a CLI on
# PATH, or <APPDATA>\OCBot\runtime) and otherwise downloads and installs it online.
#
# Run:
#   pwsh scripts/package.ps1                 full folder + zip (bundled CLI)
#   pwsh scripts/package.ps1 -Slim           slim folder + zip (runtime auto-install)
#   pwsh scripts/package.ps1 -Embedded       one-file exe (engine + UI embedded)

param(
  [switch]$SkipUi,
  [switch]$SkipEngine,
  [switch]$Slim,
  [switch]$Embedded
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$out = if ($Slim) { Join-Path $root "dist\OCBot-slim" } else { Join-Path $root "dist\OCBot" }
$ui = Join-Path $root "ui\dist"
$version = (Select-String -Path (Join-Path $root "Cargo.toml") -Pattern '^version\s*=\s*"([^"]+)"' |
  Select-Object -First 1).Matches.Groups[1].Value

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

Build-Ui
if (-not (Test-Path (Join-Path $ui "index.html"))) { throw "ui/dist is missing; run without -SkipUi" }
Build-Engine
if (-not (Test-Path (Join-Path $root "dist/ocbot-engine.exe"))) { throw "ocbot-engine.exe is missing" }

$buildId = $version + "-" + (Get-Date -Format 'yyyyMMddHHmmss') + "-" + ((Get-FileHash (Join-Path $root "dist/ocbot-engine.exe") -Algorithm SHA256).Hash.Substring(0, 8).ToLower())
$env:OCBOT_BUILD_ID = $buildId

if ($Embedded) {
  $uiZip = Join-Path $root "dist/ui-embed.zip"
  Remove-Item $uiZip -ErrorAction SilentlyContinue
  Compress-Archive -Path (Join-Path $ui "*") -DestinationPath $uiZip -Force
  $env:OCBOT_EMBED_ENGINE = Join-Path $root "dist/ocbot-engine.exe"
  $env:OCBOT_EMBED_UI_ZIP = $uiZip
  try {
    Push-Location $root
    try {
      cargo build -p ocbot-launcher --release --features embed --target-dir target/embed
      if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
    } finally { Pop-Location }
    $exe = Join-Path $root ("dist/OCBot-Standalone-" + $version + ".exe")
    Copy-Item (Join-Path $root "target/embed/release/OCBot.exe") $exe -Force
    & (Join-Path $PSScriptRoot "set-icon.ps1") -Exe $exe -Ico (Join-Path $root "packaging/ocbot.ico")
    Remove-Item $uiZip -ErrorAction SilentlyContinue
    $mb = [math]::Round((Get-Item $exe).Length / 1MB, 1)
    Write-Host "standalone exe: $exe ($mb MB)"
  } finally {
    Remove-Item Env:OCBOT_EMBED_ENGINE -ErrorAction SilentlyContinue
    Remove-Item Env:OCBOT_EMBED_UI_ZIP -ErrorAction SilentlyContinue
    Remove-Item Env:OCBOT_BUILD_ID -ErrorAction SilentlyContinue
  }
  return
}

Write-Host "building launcher"
Push-Location $root
try {
  cargo build -p ocbot-launcher --release
  if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
} finally { Pop-Location }

Remove-Item Env:OCBOT_BUILD_ID -ErrorAction SilentlyContinue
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
& (Join-Path $PSScriptRoot "set-icon.ps1") -Exe (Join-Path $out "OCBot.exe") -Ico (Join-Path $root "packaging/ocbot.ico")
Copy-Item (Join-Path $root "dist/ocbot-engine.exe") (Join-Path $out "ocbot-engine.exe")
Copy-Item (Join-Path $ui "*") (Join-Path $out "resources/ui") -Recurse -Force

# The engine can start its own opencode. Ship the CLI when this machine has one,
# unless this is the slim (standalone) build.
$cliCandidates = if ($Slim) { @() } else { @(
  (Join-Path $env:LOCALAPPDATA "Programs/OpenCode Rune/opencode-cli.exe"),
  (Get-ChildItem (Join-Path $env:APPDATA "rune-opencode/cli") -Recurse -Filter opencode-cli.exe -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName)
) }
$cli = $cliCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($Slim) {
  Write-Host "slim build: no opencode CLI bundled (detects or installs the runtime online)"
} elseif ($cli) {
  New-Item -ItemType Directory -Force -Path (Join-Path $out "resources/opencode") | Out-Null
  Copy-Item $cli (Join-Path $out "resources/opencode/opencode-cli.exe")
  Write-Host "bundled opencode CLI from $cli"
} else {
  Write-Warning "no opencode CLI found; the app will look on PATH or install the runtime online"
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
