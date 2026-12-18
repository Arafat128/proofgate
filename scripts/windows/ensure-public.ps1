$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
# Start the API (and local web if needed), then the quick tunnel.
& "$root\start-proofgate.ps1"
# Wait for the API to accept connections before cloudflared fronts it.
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:8787/api/health" -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $ok = $true; break }
  } catch {}
  Start-Sleep -Milliseconds 800
}
if (-not $ok) { throw "API did not become healthy on 127.0.0.1:8787" }
& "$root\scripts\windows\start-tunnel.ps1"
Write-Output "ensure-public complete"
Write-Output "If the trycloudflare URL changed, update NEXT_PUBLIC_API_URL on the Vercel project and redeploy. See docs/runbook.md."
