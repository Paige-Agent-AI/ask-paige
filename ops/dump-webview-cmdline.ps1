$targets = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
    Where-Object { $_.CommandLine -match 'ask-founder-reopen' } |
    Select-Object -First 2
foreach ($t in $targets) {
    Write-Output ("PID " + $t.ProcessId)
    Write-Output $t.CommandLine
    Write-Output "-----"
}
if (-not $targets) { Write-Output "NO MATCHING WEBVIEW2 PROCESSES" }
