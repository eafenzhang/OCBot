# Runs openbot-engine for local work.
#
# UI is served from ui/dist when it exists; otherwise the engine serves a placeholder
# page that proves the browser path. Point OPENBOT_OPENCODE_URL at a running
# `opencode serve` to exercise real calls once handlers land.

param(
  [int]$Port = 0,
  [string]$OpencodeUrl = "http://127.0.0.1:4096",
  [string]$OpencodeAuth = "",
  [string]$Token = "dev-token",
  [string]$UiDir = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if ($UiDir -eq "") { $UiDir = Join-Path $root "ui/dist" }

$env:OPENBOT_PORT = "$Port"
$env:OPENBOT_TOKEN = $Token
$env:OPENBOT_DATA_DIR = (Join-Path $root ".openbot")
$env:OPENBOT_UI_DIR = $UiDir
$env:OPENBOT_OPENCODE_URL = $OpencodeUrl
$env:OPENBOT_OPENCODE_AUTH = $OpencodeAuth
$env:OPENBOT_LOG_LEVEL = "debug"

New-Item -ItemType Directory -Force -Path $env:OPENBOT_DATA_DIR | Out-Null

Write-Host "Open Bot engine"
Write-Host "  opencode : $OpencodeUrl"
Write-Host "  ui       : $UiDir"
Write-Host "  token    : $Token"
Write-Host ""

Push-Location (Join-Path $root "apps/engine")
try { bun run src/index.mjs } finally { Pop-Location }