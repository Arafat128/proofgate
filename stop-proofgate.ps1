$ErrorActionPreference = "Continue"
$root = "C:\Users\User\proofgate"
$pidFile = "$root\logs\proofgate.pids.json"
function Kill-Tree($processId) {
  if (-not $processId) { return }
  Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $processId } | ForEach-Object { Kill-Tree $_.ProcessId }
  Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
}
if (Test-Path $pidFile) {
  $info = Get-Content $pidFile -Raw | ConvertFrom-Json
  Kill-Tree $info.serverCmdPid
  Kill-Tree $info.webCmdPid
}
foreach ($port in 8787, 3000) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Kill-Tree $_ }
}
Write-Output "ProofGate local servers stopped"
