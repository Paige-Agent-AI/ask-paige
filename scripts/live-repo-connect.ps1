<#
  Connect PAIGE to the desktop-recovery repo THROUGH HER OWN GOVERNED FLOW:
  ask her to work in the path -> she calls chat_folder_access -> native
  'Ask PAIGE - Authorize project folder' dialog -> Owner clicks Allow ->
  project bound -> instruct the scoped task -> per-edit approval -> verify.
#>
param([ValidateSet('attach','task')][string]$Phase = 'attach')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class MC4 {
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
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
function SendTask($text) {
    $edit = $null
    $d0 = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $d0 -and -not $edit) {
        $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
        $cand = @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$') | Select-Object -First 1
        if ($cand) { try { $null = $cand.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $edit = $cand } catch { } }
        if (-not $edit) { Start-Sleep -Milliseconds 700 }
    }
    if (-not $edit) { Write-Host 'no usable composer'; return $false }
    $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($text)
    Start-Sleep -Milliseconds 900
    $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
    $s = @(FindPat $L 'Send message' 'ControlType\.Button$') | Select-Object -First 1
    try { $s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {
        $r = $s.Current.BoundingRectangle; [MC4]::Click([int]($r.X+$r.Width/2), [int]($r.Y+$r.Height/2))
    }
    Write-Host 'sent'
    return $true
}
function WaitDialog($seconds, $titlePattern) {
    $script:target = [uint32]$proc.Id
    $script:titlePat = $titlePattern
    $deadline = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 250
        $script:dlgH = [IntPtr]::Zero; $script:dlgT = ''
        $cb = [MC4+EnumProc] {
            param($h, $l)
            $wp = [uint32]0; $null = [MC4]::GetWindowThreadProcessId($h, [ref]$wp)
            if ($wp -eq $script:target -and [MC4]::IsWindowVisible($h)) {
                $t = New-Object Text.StringBuilder 512; $null = [MC4]::GetWindowTextW($h, $t, 512)
                $tt = $t.ToString()
                if ($tt -and $tt -ne 'Ask PAIGE' -and $tt -notmatch 'Thread Event' -and $tt -match $script:titlePat) { $script:dlgH = $h; $script:dlgT = $tt }
            }
            return $true
        }
        $null = [MC4]::EnumWindows($cb, [IntPtr]::Zero)
        if ($script:dlgH -ne [IntPtr]::Zero) { return @{ h = $script:dlgH; t = $script:dlgT } }
    }
    return $null
}

if ($Phase -eq 'attach') {
    $ok = SendTask "work in the project folder $repo - read paige-live/INSTRUCTIONS.md first and confirm your operating boundaries"
    if (-not $ok) { exit 1 }
    $d = WaitDialog 180 'Authorize project folder'
    if ($d) {
        Write-Host "NATIVE AUTHORIZATION DIALOG: '$($d.t)' hwnd=$($d.h) - OWNER: click Allow access"
        Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-REPO-ATTACH.json" -Value ([ordered]@{
            at=(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); repo=$repo; dialog=$d.t; hwnd="$($d.h)"; state='open-awaiting-owner'
        } | ConvertTo-Json) -Encoding UTF8
    } else { Write-Host 'no authorization dialog within 180s' }
    exit 0
}

# task phase: repo should be bound now; verify chip, then send the scoped write task
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$chip = @(FindPat $L 'desktop-recovery|No project' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 70 } | Select-Object -First 1 | ForEach-Object { $_.Current.Name }
Write-Host "chip: $chip"
$ok = SendTask 'Following paige-live/INSTRUCTIONS.md: create paige-live/acknowledged.md stating you accepted these operating boundaries, and commit it to this branch.'
if (-not $ok) { exit 1 }
$d = WaitDialog 240 '.'
if ($d) {
    Write-Host "NATIVE DIALOG: '$($d.t)' hwnd=$($d.h) - OWNER: click Allow/Approve for the file edit"
    Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-EDITDIALOG.json" -Value ([ordered]@{
        at=(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); repo=$repo; dialog=$d.t; hwnd="$($d.h)"; state='open-awaiting-owner'
    } | ConvertTo-Json) -Encoding UTF8
} else { Write-Host 'no dialog within 240s' }
