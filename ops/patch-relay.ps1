$ErrorActionPreference = 'Stop'
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
$bak = "C:\Users\tonig\paige\ops\backups\relay-fix-$ts"
New-Item -ItemType Directory -Force -Path $bak | Out-Null

$src = 'C:\Users\tonig\OneDrive\Documents\ChatGPT\AskPAIGE\outputs\Founder-Install\FounderRelay.ps1'
$staged = 'C:\Users\tonig\AppData\Local\PaigeFounderConnection\FounderRelay-v2.ps1'
$installer = 'C:\Users\tonig\OneDrive\Documents\ChatGPT\AskPAIGE\outputs\Founder-Install\Install-PAIGE-Founder.ps1'
$store = 'C:\Users\tonig\AppData\Local\PaigeFounderConnection'
$task = 'PAIGE-Founder-Ohio-V2'

Copy-Item $src $bak\ -Force
Copy-Item $staged $bak\ -Force
Copy-Item $installer $bak\ -Force
if (Test-Path "$store\founder-v2.digest.dpapi") { Copy-Item "$store\founder-v2.digest.dpapi" "$bak\anchor.bak" -Force }
Write-Host "backups: $bak"

# ---- 1. rename the colliding function in both copies ----
foreach ($f in $src, $staged) {
    $raw = Get-Content -LiteralPath $f -Raw
    $defHits = ([regex]'function\s+Cli\(').Matches($raw).Count
    $callHits = ([regex]'\bCli\s+@\(').Matches($raw).Count
    $raw = $raw -replace 'function\s+Cli\(', 'function Invoke-AwsCli('
    $raw = $raw -replace '\bCli\s+@\(', 'Invoke-AwsCli @('
    Set-Content -LiteralPath $f -Value $raw -NoNewline -Encoding utf8
    Write-Host ("  patched {0}: {1} definition(s), {2} call site(s)" -f (Split-Path $f -Leaf), $defHits, $callHits)
}

$new = (Get-FileHash -LiteralPath $src).Hash
if ((Get-FileHash -LiteralPath $staged).Hash -ne $new) { throw 'source and staged copies diverge after patch' }
Write-Host "  new digest: $new"

# ---- 2. no other function name collides with a built-in alias ----
$calls = [regex]::Matches((Get-Content -LiteralPath $src -Raw), 'function\s+([A-Za-z0-9_-]+)\(') |
    ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
$collide = @()
foreach ($n in $calls) { if (Get-Alias -Name $n -ErrorAction SilentlyContinue) { $collide += "$n -> $((Get-Alias $n).ResolvedCommand)" } }
Write-Host ("  alias collisions among {0} function names: {1}" -f $calls.Count, $(if ($collide) { $collide -join ', ' } else { 'none' }))
if ($collide) { throw "remaining alias collision must be renamed too: $($collide -join ', ')" }

# ---- 3. update the installer's pinned helper digest ----
$iRaw = Get-Content -LiteralPath $installer -Raw
$iRaw2 = $iRaw -replace "\`$hash='[0-9A-Fa-f]{64}'", "`$hash='$new'"
if ($iRaw -eq $iRaw2) { throw 'installer hash constant not found' }
Set-Content -LiteralPath $installer -Value $iRaw2 -NoNewline -Encoding utf8
Write-Host "  installer pin updated"

# ---- 4. retire the old enrollment (anchor was sealed with the old digest in its entropy) ----
Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='pwsh.exe'" -EA SilentlyContinue |
    Where-Object { $_.CommandLine -like '*FounderRelay-v2*' } |
    ForEach-Object { Write-Host "  stopping relay PID $($_.ProcessId)"; Stop-Process -Id $_.ProcessId -Force -EA SilentlyContinue }
Start-Sleep -Seconds 2
Remove-Item -LiteralPath "$store\founder-v2.digest.dpapi" -Force -EA SilentlyContinue

# ---- 5. repoint the scheduled task argument, then re-enroll ----
$t = Get-ScheduledTask -TaskName $task
$t.Actions[0].Arguments = $t.Actions[0].Arguments -replace '-ApprovedHelper [0-9A-Fa-f]{64}', "-ApprovedHelper $new"
Set-ScheduledTask -TaskName $task -Action $t.Actions | Out-Null
Write-Host "  task argument updated"

$pwsh = "$store\PowerShell-7.7.1\pwsh.exe"
$app = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe'
$appHash = (Get-FileHash -LiteralPath $app).Hash
$arn = (aws sts get-caller-identity --profile paige-cloud --region us-east-2 --output json --query Arn --no-cli-pager | ConvertFrom-Json)
$caller = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($arn))).ToUpperInvariant()

& $pwsh -NoLogo -NoProfile -File $staged -ApprovedHelper $new -CallerArnSha256 $caller -ApprovedApp $appHash -Enroll
Write-Host "  re-enroll exit: $LASTEXITCODE"

# ---- 6. start it and watch for the listener ----
Start-ScheduledTask -TaskName $task
for ($k = 0; $k -lt 10; $k++) {
    Start-Sleep -Seconds 6
    $l = Get-NetTCPConnection -State Listen -LocalPort 8000 -EA SilentlyContinue
    if ($l) { Write-Host "  port 8000 LISTENING on $($l.LocalAddress -join ',') after $((($k+1)*6))s"; break }
}
if (-not $l) { Write-Host "  port 8000 still closed after 60s" }
Write-Host "=== relay log ==="
Get-Content "$store\founder-v2.log" -Tail 5
