$g = Get-Content "$env:APPDATA\paige-desktop\gateways.json" -Raw | ConvertFrom-Json
$base = $g.sovereign_base_url
$key = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect(
    [Convert]::FromBase64String($g.sovereign_key_protected), $null, 'CurrentUser'))
$json = @{ Authorization = "Bearer $key"; 'Content-Type' = 'application/json' }
$model = "/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf"

# Two synthetic single-colour images: red and blue. If vision truly works, the answers differ.
$red  = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=="
$blue = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

foreach ($pair in @(@('red', $red), @('blue', $blue))) {
    $name = $pair[0]; $b64 = $pair[1]
    $body = @{
        model = $model
        messages = @(@{ role = "user"; content = @(
            @{ type = "text"; text = "Name the single colour of this image in one English word." },
            @{ type = "image_url"; image_url = @{ url = "data:image/png;base64,$b64" } } ) })
        max_tokens = 500
    } | ConvertTo-Json -Depth 10
    try {
        $r = Invoke-RestMethod -Uri "$base/chat/completions" -Method Post -Headers $json -Body $body -TimeoutSec 180
        $m = $r.choices[0].message
        $content = ("$($m.content)").Trim() -replace '\s+', ' '
        $reasoning = if ($m.PSObject.Properties['reasoning_content']) { "$($m.reasoning_content)" } else { '' }
        Write-Host ("  sent={0,-4} -> content='{1}' | reasoning={2} chars | prompt_tokens={3}" -f `
            $name, $content, $reasoning.Length, $r.usage.prompt_tokens)
    } catch { Write-Host ("  sent={0,-4} -> FAILED: {1}" -f $name, $_.Exception.Message) }
}

Write-Host ""
Write-Host "=== control: same prompt, NO image (should be unable to name a colour) ==="
$body = @{ model = $model; messages = @(@{ role = "user"; content = "Name the single colour of this image in one English word." }); max_tokens = 400 } | ConvertTo-Json -Depth 6
try {
    $r = Invoke-RestMethod -Uri "$base/chat/completions" -Method Post -Headers $json -Body $body -TimeoutSec 180
    Write-Host ("  content='{0}' | prompt_tokens={1}" -f ((" $r.choices[0].message.content ").Trim() -replace '\s+',' '), $r.usage.prompt_tokens)
} catch { Write-Host "  FAILED: $($_.Exception.Message)" }
$key = $null
