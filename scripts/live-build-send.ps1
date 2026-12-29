Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class MC2 {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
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
# wait for enabled composer
$edit = $null
$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline -and -not $edit) {
    Start-Sleep -Milliseconds 800
    $cand = @(FindPat (WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)) '^Message Ask PAIGE' 'ControlType\.Edit$')
    if ($cand.Count -and $cand[0].Current.Enabled) { $edit = $cand[0] }
}
if (-not $edit) { Write-Host 'composer never enabled'; exit 1 }
$vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue('Create RC13-LIVE.txt in this project containing exactly governed-build-ok, then commit it with the message "RC13 live acceptance".')
Start-Sleep -Milliseconds 900
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$s = @(FindPat $L 'Send message' 'ControlType\.Button$') | Select-Object -First 1
if ($s -and $s.Current.Enabled) { $s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Write-Host 'sent (invoke)' } else {
    $r = $s.Current.BoundingRectangle
    Add-Type -MemberDefinition 'using System;using System.Runtime.InteropServices;public class C{[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint dx,uint dy,uint d,IntPtr e);}' -Name UM -Namespace U2
    [U2.C]::SetCursorPos([int]($r.X + $r.Width/2), [int]($r.Y + $r.Height/2)); Start-Sleep -Milliseconds 120
    [U2.C]::mouse_event(2,0,0,0,[IntPtr]::Zero); [U2.C]::mouse_event(4,0,0,0,[IntPtr]::Zero)
    Write-Host 'sent (coord)'
}
Write-Host 'watching 240s for native per-edit approval'
$script:target = [uint32]$proc.Id
$deadline2 = (Get-Date).AddSeconds(240)
$found = $null
while ((Get-Date) -lt $deadline2 -and -not $found) {
    Start-Sleep -Milliseconds 250
    $script:dlgH = [IntPtr]::Zero; $script:dlgT = ''
    $cb = [MC2+EnumProc] {
        param($h, $l)
        $wp = [uint32]0; $null = [MC2]::GetWindowThreadProcessId($h, [ref]$wp)
        if ($wp -eq $script:target -and [MC2]::IsWindowVisible($h)) {
            $t = New-Object Text.StringBuilder 512; $null = [MC2]::GetWindowTextW($h, $t, 512)
            $tt = $t.ToString()
            if ($tt -and $tt -ne 'Ask PAIGE' -and $tt -notmatch 'Thread Event') { $script:dlgH = $h; $script:dlgT = $tt }
        }
        return $true
    }
    $null = [MC2]::EnumWindows($cb, [IntPtr]::Zero)
    if ($script:dlgH -ne [IntPtr]::Zero) { $found = @{ h = $script:dlgH; t = $script:dlgT }; break }
}
if ($found) {
    Write-Host "NATIVE DIALOG: '$($found.t)' hwnd=$($found.h) - OWNER: click Allow/Approve"
    Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-EDITDIALOG.json" -Value ([ordered]@{
        at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); title = $found.t; hwnd = "$($found.h)"; state = 'open-awaiting-owner'
    } | ConvertTo-Json) -Encoding UTF8
} else { Write-Host 'no dialog in 240s' }
