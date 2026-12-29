<#
  Decisive test with an untouched folder (build-sandbox3):
  - Observer A: UIA top-level enumeration (150ms)
  - Observer B: raw Win32 EnumWindow via user32 (100ms) — completely independent of UIA
  - Watcher C: project-access.lock / .dpapi / projects.json / chats.json mtimes
  If the native dialog exists at all, B will catch it even if A cannot.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class NW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
"@
$sb = 'C:\Users\tonig\AppData\Local\Temp\opencode\build-sandbox3'
if (-not (Test-Path $sb)) { New-Item -ItemType Directory $sb | Out-Null; Set-Content "$sb\README.md" "third isolation sandbox" }
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
$pid32 = [uint32]$proc.Id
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
function WalkRoot {
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack
    foreach ($w in @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition))) { $stack.Push($w) }
    while ($stack.Count) { $it = $stack.Pop(); $c = $walker.GetFirstChild($it); while ($null -ne $c) { $out.Add($c); $stack.Push($c); $c = $walker.GetNextSibling($c) } }
    return $out
}
$script:targetPid = $pid32
function Win32WindowsForPid($targetPid) {
    $script:targetPid = [uint32]$targetPid
    $found = New-Object System.Collections.Generic.List[string]
    $script:foundList = $found
    $cb = [NW+EnumProc] {
        param($h, $l)
        $wp = [uint32]0; [void][NW]::GetWindowThreadProcessId($h, [ref]$wp)
        if ($wp -eq $script:targetPid) {
            if ([NW]::IsWindowVisible($h)) {
                $t = New-Object Text.StringBuilder 256; $null = [NW]::GetWindowTextW($h, $t, 256)
                $c = New-Object Text.StringBuilder 256; $null = [NW]::GetClassNameW($h, $c, 256)
                if ($t.Length -and $c.Length) { $script:foundList.Add("$($c.ToString())|$($t.ToString())") }
            }
        }
        return $true
    }
    $null = [NW]::EnumWindows($cb, [IntPtr]::Zero)
    return $found
}
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
# --- open form and submit ---
$L = Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not @(FindPat $L '^Add local project$').Count) {
    $nav = @(FindPat $L '^Projects$' 'ControlType\.(Button|TabItem)$')
    if ($nav.Count) { $p = $nav[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); Start-Sleep 2; $L = Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond) }
}
$alp = @(FindPat $L '^Add local project$')
try { $ec = $alp[0].GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($ec.Current.ExpandCollapseState -ne 'Expanded') { $ec.Expand() } } catch { Write-Host "expand fail: $($_.Exception.Message)"; exit 1 }
Start-Sleep 2
$L = Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$fe = @(FindPat $L 'Project folder|Choose or enter a folder path' 'ControlType\.Edit$')
$vp = $fe[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $vp.SetValue($sb)
Start-Sleep -Milliseconds 700
$known = @{}
foreach ($w in Get-Windows) { $known["$($w.Current.ClassName)|$($w.Current.Name)"] = 1 }
foreach ($k in (Win32WindowsForPid $pid32)) { $known["W32|$k"] = 1 }
$sp = @(FindPat (Walk $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)) '^Add project$' 'ControlType\.Button$')
Write-Host "submit button state: enabled=$($sp[0].Current.Enabled) name='$($sp[0].Current.Name)'"
$p = $sp[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke()
Write-Host 'submitted; dual-watching 40s'
$deadline = (Get-Date).AddSeconds(40)
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 100
    foreach ($w in Get-Windows) {
        $key = "UIA|$($w.Current.ClassName)|$($w.Current.Name)"
        if (-not $known.ContainsKey($key)) { $known[$key] = 1; Write-Host "  +UIA: $key" }
    }
    foreach ($k in (Win32WindowsForPid $pid32)) {
        $key = "W32|$k"
        if (-not $known.ContainsKey($key)) { $known[$key] = 1; Write-Host "  +W32: $k" }
    }
}
Write-Host "=== outcome check ==="
powershell -NoProfile -Command "Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase; exit 0" 2>$null | Out-Null
