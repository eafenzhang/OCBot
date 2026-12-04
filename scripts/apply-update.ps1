# Applies a staged update zip over the OC Bot program folder.
#
# The launcher only downloads and verifies; replacing the running executable is explicit:
#
#   powershell -File scripts\apply-update.ps1 -Zip "$env:APPDATA\OCBot\updates\OCBot-0.1.1.zip" -Relaunch
#
# Close the window first (or pass -WaitForExit) so OCBot.exe and ocbot-engine.exe are free.

param(
  [Parameter(Mandatory = $true)][string]$Zip,
  [string]$InstallDir = "$env:LOCALAPPDATA\Programs\OCBot",
  [switch]$WaitForExit,
  [switch]$Relaunch
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $Zip)) { throw "no update zip at $Zip" }
if (-not (Test-Path (Join-Path $InstallDir 'OCBot.exe'))) { throw "no OC Bot at $InstallDir" }

if ($WaitForExit) {
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    $running = Get-Process -Name 'OCBot' -ErrorAction SilentlyContinue
    if (-not $running) { break }
    Start-Sleep -Milliseconds 500
  }
}

# The engine holds its own exe open; stop the one that belongs to this install.
Get-CimInstance Win32_Process -Filter "Name='ocbot-engine.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500

$stage = Join-Path $env:TEMP ('ocbot-apply-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $stage | Out-Null
try {
  Expand-Archive -LiteralPath $Zip -DestinationPath $stage -Force
  # Merge over the install: a slim update does not carry resources/opencode, and the
  # copy must not delete what the full build put there.
  Copy-Item -Path (Join-Path $stage '*') -Destination $InstallDir -Recurse -Force
  Write-Host "applied $Zip to $InstallDir"
} finally {
  Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
}

if ($Relaunch) { Start-Process (Join-Path $InstallDir 'OCBot.exe') | Out-Null }