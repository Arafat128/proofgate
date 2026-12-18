$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$npxCmd = Get-Command npx.cmd -ErrorAction SilentlyContinue
$npx = if ($npxCmd) { $npxCmd.Source } else { "npx.cmd" }
New-Item -ItemType Directory -Force -Path "$root\logs", "$root\server\data" | Out-Null
function AlreadyListening($port) {
  return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}
# Idempotent: scheduled-task / ensure scripts can call this safely.
if (-not (AlreadyListening 8787)) {
  if (Test-Path "$root\logs\server.out.log") { Clear-Content "$root\logs\server.out.log" }
  if (Test-Path "$root\logs\server.err.log") { Clear-Content "$root\logs\server.err.log" }
  $server = Start-Process -FilePath $npx -ArgumentList @("tsx","server/src/index.ts") `
    -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput "$root\logs\server.out.log" `
    -RedirectStandardError "$root\logs\server.err.log" -PassThru
} else {
  $server = $null
}
if (-not (AlreadyListening 3000)) {
  if (Test-Path "$root\logs\web.out.log") { Clear-Content "$root\logs\web.out.log" }
  if (Test-Path "$root\logs\web.err.log") { Clear-Content "$root\logs\web.err.log" }
  $web = Start-Process -FilePath $npx -ArgumentList @("next","dev","-H","127.0.0.1","-p","3000") `
    -WorkingDirectory "$root\web" -WindowStyle Hidden `
    -RedirectStandardOutput "$root\logs\web.out.log" `
    -RedirectStandardError "$root\logs\web.err.log" -PassThru
} else {
  $web = $null
}

$pidFile = "$root\logs\proofgate.pids.json"
$prev = $null
if (Test-Path $pidFile) { $prev = Get-Content $pidFile -Raw | ConvertFrom-Json }
$serverPid = if ($server) { $server.Id } elseif ($prev) { $prev.serverCmdPid } else { $null }
$webPid = if ($web) { $web.Id } elseif ($prev) { $prev.webCmdPid } else { $null }
@{ serverCmdPid = $serverPid; webCmdPid = $webPid; startedAt = (Get-Date).ToString("s") } |
  ConvertTo-Json | Set-Content $pidFile -Encoding utf8
Write-Output "started server_pid=$serverPid web_pid=$webPid"
