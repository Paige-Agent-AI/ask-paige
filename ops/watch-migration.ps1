$ErrorActionPreference = 'SilentlyContinue'
$store = 'C:\Users\tonig\AppData\Local\PaigeFounderConnection'
$pwsh = "$store\PowerShell-7.7.1\pwsh.exe"
$p = @('--profile','paige-cloud','--region','us-east-2','--output','json','--no-cli-pager')
$cmd = 'e7daf575-90c6-4696-b285-ab1eaa9999b5'
$deadline = (Get-Date).AddMinutes(42)
$last = ''

while ((Get-Date) -lt $deadline) {
    $x = aws ssm get-command-invocation --command-id $cmd --instance-id i-0921992da2771dae0 @p | ConvertFrom-Json
    $st = $x.Status
    $listening = [bool](Get-NetTCPConnection -State Listen -LocalPort 8000 -EA SilentlyContinue)
    $log = if (Test-Path "$store\founder-v2.log") { (Get-Content "$store\founder-v2.log" -Tail 1) } else { '' }
    $line = "{0}  migration={1}  port8000={2}  relay='{3}'" -f (Get-Date).ToString('HH:mm:ss'), $st, $listening, ($log -replace '^.*?\+00:00 ','')
    if ($line -ne $last) { Write-Host $line; $last = $line }

    if ($st -ne 'InProgress') {
        Write-Host ""
        Write-Host "=== migration terminated: $st ==="
        $out = "$($x.StandardOutputContent)"
        if ($out) { Write-Host ("stdout tail: " + $out.Substring([Math]::Max(0, $out.Length - 1200))) }
        if ($x.StandardErrorContent) { Write-Host ("stderr: " + $x.StandardErrorContent.Substring(0, [Math]::Min(600, $x.StandardErrorContent.Length))) }
        Write-Host ("responseCode={0}" -f $x.ResponseCode)
        break
    }
    Start-Sleep -Seconds 30
}

Write-Host ""
Write-Host "=== post-watch state ==="
Write-Host ("  port 8000 listening : {0}" -f [bool](Get-NetTCPConnection -State Listen -LocalPort 8000 -EA SilentlyContinue))
Write-Host "  relay log tail:"
Get-Content "$store\founder-v2.log" -Tail 3 | ForEach-Object { "     $_" }

if (Get-NetTCPConnection -State Listen -LocalPort 8000 -EA SilentlyContinue) {
    Write-Host ""
    Write-Host "=== models advertised by the endpoint (verified, not assumed) ==="
    & $pwsh -NoProfile -Command @'
$g = Get-Content "$env:APPDATA\paige-desktop\gateways.json" -Raw | ConvertFrom-Json
$cipher = [Convert]::FromBase64String($g.sovereign_key_protected)
$key = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($cipher, $null, 'CurrentUser'))
try {
  $m = Invoke-RestMethod -Uri "$($g.sovereign_base_url)/models" -Headers @{ Authorization = "Bearer $key" } -TimeoutSec 20
  $m.data.id | ForEach-Object { "  advertised: $_" }
  "  count: $($m.data.Count)"
} catch { "  /models FAILED: $($_.Exception.Message)" }
$key = $null
'@
}
