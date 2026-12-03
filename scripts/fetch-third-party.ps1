# Fetches the two upstream sources into third_party/.
#
# Why tarballs: a full `git clone` of opencode-rune is ~125 MB of history and, on this
# network, stalls. codeload gives a single archive that extracts in seconds.
# Git is only a fallback, and only for a missing archive.

param(
  [switch]$Force,
  [string]$DSBotRef = "main",
  [string]$RuneRef = "dev"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$thirdParty = Join-Path $root "third_party"
$downloads = Join-Path $root "_downloads"
New-Item -ItemType Directory -Force -Path $thirdParty, $downloads | Out-Null

function Get-Archive {
  param([string]$Name, [string]$Url, [string]$Target)

  $archive = Join-Path $downloads "$Name.tar.gz"
  if ((Test-Path $archive) -and -not $Force) {
    Write-Host "  using cached $Name.tar.gz"
  } else {
    Write-Host "  downloading $Name ..."
    curl.exe -sL --fail --retry 3 --retry-delay 2 --max-time 2400 -A openbot $Url -o $archive
    if ($LASTEXITCODE -ne 0) { throw "download failed: $Url" }
  }

  $size = [math]::Round((Get-Item $archive).Length / 1MB, 1)
  Write-Host "  $Name archive: $size MB"

  $staging = Join-Path $thirdParty "$Name-src"
  Remove-Item -Recurse -Force $staging -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $staging | Out-Null
  tar.exe -xzf $archive -C $staging
  if ($LASTEXITCODE -ne 0) { throw "extract failed: $archive" }

  $inner = Get-ChildItem $staging -Directory | Select-Object -First 1
  if ($null -eq $inner) { throw "archive had no top-level directory: $archive" }

  $targetPath = Join-Path $thirdParty $Target
  Remove-Item -Recurse -Force $targetPath -ErrorAction SilentlyContinue
  Move-Item $inner.FullName $targetPath
  Remove-Item -Recurse -Force $staging -ErrorAction SilentlyContinue
  Write-Host "  -> third_party/$Target"
}

function Get-WithGit {
  param([string]$Name, [string]$Repo, [string]$Ref, [string]$Target)
  $targetPath = Join-Path $thirdParty $Target
  if (Test-Path (Join-Path $targetPath ".git")) { return }
  Write-Host "  fallback: git clone $Name"
  git clone --depth 1 --single-branch --branch $Ref $Repo $targetPath
  if ($LASTEXITCODE -ne 0) { throw "git clone failed: $Repo" }
}

Write-Host "Open Bot: third_party"
$needDSBot = $Force -or -not (Test-Path (Join-Path $thirdParty "DS-Bot/app/package.json"))
$needRune = $Force -or -not (Test-Path (Join-Path $thirdParty "opencode-rune/ARCHITECTURE.md"))

if ($needDSBot) {
  try { Get-Archive "DS-Bot" "https://codeload.github.com/Fei-Craft/DS-Bot/tar.gz/refs/heads/$DSBotRef" "DS-Bot" }
  catch { Write-Warning $_; Get-WithGit "DS-Bot" "https://github.com/Fei-Craft/DS-Bot.git" $DSBotRef "DS-Bot" }
}

if ($needRune) {
  try { Get-Archive "opencode-rune" "https://codeload.github.com/anomalyco/opencode-rune/tar.gz/refs/heads/$RuneRef" "opencode-rune" }
  catch { Write-Warning $_; Get-WithGit "opencode-rune" "https://github.com/anomalyco/opencode-rune.git" $RuneRef "opencode-rune" }
}

Write-Host "done."