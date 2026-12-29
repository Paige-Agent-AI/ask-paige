<#
  Bind via the REAL control: composer chip -> 'ask-project-picker' palette ->
  row BUTTON (ControlType.Button, name = folder + path). One click. Verify chip.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Runtime.InteropServices;
public class MC9 {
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
function CC($el) { try { $r = $el.Current.BoundingRectangle; if ($r.Width -le 0) { return $false }; [MC9]::Click([int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2)); return $true } catch { return $false } }
function ChipState($nodes) {
    $c = @(FindPat $nodes 'No project|desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 90 } | Select-Object -First 1
    if ($c) { return $c.Current.Name } else { return '(none)' }
}

$L = MainNodes
Write-Host "chip: $(ChipState $L)"
if ((ChipState $L) -match 'desktop-recovery') { Write-Host 'already bound'; }
else {
    # 1. open the palette from the composer chip
    $chip = @(FindPat $L 'No project' 'ControlType\.Button$') | Select-Object -First 1
    if (-not $chip) { Write-Host 'NO-CHIP'; exit 1 }
    CC $chip | Out-Null
    Start-Sleep -Milliseconds 1200
    # 2. find the palette ROW BUTTON (name = 'desktop-recovery C:\...\desktop-recovery')
    $L = MainNodes
    $palette = @(FindPat $L 'Choose a project for this chat|Project for this chat')
    Write-Host "palette title nodes: $($palette.Count)"
    $row = @(FindPat $L '^desktop-recovery C:' 'ControlType\.Button$') | Select-Object -First 1
    if (-not $row) { $row = @(FindPat $L 'desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name -match 'C:' } | Select-Object -First 1 }
    if (-not $row) { Write-Host 'NO-ROW-BUTTON'; foreach ($b in @(FindPat $L 'desktop-recovery|Browse|No project' 'ControlType\.Button$')) { Write-Host "  btn: '$($b.Current.Name)'" }; exit 1 }
    Write-Host "row: '$($row.Current.Name)'"
    CC $row | Out-Null
    Start-Sleep -Seconds 3
    $after = ChipState (MainNodes)
    Write-Host "chip after: $after"
    if ($after -notmatch 'desktop-recovery') { Write-Host 'maybe native dialog pending - check'; }
    # 3. wait out any authorization dialog resolution (owner) up to 120s
    $deadline = (Get-Date).AddSeconds(120)
    while ((Get-Date) -lt $deadline -and -not ((ChipState (MainNodes)) -match 'desktop-recovery')) { Start-Sleep 2 }
    Write-Host "final chip: $(ChipState (MainNodes))"
}
if ((ChipState (MainNodes)) -notmatch 'desktop-recovery') { Write-Host 'STILL-NOT-BOUND'; exit 1 }
Write-Host 'BOUND-OK'
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-REPO-ATTACH.json" -Value ([ordered]@{
    at=(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); repo='C:\Users\tonig\paige\work\desktop-recovery'
    bound_to_chat=$true; method='composer chip -> ask-project-picker row button'
} | ConvertTo-Json) -Encoding UTF8
