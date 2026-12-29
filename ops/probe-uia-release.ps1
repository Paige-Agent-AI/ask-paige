Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$ErrorActionPreference = 'Continue'

$exe = 'C:\Users\tonig\paige\work\combined52\source\src-tauri\target\release\paige-desktop.exe'
$tmp = Join-Path $env:TEMP ('uia-fixture-' + (Get-Date -Format 'HHmmss'))
foreach ($d in 'settings','roaming','local','user','webview','temp') { New-Item -ItemType Directory -Force -Path (Join-Path $tmp $d) | Out-Null }
Set-Content -Path (Join-Path $tmp '.fixture') -Value 'ask-founder-v1' -NoNewline -Encoding ascii

$env:APPDATA = Join-Path $tmp 'roaming'
$env:LOCALAPPDATA = Join-Path $tmp 'local'
$env:USERPROFILE = Join-Path $tmp 'user'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $tmp 'webview'
$env:PAIGE_TEST_CONFIG_DIR = Join-Path $tmp 'settings'
$env:TEMP = Join-Path $tmp 'temp'
$env:TMP = Join-Path $tmp 'temp'

$p = Start-Process -FilePath $exe -PassThru
Write-Host "release artifact pid $($p.Id) (no debug endpoint, no test feature)"
Start-Sleep -Seconds 18

$cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $p.Id)
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
Write-Host ("windows visible to UIA: {0}" -f $wins.Count)

if ($wins.Count -gt 0) {
    $w = $wins[0]
    Write-Host ("window name: '{0}'" -f $w.Current.Name)

    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $stack = New-Object System.Collections.Stack
    $stack.Push(@{ el = $w; d = 0 })
    $found = New-Object System.Collections.Generic.List[string]
    $seen = 0

    while ($stack.Count -gt 0 -and $found.Count -lt 25 -and $seen -lt 4000) {
        $item = $stack.Pop()
        $seen++
        if ($item.d -gt 18) { continue }
        $child = $walker.GetFirstChild($item.el)
        while ($null -ne $child) {
            $nm = ''
            try { $nm = $child.Current.Name } catch { }
            if ($nm -and $nm.Trim()) {
                $ct = 'x'
                try { $ct = $child.Current.ControlType.ProgrammaticName } catch { }
                $found.Add(('{0} {1} :: {2}' -f $ct.Replace('ControlType.', ''), $item.d, $nm.Trim()))
            }
            $stack.Push(@{ el = $child; d = $item.d + 1 })
            $child = $walker.GetNextSibling($child)
        }
    }
    Write-Host ("named UIA elements discovered: {0}  (nodes visited {1})" -f $found.Count, $seen)
    $found | Select-Object -First 18 | ForEach-Object { Write-Host "   $_" }
}

Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
Write-Host ("debug listeners on 9223: {0}" -f (Get-NetTCPConnection -State Listen -LocalPort 9223 -EA SilentlyContinue | Measure-Object).Count)
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
