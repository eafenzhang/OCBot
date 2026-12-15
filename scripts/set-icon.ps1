# Embeds a Windows icon into an existing PE (exe) without a resource compiler.
# Uses kernel32 BeginUpdateResource/UpdateResource; run after copying the binary.
#
#   pwsh scripts\set-icon.ps1 -Exe dist\OCBot-slim\OCBot.exe -Ico packaging\ocbot.ico

param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][string]$Ico
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $Exe)) { throw "exe not found: $Exe" }
if (-not (Test-Path -LiteralPath $Ico)) { throw "icon not found: $Ico" }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class OcbotResourceUpdater {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern IntPtr BeginUpdateResource(string fileName, bool deleteExistingResources);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr name, ushort language, byte[] data, uint size);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool EndUpdateResource(IntPtr update, bool discard);
}
"@

$bytes = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Ico))
$count = [BitConverter]::ToUInt16($bytes, 4)
if ($count -eq 0) { throw "icon has no images" }

$entries = @()
for ($i = 0; $i -lt $count; $i++) {
  $base = 6 + $i * 16
  $entries += [pscustomobject]@{
    Width      = $bytes[$base]
    Height     = $bytes[$base + 1]
    Colors     = $bytes[$base + 2]
    Reserved   = $bytes[$base + 3]
    Planes     = [BitConverter]::ToUInt16($bytes, $base + 4)
    BitCount   = [BitConverter]::ToUInt16($bytes, $base + 6)
    Size       = [BitConverter]::ToUInt32($bytes, $base + 8)
    Offset     = [BitConverter]::ToUInt32($bytes, $base + 12)
  }
}

$handle = [OcbotResourceUpdater]::BeginUpdateResource((Resolve-Path -LiteralPath $Exe).Path, $false)
if ($handle -eq [IntPtr]::Zero) { throw "BeginUpdateResource failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }

$ok = $true
try {
  for ($i = 0; $i -lt $entries.Count; $i++) {
    $entry = $entries[$i]
    $image = New-Object byte[] ([int]$entry.Size)
    [Array]::Copy($bytes, [int]$entry.Offset, $image, 0, [int]$entry.Size)
    if (-not [OcbotResourceUpdater]::UpdateResource($handle, [IntPtr]3, [IntPtr]($i + 1), 0, $image, [uint32]$image.Length)) { $ok = $false; break }
  }
  if ($ok) {
    $group = New-Object byte[] (6 + $entries.Count * 14)
    [BitConverter]::GetBytes([uint16]0).CopyTo($group, 0)
    [BitConverter]::GetBytes([uint16]1).CopyTo($group, 2)
    [BitConverter]::GetBytes([uint16]$entries.Count).CopyTo($group, 4)
    $pos = 6
    for ($i = 0; $i -lt $entries.Count; $i++) {
      $entry = $entries[$i]
      $group[$pos] = $entry.Width
      $group[$pos + 1] = $entry.Height
      $group[$pos + 2] = $entry.Colors
      $group[$pos + 3] = 0
      [BitConverter]::GetBytes([uint16]$entry.Planes).CopyTo($group, $pos + 4)
      [BitConverter]::GetBytes([uint16]$entry.BitCount).CopyTo($group, $pos + 6)
      [BitConverter]::GetBytes([uint32]$entry.Size).CopyTo($group, $pos + 8)
      [BitConverter]::GetBytes([uint16]($i + 1)).CopyTo($group, $pos + 12)
      $pos += 14
    }
    $ok = [OcbotResourceUpdater]::UpdateResource($handle, [IntPtr]14, [IntPtr]1, 0, $group, [uint32]$group.Length)
  }
} finally {
  $done = [OcbotResourceUpdater]::EndUpdateResource($handle, -not $ok)
}
if (-not $ok) { throw "UpdateResource failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
Write-Host "icon embedded: $Exe"
