# Fails when a page that OC Bot removed is still shipped.
#
# The pages are removed at build time (ui/ocbot-features.mjs): their lazy exports become
# null components, so their modules are never imported and no chunk is emitted. A failure
# here means either the transform stopped matching upstream code or a new import path
# brought the page back.

param(
  [string]$Dist = (Join-Path (Split-Path -Parent $PSScriptRoot) 'ui\dist')
)

$ErrorActionPreference = 'Stop'
$assets = Join-Path $Dist 'assets'
if (-not (Test-Path (Join-Path $Dist 'index.html'))) { throw "ui/dist is missing; run the vite build first" }

# Pages deleted from the product (ui/features.json). Each name is the upstream module
# basename; the chunk keeps it in its file name.
$removed = @(
  'connectors-page', 'im-page', 'phone-page', 'api-page', 'local-agents-page',
  'capability-settings', 'browser-settings', 'schedules', 'services-settings',
  'group-settings', 'feedback'
)

$problems = @()
foreach ($name in $removed) {
  $hit = Get-ChildItem $assets -Filter "$name-*.js" -ErrorAction SilentlyContinue
  if (-not $hit) { $hit = Get-ChildItem $assets -Filter "$name.*.js" -ErrorAction SilentlyContinue }
  foreach ($file in $hit) { $problems += "removed page still shipped: $($file.Name)" }
}

if (-not (Test-Path (Join-Path $Dist 'bridge.js'))) { $problems += 'bridge.js is missing from the build' }
if (-not (Test-Path (Join-Path $Dist 'brand.css'))) { $problems += 'brand.css is missing from the build' }

$chunks = Get-ChildItem $assets -Filter '*.js'
$size = [math]::Round((($chunks | Measure-Object Length -Sum).Sum) / 1MB, 1)
Write-Host "$($chunks.Count) chunks, $size MB"

if ($problems.Count -gt 0) {
  $problems | ForEach-Object { Write-Host "FAIL: $_" }
  exit 1
}
Write-Host 'ok: no removed page is in the build'