$g = Get-Content "$env:APPDATA\paige-desktop\gateways.json" -Raw | ConvertFrom-Json
$base = $g.sovereign_base_url
$key = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect(
    [Convert]::FromBase64String($g.sovereign_key_protected), $null, 'CurrentUser'))
$json = @{ Authorization = "Bearer $key"; 'Content-Type' = 'application/json' }
$model = "/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf"

$body = @{ model = $model
  messages = @(@{ role = "user"; content = "Name the single colour of this image in one English word." })
  max_tokens = 400 } | ConvertTo-Json -Depth 6
$r = Invoke-RestMethod -Uri "$base/chat/completions" -Method Post -Headers $json -Body $body -TimeoutSec 180
$m = $r.choices[0].message
Write-Host ("CONTROL (no image) content: {0}" -f ('"' + ($m.content.Trim() -replace '\s+', ' ') + '"'))
Write-Host ("CONTROL prompt_tokens: {0}  (image runs used 75)" -f $r.usage.prompt_tokens)
$key = $null
