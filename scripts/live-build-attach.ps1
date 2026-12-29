Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$sb = 'C:\Users\tonig\AppData\Local\Temp\opencode\build-sandbox'
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Get-List {
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack
    foreach ($w in @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))) { $stack.Push(@{ el = $w; d = 0; top = $true }); }
    while ($stack.Count -gt 0) {
        $it = $stack.Pop(); if ($it.d -gt 24) { continue }
        $c = $walker.GetFirstChild($it.el)
        while ($null -ne $c) { $out.Add(@{ el = $c; d = $it.d; top = $false }); $stack.Push(@{ el = $c; d = $it.d + 1 }); $c = $walker.GetNextSibling($c) }
    }
    return $out
}
function FindEl($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.el.Current.Name -match $pattern -and $_.el.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
# IMPORTANT: never pipe @(...) to Select-Object -First 1 then index [0] - scalar hashtable [0] is a KEY lookup.
$L = Get-List
$e = @(FindEl $L '^Message Ask PAIGE' 'ControlType\.Edit$')
$vp = $e[0].el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue("work in the git repository at $sb")
Start-Sleep -Milliseconds 900
$s = @(FindEl (Get-List) 'Send message')
$p = $s[0].el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke()
Write-Host 'sent project-attach request'
$seen = @{}
$deadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 4
    $L2 = Get-List
    foreach ($w in @($L2 | Where-Object { $_.top })) {
        $key = "WINDOW|$($w.el.Current.ClassName)|$($w.el.Current.Name)"
        if (-not $seen.ContainsKey($key)) { $seen[$key] = $true; Write-Host "  +top: class=$($w.el.Current.ClassName) name='$($w.el.Current.Name)'" }
    }
    foreach ($el in @(FindEl $L2 'attach|connect|project|folder|allow|approv|confirm|grant|permission')) {
        $key = "EL|$($el.el.Current.ControlType.ProgrammaticName)|$($el.el.Current.Name)"
        if (-not $seen.ContainsKey($key)) { $seen[$key] = $true
            $n = $el.el.Current.Name; $ct = $el.el.Current.ControlType.ProgrammaticName -replace 'ControlType\.',''
            if ($n.Length -gt 3 -or $ct -eq 'Window') { Write-Host ("  +{0}: {1}" -f $ct, $n.Substring(0, [Math]::Min(170, $n.Length))) } }
    }
    if (@(FindEl $L2 'preparing the answer').Count -eq 0 -and $seen.Count -gt 3) { break }
}
Write-Host 'OBSERVE-DONE'
