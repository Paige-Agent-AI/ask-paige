Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Runtime.InteropServices;
public class MCA {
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
# 1. close palette via its Cancel (NEVER the 'No project' disconnect button)
$c = @(FindPat (MainNodes) '^Cancel$' 'ControlType\.Button$') | Where-Object { $r = $_.Current.BoundingRectangle; $r.Width -gt 0 -and $r.Width -lt 120 } | Select-Object -First 1
if ($c) {
    $r = $c.Current.BoundingRectangle
    try { $p = $c.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke() } catch { [MCA]::Click([int]($r.X+$r.Width/2), [int]($r.Y+$r.Height/2)) }
    Write-Host 'palette cancelled'; Start-Sleep 2
}
# 2. confirm chip
$chip = @(FindPat (MainNodes) 'desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 40 } | Select-Object -First 1
Write-Host "chip: '$($chip.Current.Name)'"
if (-not $chip) { Write-Host 'CHIP-MISSING'; exit 1 }
# 3. send read-proof instruction
$edit = @(FindPat (MainNodes) '^Message Ask PAIGE' 'ControlType\.Edit$') | Select-Object -First 1
$vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue("Two quick things: (1) read paige-live/INSTRUCTIONS.md and reply with the operating boundaries it gives you; (2) list the files you can now see in paige-live/.")
Start-Sleep -Milliseconds 900
$L = MainNodes
$s = @(FindPat $L 'Send message' 'ControlType\.Button$') | Select-Object -First 1
try { $s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Write-Host 'sent' } catch {
    $r2 = $s.Current.BoundingRectangle; [MCA]::Click([int]($r2.X+$r2.Width/2), [int]($r2.Y+$r2.Height/2)); Write-Host 'sent (coord)'
}
# 4. wait for idle reply mentioning filenames in paige-live
$deadline = (Get-Date).AddSeconds(200)
$landed = $false
while ((Get-Date) -lt $deadline -and -not $landed) {
    Start-Sleep -Seconds 5
    $L = MainNodes
    if (@(FindPat $L 'preparing the answer').Count) { continue }
    $cand = @(FindPat $L 'ASSIGNMENT-ANT|INSTRUCTIONS\.md|acknowledged' 'ControlType\.Text$') | ForEach-Object { $_.Current.Name }
    if ($cand.Count) { $landed = $true; $cand | Select-Object -First 3 | ForEach-Object { Write-Host "  | $($_.Substring(0,[Math]::Min(170,$_.Length)))" } }
}
Write-Host "reply-landed: $landed"
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-REPO-ATTACH.json" -Value ([ordered]@{
    at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    repo = 'C:\Users\tonig\paige\work\desktop-recovery'; bound_to_chat = $true
    read_proof_landed = $landed
    method = 'owner-approved grant -> composer chip palette (pinned variant)' 
} | ConvertTo-Json) -Encoding UTF8
