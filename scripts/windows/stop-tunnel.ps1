$ErrorActionPreference = "Continue"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$pidFile = Join-Path $root "logs\tunnel.pids.json"
function Kill-Tree($processId) {
  if (-not $processId) { return }
  Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $processId } | ForEach-Object { Kill-Tree $_.ProcessId }
  Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
}
if (Test-Path $pidFile) {
  $info = Get-Content $pidFile -Raw | ConvertFrom-Json
  Kill-Tree $info.tunnelPid
}
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -eq "cloudflared.exe" } |
  ForEach-Object { Kill-Tree $_.ProcessId }
Write-Output "tunnel stopped"
