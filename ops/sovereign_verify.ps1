$ErrorActionPreference = 'Continue'
$cfg = Get-Content "$env:APPDATA\paige-desktop\gateways.json" -Raw | ConvertFrom-Json
$base = $cfg.sovereign_base_url
Write-Host "endpoint: $base"

$cipher = [Convert]::FromBase64String($cfg.sovereign_key_protected)
$key = [Text.Encoding]::UTF8.GetString(
    [Security.Cryptography.ProtectedData]::Unprotect($cipher, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))
Write-Host ("credential: recovered in memory, {0} chars, prefix '{1}****' (never printed in full)" -f $key.Length, $key.Substring(0, [Math]::Min(4, $key.Length)))

$h = @{ Authorization = "Bearer $key" }

Write-Host ""
Write-Host "=== /models ==="
try {
    $m = Invoke-RestMethod -Uri "$base/models" -Headers $h -TimeoutSec 25
    $ids = @($m.data.id)
    Write-Host ("  advertised models: {0}" -f $ids.Count)
    $ids | ForEach-Object { Write-Host "    $_" }
} catch { Write-Host "  models FAILED: $($_.Exception.Message)"; $ids = @() }

$pick = @{ '4B' = $null; '9B' = $null; '27B' = $null }
foreach ($i in $ids) {
    $l = $i.ToLower()
    if ($l -match '4b') { $pick['4B'] = $i }
    if ($l -match '9b') { $pick['9B'] = $i }
    if ($l -match '27b') { $pick['27B'] = $i }
}

Write-Host ""
Write-Host "=== live inference ==="
foreach ($k in '4B', '9B', '27B') {
    $mid = $pick[$k]
    if (-not $mid) { Write-Host "  $k : not advertised"; continue }
    $body = @{ model = $mid; messages = @(@{ role = 'user'; content = 'Reply with exactly: SOVEREIGN-OK' }); max_tokens = 32; temperature = 0 } | ConvertTo-Json -Depth 6
    $sw = [Diagnostics.Stopwatch]::StartNew()
    try {
        $r = Invoke-RestMethod -Uri "$base/chat/completions" -Method Post -Headers ($h + @{ 'Content-Type' = 'application/json' }) -Body $body -TimeoutSec 240
        $sw.Stop()
        $txt = $r.choices[0].message.content
        Write-Host ("  {0,-4} OK  {1,6:N1}s | '{2}' | tok in/out {3}/{4}" -f $k, $sw.Elapsed.TotalSeconds, ($txt -replace '\s+', ' ').Trim(), $r.usage.prompt_tokens, $r.usage.completion_tokens)
    } catch {
        $sw.Stop()
        Write-Host ("  {0,-4} FAIL {1,6:N1}s : {2}" -f $k, $sw.Elapsed.TotalSeconds, $_.Exception.Message)
    }
}

Write-Host ""
Write-Host "=== tool calling (what sovereign_tool_models qualification needs) ==="
$tools = @(@{ type = 'function'; function = @{ name = 'calculator'; description = 'Arithmetic on integers'; parameters = @{ type = 'object'; properties = @{ a = @{ type = 'integer' }; b = @{ type = 'integer' }; op = @{ type = 'string' } }; required = @('a', 'b', 'op') } } })
foreach ($k in '9B', '27B') {
    $mid = $pick[$k]
    if (-not $mid) { continue }
    $body = @{ model = $mid; messages = @(@{ role = 'user'; content = 'Compute 27 times 4 using the calculator tool.' }); tools = $tools; max_tokens = 160; temperature = 0 } | ConvertTo-Json -Depth 12
    try {
        $r = Invoke-RestMethod -Uri "$base/chat/completions" -Method Post -Headers ($h + @{ 'Content-Type' = 'application/json' }) -Body $body -TimeoutSec 240
        $tc = $r.choices[0].message.tool_calls
        Write-Host ("  {0,-4} tool_calls returned: {1}  (finish={2})" -f $k, [bool]$tc, $r.choices[0].finish_reason)
        if ($tc) { Write-Host ("      first call: {0} args={1}" -f $tc[0].function.name, $tc[0].function.arguments) }
    } catch { Write-Host ("  {0,-4} FAILED: {1}" -f $k, $_.Exception.Message) }
}

Write-Host ""
Write-Host "=== reasoning_content (drives sovereign_reasoning_verified) ==="
foreach ($k in '9B', '27B') {
    $mid = $pick[$k]
    if (-not $mid) { continue }
    $body = @{ model = $mid; messages = @(@{ role = 'user'; content = 'If I have 3 apples and eat one, how many remain? Think it through.' }); max_tokens = 200; temperature = 0 } | ConvertTo-Json -Depth 6
    try {
        $r = Invoke-RestMethod -Uri "$base/chat/completions" -Method Post -Headers ($h + @{ 'Content-Type' = 'application/json' }) -Body $body -TimeoutSec 240
        $msg = $r.choices[0].message
        $rc = if ($msg.PSObject.Properties['reasoning_content']) { [string]$msg.reasoning_content } else { '' }
        Write-Host ("  {0,-4} reasoning_content length: {1} | answer: '{2}'" -f $k, $rc.Length, (("$($msg.content)").Trim() -replace '\s+', ' ').Substring(0, [Math]::Min(48, ("$($msg.content)").Trim().Length)))
    } catch { Write-Host ("  {0,-4} FAILED: {1}" -f $k, $_.Exception.Message) }
}

$key = $null
