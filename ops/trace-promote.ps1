Write-Host "=== direct call trace ==="
$ErrorActionPreference = 'Stop'
try {
    & "C:\Users\tonig\paige\ops\promote.ps1" status 2>&1 | Select-Object -First 6
    Write-Host "status OK"
} catch { Write-Host "status failed: $($_.Exception.Message) at $($_.InvocationInfo.ScriptLineNumber)" }

Write-Host ""
Write-Host "=== promote verb with -Verbose-ish trap ==="
try {
    & "C:\Users\tonig\paige\ops\promote.ps1" promote -Id RC13 -GoLive "owner approved RC13 promotion" 2>&1 |
        Select-Object -First 8
} catch {
    Write-Host ("FAILED: {0}" -f $_.Exception.Message)
    Write-Host ("  line {0}: {1}" -f $_.InvocationInfo.ScriptLineNumber, $_.InvocationInfo.Line.Trim())
}
