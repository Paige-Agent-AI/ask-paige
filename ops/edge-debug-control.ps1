$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
$dir = Join-Path $env:TEMP ("edge-debug-" + (Get-Date -Format 'HHmmss'))
New-Item -ItemType Directory -Force -Path $dir | Out-Null

Write-Host "=== control test: stock Edge with remote debugging (isolates our app vs the machine) ==="
$p = Start-Process -FilePath $edge -ArgumentList @(
    "--remote-debugging-port=0", "--user-data-dir=$dir", "--no-first-run", "--no-default-browser-check", "about:blank"
) -PassThru
Start-Sleep -Seconds 10

$portFile = Join-Path $dir "DevToolsActivePort"
if (Test-Path $portFile) {
    $port = (Get-Content $portFile -First 1).Trim()
    Write-Host "  DevToolsActivePort WRITTEN -> port $port"
    try {
        $v = Invoke-WebRequest "http://127.0.0.1:$port/json/version" -UseBasicParsing -TimeoutSec 8
        Write-Host "  CDP endpoint responds: HTTP $($v.StatusCode)"
        Write-Host ("  banner: " + $v.Content.Substring(0, [Math]::Min(150, $v.Content.Length)))
    } catch { Write-Host "  CDP endpoint FAILED: $($_.Exception.Message)" }
} else {
    Write-Host "  DevToolsActivePort NOT written by stock Edge either"
    Write-Host "  dir contents: $((Get-ChildItem $dir -EA SilentlyContinue | Select-Object -First 10 | ForEach-Object { $_.Name }) -join ', ')"
}

Write-Host ""
Write-Host "=== same test against the WebView2 runtime binary directly ==="
$wv = "C:\Program Files (x86)\Microsoft\EdgeWebView\Application\159.0.4402.78\msedgewebview2.exe"
Write-Host "  webview2 runtime present: $(Test-Path $wv)"
$wd = Join-Path $env:TEMP ("wv-debug-" + (Get-Date -Format 'HHmmss'))
New-Item -ItemType Directory -Force -Path $wd | Out-Null
try {
    $q = Start-Process -FilePath $wv -ArgumentList @(
        "--remote-debugging-port=0", "--user-data-dir=$wd", "--noerrdialogs", "about:blank"
    ) -PassThru -ErrorAction Stop
    Start-Sleep -Seconds 8
    Write-Host "  launched pid $($q.Id); exited: $($q.HasExited)"
    $found = Get-ChildItem $wd -Recurse -Filter DevToolsActivePort -EA SilentlyContinue
    Write-Host "  DevToolsActivePort under WebView2 dir: $(if ($found) { $found.FullName } else { 'none' })"
    if (-not $q.HasExited) { Stop-Process -Id $q.Id -Force -EA SilentlyContinue }
} catch { Write-Host "  direct launch not supported this way: $($_.Exception.Message)" }

Get-Process msedge -EA SilentlyContinue | Where-Object { $_.StartTime -gt (Get-Date).AddMinutes(-2) } | Stop-Process -Force -EA SilentlyContinue
Remove-Item $dir -Recurse -Force -EA SilentlyContinue
Remove-Item $wd -Recurse -Force -EA SilentlyContinue
Write-Host ""
Write-Host "cleanup done"
