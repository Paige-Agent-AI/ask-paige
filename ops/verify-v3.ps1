$ErrorActionPreference = 'SilentlyContinue'
$store = 'C:\Users\tonig\AppData\Local\PaigeFounderConnection'
$p = @('--profile','paige-cloud','--region','us-east-2','--output','json','--no-cli-pager')

Write-Host "=== task after enrollment ==="
$t = Get-ScheduledTask -TaskName 'PAIGE-Founder-Ohio-V2'
$i = $t | Get-ScheduledTaskInfo
Write-Host ("  state={0} last={1} result={2}" -f $t.State, $i.LastRunTime, $i.LastTaskResult)
Write-Host ("  args reference v3: {0}" -f ($t.Actions[0].Arguments -match 'FounderRelay-v3'))

Write-Host ""
Write-Host "=== relay v3 log ==="
foreach ($log in "$store\founder-v3.log", "$store\founder-v2.log") {
    if (Test-Path $log) { Write-Host "  [$log]"; Get-Content $log -Tail 4 | ForEach-Object { "     $_" } }
}

Write-Host ""
Write-Host "=== loopback ==="
$l = Get-NetTCPConnection -State Listen -LocalPort 8000
if ($l) { Write-Host ("  8000 LISTENING on {0}" -f ($l.LocalAddress -join ',')) } else { Write-Host "  8000 not listening" }

Write-Host ""
Write-Host "=== migration outcome (still the gate on 'four models') ==="
$x = aws ssm get-command-invocation --command-id e7daf575-90c6-4696-b285-ab1eaa9999b5 --instance-id i-0921992da2771dae0 @p | ConvertFrom-Json
Write-Host ("  status={0} responseCode={1}" -f $x.Status, $x.ResponseCode)
$out = "$($x.StandardOutputContent)"
if ($out) { Write-Host ("  stdout tail: " + $out.Substring([Math]::Max(0, $out.Length - 700))) } else { Write-Host "  stdout: (none yet)" }
if ($x.StandardErrorContent) { Write-Host ("  stderr: " + $x.StandardErrorContent.Substring(0, [Math]::Min(300, $x.StandardErrorContent.Length))) }

$day = aws ssm get-parameter --name "/paige/founder/v2/day/2026-12-29" @p --query "Parameter.Value" | ConvertFrom-Json
Write-Host ("  day-29: {0}" -f $day)

Write-Host ""
Write-Host "=== what the endpoint serves right now (if reachable) ==="
try {
    $g = Get-Content "$env:APPDATA\paige-desktop\gateways.json" -Raw | ConvertFrom-Json
    $cipher = [Convert]::FromBase64String($g.sovereign_key_protected)
    $key = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($cipher, $null, 'CurrentUser'))
    $m = Invoke-RestMethod -Uri "$($g.sovereign_base_url)/models" -Headers @{ Authorization = "Bearer $key" } -TimeoutSec 12
    Write-Host ("  advertised: {0}" -f (($m.data.id | ForEach-Object { $_ }) -join ' | '))
    $key = $null
} catch { Write-Host "  endpoint not reachable: $($_.Exception.Message)" }
