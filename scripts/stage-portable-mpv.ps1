param(
  [string]$SourceDir = ""
)

$ErrorActionPreference = "Stop"
$TargetDir = Join-Path $PSScriptRoot "..\resources\mpv"
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

if ($SourceDir -and (Test-Path $SourceDir)) {
  Write-Host "Copying portable mpv from $SourceDir -> $TargetDir ..."
  Copy-Item -Path (Join-Path $SourceDir "*") -Destination $TargetDir -Recurse -Force
  Write-Host "Done. Verify: $(Join-Path $TargetDir 'mpv.exe')"
  exit 0
}

# Auto-detect if mpv is in PATH on build machine and copy portable folder if applicable
$found = Get-Command mpv.exe -ErrorAction SilentlyContinue
if ($found -and (Test-Path $found.Source)) {
  $mpvFolder = Split-Path -Parent $found.Source
  Write-Host "Found local mpv at $($found.Source). Copying portable binary..."
  Copy-Item -Path $found.Source -Destination (Join-Path $TargetDir "mpv.exe") -Force
  $d3d = Join-Path $mpvFolder "d3dcompiler_47.dll"
  if (Test-Path $d3d) {
    Copy-Item -Path $d3d -Destination $TargetDir -Force
  }
  Write-Host "Staged mpv.exe into resources\mpv\mpv.exe"
  exit 0
}

Write-Host "Tip: Pass -SourceDir <path-to-extracted-mpv-x86_64> to bundle portable mpv into resources\mpv."
