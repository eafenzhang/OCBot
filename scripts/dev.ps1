# Runs ocbot-engine for local work.
#
# UI is served from ui/dist when it exists; otherwise the engine serves a placeholder
# page that proves the browser path. Point OCBOT_OPENCODE_URL at a running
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

$env:OCBOT_PORT = "$Port"
$env:OCBOT_TOKEN = $Token
$env:OCBOT_DATA_DIR = (Join-Path $root ".ocbot")
$env:OCBOT_UI_DIR = $UiDir
$env:OCBOT_OPENCODE_URL = $OpencodeUrl
$env:OCBOT_OPENCODE_AUTH = $OpencodeAuth
$env:OCBOT_LOG_LEVEL = "debug"

New-Item -ItemType Directory -Force -Path $env:OCBOT_DATA_DIR | Out-Null

Write-Host "OC Bot engine"
Write-Host "  opencode : $OpencodeUrl"
Write-Host "  ui       : $UiDir"
Write-Host "  token    : $Token"
Write-Host ""

Push-Location (Join-Path $root "apps/engine")
try { bun run src/index.mjs } finally { Pop-Location }