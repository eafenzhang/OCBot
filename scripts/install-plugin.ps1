# Installs plugins/openbot into OpenCode (Rune)'s user plugin folder.
#
# Rune reads user plugins from <data>/plugins/<id> and asks for trust on first run.
# <data> is derived from the app id "rune-opencode" (debug builds use
# "rune-opencode.debug"), so probe the usual per-user roots instead of guessing one.

param(
  [string]$DataDir = "",
  [switch]$Debug
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root "plugins/openbot"
if (-not (Test-Path (Join-Path $source "plugin.toml"))) { throw "plugins/openbot is missing" }

$ids = if ($Debug) { @("rune-opencode.debug") } else { @("rune-opencode", "rune-opencode.debug") }
$candidates = @()
foreach ($id in $ids) {
  if ($env:APPDATA) { $candidates += Join-Path $env:APPDATA $id }
  if ($env:LOCALAPPDATA) { $candidates += Join-Path $env:LOCALAPPDATA $id }
}

if ($DataDir -ne "") {
  $candidates = @($DataDir)
}

$data = $null
foreach ($candidate in $candidates) {
  if (Test-Path $candidate) {
    # A real data dir has the database, logs or plugin-data; an empty look-alike does not.
    if ((Test-Path (Join-Path $candidate "opencode.sqlite")) -or
        (Test-Path (Join-Path $candidate "logs")) -or
        (Test-Path (Join-Path $candidate "plugin-data")) -or
        (Test-Path (Join-Path $candidate "plugins"))) {
      $data = $candidate
      break
    }
  }
}

if ($null -eq $data) {
  Write-Host "Could not find the Rune data folder. Checked:" -ForegroundColor Yellow
  $candidates | ForEach-Object { Write-Host "  $_" }
  Write-Host ""
  Write-Host "Pass it explicitly:  pwsh scripts/install-plugin.ps1 -DataDir '<path>'"
  Write-Host "On a running app, Settings > Plugins shows the folder it reads."
  exit 1
}

$target = Join-Path $data "plugins/openbot"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
Remove-Item -Recurse -Force $target -ErrorAction SilentlyContinue
Copy-Item -Recurse $source $target

Write-Host "installed: $target"
Write-Host "restart Rune, then approve the plugin's trust prompt."
Write-Host "command: Open Bot (mod+shift+o)"
