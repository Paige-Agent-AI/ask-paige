$g = Get-Content "$env:APPDATA\paige-desktop\gateways.json" -Raw | ConvertFrom-Json
$base = $g.sovereign_base_url
$key = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect(
    [Convert]::FromBase64String($g.sovereign_key_protected), $null, 'CurrentUser'))
$h = @{ Authorization = "Bearer $key" }
$json = @{ Authorization = "Bearer $key"; 'Content-Type' = 'application/json' }

Write-Host "configured roster (Model Fabric): $($g.sovereign_models -join ' | ')"
Write-Host ""
Write-Host "=== advertised models ==="
$m = Invoke-RestMethod -Uri "$base/models" -Headers $h -TimeoutSec 25
$ids = @($m.data.id)
Write-Host "  count: $($ids.Count)"
$ids | ForEach-Object { Write-Host "    - $_" }

function Chat($id, $msgs, $extra) {
    $body = @{ model = $id; messages = $msgs; max_tokens = 200; temperature = 0 } + $extra
    return Invoke-RestMethod -Uri "$base/chat/completions" -Method Post -Headers $json -Body ($body | ConvertTo-Json -Depth 8) -TimeoutSec 200
}

Write-Host ""
Write-Host "=== per-model qualification (chat / tools / reasoning) ==="
foreach ($id in $ids) {
    $short = ($id -split '/')[-1]
    $row = [ordered]@{ model = $short }
    try {
        $r = Chat $id @(@{ role = 'user'; content = 'Reply with exactly: OK' }) @{}
        $row.chat = 'ok'
        $row.reply = (("$($r.choices[0].message.content)").Trim() -replace '\s+', ' ').Substring(0, [Math]::Min(18, ("$($r.choices[0].message.content)").Trim().Length))
    } catch { $row.chat = "FAIL: $($_.Exception.Message.Substring(0,[Math]::Min(60,$_.Exception.Message.Length)))"; $row.reply = '' }

    try {
        $tools = @(@{ type = 'function'; function = @{ name = 'calculator'; description = 'Arithmetic on integers'
                parameters = @{ type = 'object'; properties = @{ a = @{ type = 'integer' }; b = @{ type = 'integer' }; op = @{ type = 'string' } }
                required = @('a', 'b', 'op') } } })
        $r2 = Chat $id @(@{ role = 'user'; content = 'Compute 27 times 4 using the calculator tool.' }) @{ tools = $tools }
        $tc = $r2.choices[0].message.tool_calls
        $row.tools = if ($tc) { "yes -> $($tc[0].function.name) $($tc[0].function.arguments)" } else { 'no tool_calls' }
    } catch { $row.tools = "FAIL: $($_.Exception.Message.Substring(0,[Math]::Min(50,$_.Exception.Message.Length)))" }

    try {
        $r3 = Chat $id @(@{ role = 'user'; content = 'If I have 3 apples and eat one, how many remain? Think it through.' }) @{}
        $rc = if ($r3.choices[0].message.PSObject.Properties['reasoning_content']) { [string]$r3.choices[0].message.reasoning_content } else { '' }
        $row.reasoning = if ($rc.Length) { "yes ($($rc.Length) chars)" } else { 'none' }
    } catch { $row.reasoning = 'FAIL' }

    Write-Host ""
    Write-Host "  [$($row.model)]"
    Write-Host ("     chat      : {0}   reply='{1}'" -f $row.chat, $row.reply)
    Write-Host ("     tools     : {0}" -f $row.tools)
    Write-Host ("     reasoning : {0}" -f $row.reasoning)
}
$key = $null
