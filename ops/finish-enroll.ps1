$ErrorActionPreference = 'Stop'
$store = 'C:\Users\tonig\AppData\Local\PaigeFounderConnection'
$pwsh = "$store\PowerShell-7.7.1\pwsh.exe"
$staged = "$store\FounderRelay-v2.ps1"
$app = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe'
$task = 'PAIGE-Founder-Ohio-V2'

$new = (Get-FileHash -LiteralPath $staged).Hash
$appHash = (Get-FileHash -LiteralPath $app).Hash
Write-Host "  helper digest : $new"
Write-Host "  app digest    : $($appHash.Substring(0,16)) (must be RC10 4B4E54FD)"

# SHA256::HashData is .NET 5+; use ComputeHash so this works under 5.1 too.
$arn = (aws sts get-caller-identity --profile paige-cloud --region us-east-2 --output json --query Arn --no-cli-pager | ConvertFrom-Json)
$sha = [Security.Cryptography.SHA256]::Create()
$caller = ([Convert]::ToHexString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($arn)))).ToUpperInvariant()
Write-Host "  caller sha256 : $($caller.Substring(0,16))"

Remove-Item -LiteralPath "$store\founder-v2.digest.dpapi" -Force -EA SilentlyContinue

& $pwsh -NoLogo -NoProfile -File $staged -ApprovedHelper $new -CallerArnSha256 $caller -ApprovedApp $appHash -Enroll
Write-Host "  re-enroll exit code: $LASTEXITCODE"
Write-Host "  anchor present: $(Test-Path "$store\founder-v2.digest.dpapi")"

Start-ScheduledTask -TaskName $task
$l = $null
for ($k = 0; $k -lt 12; $k++) {
    Start-Sleep -Seconds 5
    $l = Get-NetTCPConnection -State Listen -LocalPort 8000 -EA SilentlyContinue
    if ($l) { Write-Host "  port 8000 LISTENING on $($l.LocalAddress -join ',') after $((($k+1)*5))s"; break }
}
if (-not $l) { Write-Host "  port 8000 still closed after 60s" }

Write-Host "=== relay log ==="
Get-Content "$store\founder-v2.log" -Tail 6
Write-Host "=== task state ==="
(Get-ScheduledTask -TaskName $task).State
