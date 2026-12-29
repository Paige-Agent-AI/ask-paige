<#
  Build-mode + project binding via COORDINATE clicks.
  The ask-segment and project chip expose no Invoke/Legacy UIA pattern (an
  accessibility finding consistent with ANT-193), so pattern clicks fail while a
  real mouse click at the element rectangle works. Steps:
  1) click Build segment, 2) click project chip, 3) click build-sandbox row,
  4) verify, 5) type task and send, 6) watch for the native per-edit dialog.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class MC {
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int x; public int y; }
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  public const uint DOWN = 0x0002, UP = 0x0004;
  public static void Click(int x, int y) { SetCursorPos(x, y); System.Threading.Thread.Sleep(120); mouse_event(DOWN,0,0,0,IntPtr.Zero); mouse_event(UP,0,0,0,IntPtr.Zero); }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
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
function CoordClick($el, $label) {
    try {
        $r = $el.Current.BoundingRectangle
        if ($r.Width -le 0 -or $r.Height -le 0) { Write-Host "  $label : zero rect"; return $false }
        [MC]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
        Write-Host ("  $label : clicked @({0},{1})" -f [int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
        return $true
    } catch { Write-Host "  $label : $($_.Exception.Message)"; return $false }
}
function State($tag) {
    $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
    $seg = @($L | Where-Object { try { $_.Current.Name -match '^(Auto|Plan|Build)$' -and $_.Current.ClassName -match 'active' } catch { $false } } | ForEach-Object { $_.Current.Name })
    $chip = @(FindPat $L 'No project|build-sandbox' 'ControlType\.Button$') | ForEach-Object { $_.Current.Name } | Select-Object -First 1
    Write-Host "  [$tag] active-segment=$($seg -join ',') chip='$chip'"
    return $L
}

$L = State 'before'
# 1) Build segment
$bseg = @($L | Where-Object { try { $_.Current.Name -eq 'Build' } catch { $false } })
foreach ($b in $bseg) { if (CoordClick $b 'Build segment') { break } }
Start-Sleep 2
$L = State 'after-build-click'
# 2) project chip
$chip = @(FindPat $L 'No project' 'ControlType\.Button$') | Select-Object -First 1
if (-not $chip) { $chip = @(FindPat $L 'build-sandbox' 'ControlType\.Button$') | Select-Object -First 1 }
if ($chip) { CoordClick $chip 'project chip' | Out-Null; Start-Sleep 2
    # 3) picker row for build-sandbox (exact)
    $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
    $rows = @($L | Where-Object { try { $_.Current.Name -eq 'build-sandbox' } catch { $false } })
    foreach ($r in $rows) { if (CoordClick $r "picker row ($($r.Current.ControlType.ProgrammaticName -replace 'ControlType\.',''))") { break } }
    Start-Sleep 2
}
$L = State 'after-bind'
# 4) type + send
$edit = @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$')
if (-not $edit.Count) { Write-Host 'NO-COMPOSER'; exit 1 }
$vp = $edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue('Create RC13-LIVE.txt in this project containing exactly governed-build-ok, then commit it with the message "RC13 live acceptance".')
Start-Sleep -Milliseconds 900
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$s = @(FindPat $L 'Send message' 'ControlType\.Button$') | Select-Object -First 1
if ($s) { $s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Write-Host 'sent' } else { CoordClick (@(FindPat $L 'Send message')[0]) 'send-fallback' }
Write-Host 'watching 240s for native per-edit approval dialog'
$script:target = [uint32]$proc.Id
$deadline = (Get-Date).AddSeconds(240)
$found = $null
while ((Get-Date) -lt $deadline -and -not $found) {
    Start-Sleep -Milliseconds 250
    $script:dlgH = [IntPtr]::Zero; $script:dlgT = ''
    $cb = [MC+EnumProc] {
        param($h, $l)
        $wp = [uint32]0; $null = [MC]::GetWindowThreadProcessId($h, [ref]$wp)
        if ($wp -eq $script:target -and [MC]::IsWindowVisible($h)) {
            $t = New-Object Text.StringBuilder 512; $null = [MC]::GetWindowTextW($h, $t, 512)
            $tt = $t.ToString()
            if ($tt -and $tt -ne 'Ask PAIGE' -and $tt -notmatch 'Thread Event') { $script:dlgH = $h; $script:dlgT = $tt }
        }
        return $true
    }
    $null = [MC]::EnumWindows($cb, [IntPtr]::Zero)
    if ($script:dlgH -ne [IntPtr]::Zero) { $found = @{ hwnd = $script:dlgH; title = $script:dlgT }; break }
}
if ($found) {
    Write-Host "NATIVE DIALOG: '$($found.title)' hwnd=$($found.hwnd) - OWNER: click Allow/Approve"
    Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-EDITDIALOG.json" -Value ([ordered]@{
        at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); title = $found.title; hwnd = "$($found.hwnd)"; state = 'open-awaiting-owner'
    } | ConvertTo-Json) -Encoding UTF8
} else { Write-Host 'no dialog in 240s' }
