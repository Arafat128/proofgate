$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$tools = Join-Path $root "tools"
$cf = Join-Path $tools "cloudflared.exe"
$logs = Join-Path $root "logs"
$urlFile = Join-Path $logs "tunnel-url.txt"
$pidFile = Join-Path $logs "tunnel.pids.json"
$errLog = Join-Path $logs "tunnel.err.log"
$outLog = Join-Path $logs "tunnel.out.log"
New-Item -ItemType Directory -Force -Path $logs, $tools | Out-Null

if (-not (Test-Path -LiteralPath $cf)) {
  Write-Output "downloading cloudflared..."
  $tmp = Join-Path $env:TEMP "cloudflared-windows-amd64.exe"
  Invoke-WebRequest -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" -OutFile $tmp -UseBasicParsing
  Move-Item -Force $tmp $cf
}
& $cf --version

function Get-TunnelUrlFromLog {
  if (-not (Test-Path -LiteralPath $errLog)) { return $null }
  $text = Get-Content -LiteralPath $errLog -Raw -ErrorAction SilentlyContinue
  if ($text -match 'https://[a-z0-9-]+\.trycloudflare\.com') { return $matches[0] }
  return $null
}

# Reuse a healthy existing tunnel if one is already running.
$existing = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -eq "cloudflared.exe" -and $_.CommandLine -match "tunnel" }
if ($existing) {
  $url = Get-TunnelUrlFromLog
  if ($url) {
    Set-Content -LiteralPath $urlFile -Value $url -Encoding utf8
    Write-Output ("tunnel already running url=" + $url)
    return
  }
}

if (Test-Path $errLog) { Clear-Content $errLog }
if (Test-Path $outLog) { Clear-Content $outLog }

$proc = Start-Process -FilePath $cf -ArgumentList @(
    "tunnel","--url","http://127.0.0.1:8787","--no-autoupdate","--protocol","http2"
  ) -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru

@{ tunnelPid = $proc.Id; startedAt = (Get-Date).ToString("s") } |
  ConvertTo-Json | Set-Content $pidFile -Encoding utf8

$url = $null
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 500
  $url = Get-TunnelUrlFromLog
  if ($url) { break }
}
if (-not $url) { throw "cloudflared started but no trycloudflare URL appeared in logs/tunnel.err.log" }
Set-Content -LiteralPath $urlFile -Value $url -Encoding utf8
Write-Output ("tunnel url=" + $url)
