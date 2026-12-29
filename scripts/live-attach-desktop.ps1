<#
  Bind desktop-recovery to PAIGE's chat, end to end:
  1) Projects -> Add local project -> path -> submit  (fires the native dialog)
  2) OWNER clicks Allow (only human step)
  3) back to chat, coordinate-click chip, coordinate-click desktop-recovery row
  4) verify chip bound; re-send the boundary + task instruction
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class MC7 {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,IntPtr e);
  public static void Click(int x,int y){ SetCursorPos(x,y); System.Threading.Thread.Sleep(150); mouse_event(2,0,0,0,IntPtr.Zero); mouse_event(4,0,0,0,IntPtr.Zero); }
}
"@
$repo = 'C:\Users\tonig\paige\work\desktop-recovery'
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
function CC($el) {
    try {
        $r = $el.Current.BoundingRectangle
        if ($r.Width -le 0) { return $false }
        [MC7]::Click([int]($r.X + $r.Width/2), [int]($r.Y + $r.Height/2)); return $true
    } catch { return $false }
}
function TryInvoke($el) {
    try { $p = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); return $true } catch { return CC $el }
}

# 1. navigate to Projects (coordinate or invoke)
$L = MainNodes
$nav = @(FindPat $L '^Projects$' 'ControlType\.Button$') | Select-Object -First 1
if ($nav) { TryInvoke $nav | Out-Null; Write-Host 'nav Projects'; Start-Sleep 2 } else { Write-Host 'WARN: no Projects nav' }

# 2. expand Add local project
$L = MainNodes
$alp = @(FindPat $L '^Add local project$') | Select-Object -First 1
if (-not $alp) { Write-Host 'NO-ADD-LOCAL'; exit 1 }
try { $ec = $alp.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($ec.Current.ExpandCollapseState -ne 'Expanded') { $ec.Expand(); Write-Host 'form expanded' } } catch { CC $alp | Out-Null; Write-Host 'form coord-clicked' }
Start-Sleep 2

# 3. fill path + submit
$L = MainNodes
$fe = @(FindPat $L 'Project folder|Choose or enter a folder path' 'ControlType\.Edit$') | Select-Object -First 1
if (-not $fe) { Write-Host 'NO-PATH-FIELD'; exit 1 }
$fe.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($repo)
Start-Sleep -Milliseconds 800
$L = MainNodes
$sp = @(FindPat $L '^Add project$' 'ControlType\.Button$') | Select-Object -First 1
if (-not $sp) { Write-Host 'NO-SUBMIT'; exit 1 }
TryInvoke $sp | Out-Null
Write-Host "submitted $repo - OWNER: click ALLOW on the native authorization dialog (3 min window)"

# 4. wait up to 180s for dialog to appear AND be resolved (owner click), then for ready text
$deadline = (Get-Date).AddSeconds(180)
$ready = $false
$dialogSeen = $false
$script:target = [uint32]$proc.Id
while ((Get-Date) -lt $deadline -and -not $ready) {
    Start-Sleep -Seconds 2
    $script:dlgH = [IntPtr]::Zero
    $cb = [MC7+EnumProc] {
        param($h, $l)
        $wp = [uint32]0; $null = [MC7]::GetWindowThreadProcessId($h, [ref]$wp)
        if ($wp -eq $script:target -and [MC7]::IsWindowVisible($h)) {
            $t = New-Object Text.StringBuilder 512; $null = [MC7]::GetWindowTextW($h, $t, 512)
            if ($t.ToString() -match 'Authorize project folder') { $script:dlgH = $h }
        }
        return $true
    }
    $null = [MC7]::EnumWindows($cb, [IntPtr]::Zero)
    if ($script:dlgH -ne [IntPtr]::Zero) { $dialogSeen = $true; continue }
    # dialog resolved: check ready text
    $txt = @(FindPat (MainNodes) 'desktop-recovery is ready') 
    if ($txt.Count) { $ready = $true }
}
Write-Host "dialog seen=$dialogSeen granted=$ready"
if (-not $ready) { Write-Host 'GRANT-NOT-CONFIRMED'; exit 1 }
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-REPO-ATTACH.json" -Value ([ordered]@{
    at=(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); repo=$repo
    dialog_seen=$dialogSeen; granted_owner_approved=$ready
} | ConvertTo-Json) -Encoding UTF8

# 5. back to chat
$L = MainNodes
$back = @(FindPat $L '^Back to chat$' 'ControlType\.Button$') | Select-Object -First 1
if ($back) { TryInvoke $back | Out-Null; Write-Host 'back to chat'; Start-Sleep 2 }

# 6. chip -> desktop-recovery row (coordinate clicks; patterns unsupported here per ANT-193)
$chip = @(FindPat (MainNodes) 'No project|build-sandbox|desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 60 } | Select-Object -First 1
if ($chip) { CC $chip | Out-Null; Write-Host "chip '$($chip.Current.Name)' opened"; Start-Sleep 2 }
$row = @(FindPat (MainNodes) '^desktop-recovery$') | Select-Object -First 1
if (-not $row) { $row = @(FindPat (MainNodes) 'desktop-recovery') | Where-Object { $_.Current.Name.Length -lt 60 } | Select-Object -First 1 }
if ($row) { CC $row | Out-Null; Write-Host "row '$($row.Current.Name)' clicked"; Start-Sleep 3 } else { Write-Host 'NO-REPO-ROW-IN-PICKER'; exit 1 }

# 7. verify chip bound
$chip2 = @(FindPat (MainNodes) 'desktop-recovery|No project' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 70 } | Select-Object -First 1
Write-Host "chip now: '$($chip2.Current.Name)'"

# 8. send the instruction (read-only first)
$L = MainNodes
$edit = @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$') | Select-Object -First 1
$vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue("You are now connected to the desktop-recovery project. First: read paige-live/INSTRUCTIONS.md and state the operating boundaries it gives you in one short list. Then: list the files in paige-live/.")
Start-Sleep -Milliseconds 900
$L = MainNodes
$s = @(FindPat $L 'Send message' 'ControlType\.Button$') | Select-Object -First 1
TryInvoke $s | Out-Null
Write-Host 'instruction sent'
