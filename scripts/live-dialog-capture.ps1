<#
  Fresh-folder native dialog capture: build-sandbox2 has never been attached, so
  project_open_folder cannot reuse a session grant. Poll top-level windows every
  150ms, log every NEW window with class, and stop WITH THE DIALOG UNTOUCHED so
  the native approval surface is proven rather than assumed.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$sb = 'C:\Users\tonig\AppData\Local\Temp\opencode\build-sandbox2'
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Get-Windows { @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)) }
function Walk($el) {
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack; $stack.Push($el)
    while ($stack.Count) { $it = $stack.Pop(); $c = $walker.GetFirstChild($it); while ($null -ne $c) { $out.Add($c); $stack.Push($c); $c = $walker.GetNextSibling($c) } }
    return $out
}
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
# navigate to Projects + expand form
$L = Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not @(FindPat $L '^Add local project$').Count) {
    $nav = @(FindPat $L '^Projects$' 'ControlType\.(Button|TabItem)$')
    if ($nav.Count) { $p = $nav[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); Start-Sleep 2; $L = Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond) }
}
$alp = @(FindPat $L '^Add local project$')
if (-not $alp.Count) { Write-Host 'NO-FORM-BUTTON'; exit 1 }
try { $ec = $alp[0].GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($ec.Current.ExpandCollapseState -ne 'Expanded') { $ec.Expand() } } catch { Write-Host "expand failed: $($_.Exception.Message)"; exit 1 }
Start-Sleep 2
$L = Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$fe = @(FindPat $L 'Project folder|Choose or enter a folder path' 'ControlType\.Edit$')
if (-not $fe.Count) { Write-Host 'NO-PATH-FIELD'; exit 1 }
$vp = $fe[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $vp.SetValue($sb)
Start-Sleep -Milliseconds 700
# window baseline, then submit, then 150ms watch
$known = @{}
foreach ($w in Get-Windows) { $known["$($w.Current.ClassName)|$($w.Current.Name)"] = 1 }
$sp = @(FindPat (Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)) '^Add project$' 'ControlType\.Button$')
if (-not $sp.Count) { Write-Host 'NO-SUBMIT'; exit 1 }
$p = $sp[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke()
Write-Host 'submitted; watching windows (150ms)'
$deadline = (Get-Date).AddSeconds(45)
$capture = $null
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 150
    foreach ($w in Get-Windows) {
        $key = "$($w.Current.ClassName)|$($w.Current.Name)"
        if (-not $known.ContainsKey($key)) {
            $known[$key] = 1
            Write-Host "  NEW WINDOW: class=$($w.Current.ClassName) name='$($w.Current.Name)'"
            if ($w.Current.Name -match 'Authorize project folder|Allow access|Choose a PAIGE project folder') { $capture = $w; break }
        }
    }
    if ($capture) { break }
}
if (-not $capture) { Write-Host 'NO-DIALOG-APPEARED'; exit 1 }
Start-Sleep -Seconds 2
$inner = Walk $capture
$btns = @(FindPat $inner '.' 'ControlType\.Button$' | ForEach-Object { $_.Current.Name })
$texts = @(FindPat $inner 'Allow access|sandbox|read this folder' 'ControlType\.(Text|Hyperlink)$' | ForEach-Object { $_.Current.Name }) | Select-Object -First 4
Write-Host "DIALOG HELD OPEN: class=$($capture.Current.ClassName) title='$($capture.Current.Name)'"
Write-Host "  buttons: $($btns -join ' | ')"
foreach ($tx in $texts) { Write-Host "  text: $($tx.Substring(0, [Math]::Min(150, $tx.Length)))" }
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-DIALOG.json" -Value ([ordered]@{
    at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); folder = $sb
    class = $capture.Current.ClassName; title = $capture.Current.Name
    buttons = $btns; texts = @($texts)
    state = 'left-open-untouched'
} | ConvertTo-Json -Depth 4) -Encoding UTF8
Write-Host 'EVIDENCE WRITTEN — dialog left open on screen for owner to see'
