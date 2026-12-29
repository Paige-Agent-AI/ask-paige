Write-Output "=== every Edge/WebView2 policy value that could override or block debugging flags ==="
foreach ($hive in 'HKCU:', 'HKLM:', 'HKLM:\SOFTWARE\WOW6432Node\') {
    foreach ($base in 'SOFTWARE\Policies\Microsoft\Edge', 'SOFTWARE\Policies\Microsoft\Edge\WebView2', 'SOFTWARE\Microsoft\EdgeUpdate') {
        $p = $hive + $base
        if (Test-Path $p) {
            $item = Get-Item $p
            foreach ($name in $item.GetValueNames()) {
                $val = (Get-ItemPropertyValue $p -Name $name)
                if ($name -match 'Remote|Debug|Browser|Arg|Webview|Extension|Control|Block' -or ($val | Out-String) -match 'debug') {
                    Write-Output ("  {0}\{1} = {2}" -f $p, $name, (($val | Out-String).Trim() -replace "`r?`n", "; ").Substring(0, [Math]::Min(160, (($val | Out-String).Trim()).Length)))
                }
            }
            # subkeys can hold the interesting ones
            foreach ($sub in $item.GetSubKeyNames()) {
                if ($sub -match 'WebView|Debug|Arg') { Write-Output "  subkey: $p\$sub" }
            }
        }
    }
}

Write-Output ""
Write-Output "=== supported driver availability (no downloads yet) ==="
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (Test-Path $edge) { Write-Output ("  Edge runtime version : {0}" -f (Get-Item $edge).VersionInfo.ProductVersion) } else { Write-Output "  msedge.exe : not found" }
$drv = Get-Command msedgedriver -EA SilentlyContinue
Write-Output ("  msedgedriver on PATH : {0}" -f $(if ($drv) { $drv.Source } else { 'not installed' }))
Write-Output ("  msedgedriver beside Edge: {0}" -f (Test-Path "C:\Program Files (x86)\Microsoft\Edge\Application\msedgedriver.exe"))
$td = Get-Command tauri-driver -EA SilentlyContinue
Write-Output ("  tauri-driver         : {0}" -f $(if ($td) { $td.Source } else { 'not installed' }))
$wd = Get-Command webdriver.exe,chromedriver -EA SilentlyContinue | Select-Object -First 1
Write-Output ("  chromedriver         : {0}" -f $(if ($wd) { $wd.Source } else { 'not installed' }))
Write-Output ("  WebView2 SDK package : {0}" -f (@(Get-ChildItem "$env:USERPROFILE\.cargo\registry\cache" -Recurse -Filter "webview2*" -EA SilentlyContinue).Count))

Write-Output ""
Write-Output "=== node toolchain for candidate harnesses ==="
Write-Output ("  node   : {0}" -f (node --version))
Write-Output ("  npm    : {0}" -f (npm --version))
Write-Output ("  @wdio scope installed locally: {0}" -f (@(Get-ChildItem "C:\Users\tonig\paige\work\combined52\source\node_modules\@wdio" -EA SilentlyContinue).Count))
Write-Output ("  playwright installed: {0}" -f (Test-Path "C:\Users\tonig\paige\work\combined52\source\node_modules\playwright"))
