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
Write-Host "title: $($proc.MainWindowTitle)"
Write-Host "=== editable/document elements ==="
foreach ($h in @($out | Where-Object { try { $_.el.Current.ControlType.ProgrammaticName -match '\.(Edit|Document)$' } catch { $false } })) {
    $n = $h.el.Current.Name
    $ct = $h.el.Current.ControlType.ProgrammaticName -replace 'ControlType\.',''
    $vp = try { $null = $h.el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); 'VP' } catch { '--' }
    Write-Host ("[{0} {1} d={2}] '{3}'" -f $ct, $vp, $h.d, $n.Substring(0, [Math]::Min(90, $n.Length)))
}
Write-Host "=== mode buttons ==="
foreach ($h in @($out | Where-Object { try { $_.el.Current.Name -match '^(Auto|Plan|Build)$' } catch { $false } })) {
    $inv = try { $null = $h.el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); 'invokable' } catch { 'not-invokable' }
    $tg = try { $p = $h.el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern); "toggle=$($p.Current.ToggleState)" } catch { 'no-toggle' }
    $legacy = try { $null = $h.el.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern); 'legacy' } catch { 'no-legacy' }
    Write-Host ("'{0}' d={1} {2} {3} class={4}" -f $h.el.Current.Name, $h.d, $inv, "$tg/$legacy", $h.el.Current.ClassName)
}
