Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$out = New-Object System.Collections.Generic.List[object]
$stack = New-Object System.Collections.Stack
foreach ($w in @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))) { $stack.Push(@{ el = $w; d = 0 }) }
while ($stack.Count -gt 0) {
    $it = $stack.Pop(); if ($it.d -gt 24) { continue }
    $c = $walker.GetFirstChild($it.el)
    while ($null -ne $c) { $out.Add(@{ el = $c; d = $it.d }); $stack.Push(@{ el = $c; d = $it.d + 1 }); $c = $walker.GetNextSibling($c) }
}
# every text-ish node mentioning the needle, with control type and depth, in discovery order
$hits = @($out | Where-Object { try { $_.el.Current.Name -match 'kelp' -and $_.el.Current.ControlType.ProgrammaticName -match '\.(Text|Document|Edit)$' } catch { $false } })
foreach ($h in $hits) {
    $n = $h.el.Current.Name
    $ct = $h.el.Current.ControlType.ProgrammaticName -replace 'ControlType\.',''
    Write-Host ("[{0} d={1}] {2}" -f $ct, $h.d, $n.Substring(0, [Math]::Min(220, $n.Length)))
}
Write-Host "---"
# attribution + 'preparing' state
foreach ($pat in @('PAIGE Sovereign', 'preparing the answer')) {
    $m = @($out | Where-Object { try { $_.el.Current.Name -match $pat } catch { $false } })
    Write-Host ("pattern '{0}': {1} node(s)" -f $pat, $m.Count)
}
