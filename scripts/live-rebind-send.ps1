<#
  State-aware rebind: verify screen, bind desktop-recovery ONLY if chip says
  'No project', confirm the chip BEFORE sending, then send the instruction.
  Never double-clicks a row that is already bound.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Runtime.InteropServices;
public class MC8 {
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
function MainNodes { WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond) }
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
function CC($el) { try { $r = $el.Current.BoundingRectangle; if ($r.Width -le 0) { return $false }; [MC8]::Click([int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2)); return $true } catch { return $false } }

# A. ensure chat view
for ($g = 0; $g -lt 3; $g++) {
    $L = MainNodes
    if (@(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$').Count) { break }
    $back = @(FindPat $L '^Back to chat$' 'ControlType\.Button$') | Select-Object -First 1
    if ($back) { CC $back | Out-Null; Write-Host 'back to chat'; Start-Sleep 2 } else { break }
}
# B. chip state
function ChipText {
    $c = @(FindPat (MainNodes) 'No project|desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 60 } | Select-Object -First 1
    if ($c) { return $c.Current.Name }
    return ''
}
$t = ChipText
Write-Host "chip: '$t'"
if ($t -notmatch 'desktop-recovery') {
    $chip = @(FindPat (MainNodes) 'No project' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 60 } | Select-Object -First 1
    if ($chip) {
        CC $chip | Out-Null; Start-Sleep 2
        $row = @(FindPat (MainNodes) '^desktop-recovery$') | Select-Object -First 1
        if ($row) { CC $row | Out-Null; Write-Host 'row clicked once'; Start-Sleep 3 }
        else { Write-Host 'no row; escape'; [MC8]::Click(1,1) | Out-Null }
    }
    $t = ChipText
    Write-Host "chip after: '$t'"
}
if ($t -notmatch 'desktop-recovery') { Write-Host 'BIND-NOT-CONFIRMED'; exit 1 }
# C. composer must be settable, retry then send
$edit = $null
$d0 = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $d0 -and -not $edit) {
    $c = @(FindPat (MainNodes) '^Message Ask PAIGE' 'ControlType\.Edit$') | Select-Object -First 1
    if ($c) { try { $vp = $c.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $null = $vp; $edit = $c } catch { } }
    if (-not $edit) { Start-Sleep -Milliseconds 800 }
}
if (-not $edit) { Write-Host 'COMPOSER-NEVER-SETTABLE'; exit 1 }
$vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue("You are connected to the desktop-recovery project. Two tasks: (1) read paige-live/INSTRUCTIONS.md and reply with the operating boundaries it gives you as a short list; (2) list the files currently in paige-live/.")
Start-Sleep -Milliseconds 900
$L = MainNodes
$s = @(FindPat $L 'Send message' 'ControlType\.Button$') | Select-Object -First 1
$ok = $false
try { $p = $s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); $ok = $true } catch { $ok = CC $s }
Write-Host "sent: $ok"
Write-Host 'watching reply 180s (tools evidence: she should now READ files)'
$deadline = (Get-Date).AddSeconds(180)
$seen = $false
while ((Get-Date) -lt $deadline -and -not $seen) {
    Start-Sleep -Seconds 4
    $L = MainNodes
    if (@(FindPat $L 'INSTRUCTIONS.md|paige-live').Count) {
        $busy = @(FindPat $L 'preparing the answer').Count
        if (-not $busy) { $seen = $true }
    }
}
Write-Host "reply-landed: $seen"
foreach ($el in @(FindPat (MainNodes) 'paige-live|operating|boundaries|ASSIGNMENT|INSTRUCTIONS' 'ControlType\.Text$' | Select-Object -First 6)) {
    $n = $el.Current.Name; Write-Host "  | $($n.Substring(0,[Math]::Min(160,$n.Length)))"
}
