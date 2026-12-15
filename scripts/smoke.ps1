# One end-to-end check of a packaged build: start the engine on a side port with its own
# data directory, exercise the three interfaces the window uses, then stop it.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\smoke.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\smoke.ps1 -Payload dist\OCBot-slim

param(
  [string]$Payload = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\OCBot'),
  [int]$Port = 17833,
  [int]$TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
$engine = Join-Path $Payload 'ocbot-engine.exe'
$ui = Join-Path $Payload 'resources\ui'
if (-not (Test-Path $engine)) { throw "missing engine: $engine" }
if (-not (Test-Path (Join-Path $ui 'index.html'))) { throw "missing ui: $ui" }

$dataDir = Join-Path $env:TEMP ('ocbot-smoke-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$env:OCBOT_HOST = '127.0.0.1'
$env:OCBOT_PORT = "$Port"
$env:OCBOT_DATA_DIR = $dataDir
$env:OCBOT_UI_DIR = $ui
$env:OCBOT_LOG_FILE = (Join-Path $dataDir 'engine.log')
$env:OCBOT_IDLE_EXIT_SECONDS = '30'
if (-not $env:OCBOT_OPENCODE_BIN) {
  $rune = Join-Path $env:LOCALAPPDATA 'Programs\OpenCode Rune\opencode-cli.exe'
  if (Test-Path $rune) { $env:OCBOT_OPENCODE_BIN = $rune }
}

$failures = @()
function Check($name, $ok, $detail) {
  if ($ok) { Write-Host "ok   $name" }
  else { Write-Host "FAIL $name $detail"; $script:failures += $name }
}

$process = Start-Process $engine -PassThru -WindowStyle Hidden
$base = "http://127.0.0.1:$Port"
try {
  $health = $null
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $health = Invoke-RestMethod -Uri "$base/healthz" -TimeoutSec 3
      if ($health.ok -eq $true -and $health.opencode -eq $true) { break }
    } catch { }
    Start-Sleep -Milliseconds 700
  }
  Check 'health: engine' ($health.ok -eq $true) ($health | ConvertTo-Json -Compress)
  Check 'health: opencode' ($health.opencode -eq $true) 'opencode did not come up'

  function Post($endpoint, $payload = @{}) {
    $body = @{ endpoint = $endpoint; payload = $payload } | ConvertTo-Json -Depth 8
    Invoke-RestMethod -Uri "$base/api/bot" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 20
  }

  $state = Post 'state'
  Check 'state' ($state.ok -eq $true -and $state.value.bots.Count -ge 1) ($state | ConvertTo-Json -Compress -Depth 3)

  # A cold opencode fills its provider catalog a moment after /healthz turns true.
  $modelDeadline = (Get-Date).AddSeconds(25)
  while (($state.value.models.Count -lt 1) -and ((Get-Date) -lt $modelDeadline)) {
    Start-Sleep -Milliseconds 800
    $state = Post 'state'
  }
  Check 'models' ($state.value.models.Count -ge 1) 'the model catalog is empty'

  $chat = Post 'chat'
  Check 'chat' ($chat.ok -eq $true -and $null -ne $chat.value.items) 'chat did not answer'

  $removed = Post 'secret-set'
  Check 'unsupported endpoint' ($removed.error.code -eq 'bot/unsupported') ($removed | ConvertTo-Json -Compress -Depth 3)

  $page = Invoke-WebRequest -Uri $base -UseBasicParsing -TimeoutSec 10
  Check 'ui served' ($page.Content -match 'OC Bot') 'index.html is not the OC Bot build'

  # The feed never completes; read its headers with curl and let it time out.
  $feedHeaders = (& curl.exe -s -N --max-time 3 -D - -o NUL "$base/api/bot/feed") -join [Environment]::NewLine
  Check 'feed' ($feedHeaders -match 'text/event-stream') $feedHeaders
} finally {
  $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($listener) { Stop-Process -Id $listener.OwningProcess -Force -ErrorAction SilentlyContinue }
  if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item -Recurse -Force $dataDir -ErrorAction SilentlyContinue
}

if ($failures.Count -gt 0) {
  Write-Host ""
  Write-Host "smoke failed: $($failures -join ', ')"
  exit 1
}
Write-Host ""
Write-Host "smoke passed"