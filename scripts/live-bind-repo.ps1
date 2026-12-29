<#
  Connect PAIGE to the SAME project the desktop lane works in
  (C:\Users\tonig\paige\work\desktop-recovery), verify binding, send an
  instruction turn, then watch for the native approval surfaces.
  Coordinate clicks first (InvokePattern is unsupported on these elements,
  consistent with ANT-193), pattern clicks as fallback.
#>
param([string]$ProjectRow = 'desktop-recovery')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Runtime.InteropServices;
public class MC3 {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,IntPtr e);
  public static void Click(int x,int y){ SetCursorPos(x,y); System.Threading.Thread.Sleep(150); mouse_event(2,0,0,0,IntPtr.Zero); mouse_event(4,0,0,0,IntPtr.Zero); }
}
"@
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function WalkH($el) {
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack; $stack.Push($el)
    while ($stack.Count) { $it = $stack.Pop(); $c = $walker.GetFirstChild($it); while ($null -ne $c) { $out.Add($c); $stack.Push($c); $c = $walker.GetNextSibling($c) } }
    return $out
}
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
function CC($el, $label) {
    try {
        $r = $el.Current.BoundingRectangle
        if ($r.Width -le 0) { Write-Host "  $label : zero width"; return $false }
        [MC3]::Click([int]($r.X + $r.Width/2), [int]($r.Y + $r.Height/2)); Write-Host "  $label : coord click"; return $true
    } catch { Write-Host "  $label : $($_.Exception.Message)"; return $false }
}
# 1. close any open picker (Escape), then fresh state
[System.Windows.Automation.SendKeys]::SendWait('{ESC}')
Start-Sleep -Milliseconds 600
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
# 2. open project chip
$chip = @(FindPat $L 'No project|build-sandbox|desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 60 } | Select-Object -First 1
if (-not $chip) { Write-Host 'NO-CHIP'; exit 1 }
Write-Host "chip: '$($chip.Current.Name)'"
CC $chip 'open chip' | Out-Null
Start-Sleep -Seconds 2
# 3. click project row in the picker
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$rows = @(FindPat $L "^$ProjectRow$" 'ControlType\.(Text|Button|ListItem)$')
Write-Host "row matches: $($rows.Count)"
$done = $false
foreach ($r in $rows) { if (CC $r "row '$($r.Current.Name)'") { $done = $true; break } }
if (-not $done) { Write-Host 'NO-CLICKABLE-ROW'; exit 1 }
Start-Sleep -Seconds 3
# 4. verify chip now shows the project
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$chipNow = @(FindPat $L 'No project|desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 70 } | Select-Object -First 2 | ForEach-Object { $_.Current.Name }
Write-Host "chip now: $($chipNow -join ' | ')"
Write-Host 'BIND-PHASE-DONE'
