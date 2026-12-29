<#
  RC13 LIVE native-approval harness — deterministic capture and action on the
  TaskDialog (#32770) produced by confirm_project_access.

  Why EnumWindows first: an earlier UIA top-level scan missed the dialog because
  the raw Win32 detector (ANSI-marshaled) saw it but truncated the evidence.
  Here: EnumWindows locates the HWND by exact title, UIA.ElementFromHandle reads
  its full content, and the requested action is applied explicitly.

  Usage: live-approval.ps1 -Folder <path> -Action cancel|allow
#>
param(
    [Parameter(Mandatory)][string]$Folder,
    [Parameter(Mandatory)][ValidateSet('cancel', 'allow')][string]$Action,
    [int]$TimeoutSec = 90
)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class NW3 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
"@
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
if (-not $proc) { Write-Host 'NO-LIVE-APP'; exit 1 }
$target = [uint32]$proc.Id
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
function FindDialogHwnd {
    $script:dlg = [IntPtr]::Zero
    $cb = [NW3+EnumProc] {
        param($h, $l)
        $wp = [uint32]0; $null = [NW3]::GetWindowThreadProcessId($h, [ref]$wp)
        if ($wp -eq $script:target -and [NW3]::IsWindowVisible($h)) {
            $t = New-Object Text.StringBuilder 512; $null = [NW3]::GetWindowTextW($h, $t, 512)
            if ($t.ToString() -eq 'Ask PAIGE - Authorize project folder') { $script:dlg = $h }
        }
        return $true
    }
    $script:target = $target
    $null = [NW3]::EnumWindows($cb, [IntPtr]::Zero)
    if ($script:dlg -ne [IntPtr]::Zero) { return $script:dlg }
    return $null
}

# --- open Projects, expand form, submit $Folder ---
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not @(FindPat $L '^Add local project$').Count) {
    $nav = @(FindPat $L '^Projects$' 'ControlType\.(Button|TabItem)$')
    if ($nav.Count) { $p = $nav[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); Start-Sleep 2; $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond) }
}
$alp = @(FindPat $L '^Add local project$')
if (-not $alp.Count) { Write-Host 'NO-ADD-LOCAL-PROJECT'; exit 1 }
try { $ec = $alp[0].GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($ec.Current.ExpandCollapseState -ne 'Expanded') { $ec.Expand() } } catch { Write-Host "expand failed: $($_.Exception.Message)"; exit 1 }
Start-Sleep 2
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$fe = @(FindPat $L 'Project folder|Choose or enter a folder path' 'ControlType\.Edit$')
if (-not $fe.Count) { Write-Host 'NO-PATH-FIELD'; exit 1 }
$vp = $fe[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $vp.SetValue($Folder)
Start-Sleep -Milliseconds 700
$sp = @(FindPat (WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)) '^Add project$' 'ControlType\.Button$')
if (-not $sp.Count) { Write-Host 'NO-SUBMIT-BUTTON'; exit 1 }
$sp[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
Write-Host "submitted $Folder ; waiting for native dialog"

# --- wait for the dialog ---
$h = $null
$deadline = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $deadline -and -not $h) { Start-Sleep -Milliseconds 200; $h = FindDialogHwnd }
if (-not $h) { Write-Host 'NO-DIALOG'; exit 1 }
Write-Host "DIALOG FOUND hwnd=$h"
$d = [System.Windows.Automation.AutomationElement]::FromHandle($h)
Start-Sleep -Milliseconds 600
$inner = WalkH $d
$title = $d.Current.Name
$instr = @(FindPat $inner 'Allow access to this project' 'ControlType\.(Text|Hyperlink)$') | Select-Object -First 1
$content = @(FindPat $inner ([regex]::Escape($Folder)) 'ControlType\.(Text|Hyperlink)$') | Select-Object -First 1
$chk = @(FindPat $inner 'Remember this project' 'ControlType\.(CheckBox)$')
$btns = @(FindPat $inner '.' 'ControlType\.Button$' | ForEach-Object { $_.Current.Name })
Write-Host "  title: $title"
Write-Host "  instruction: $($instr[0].Current.Name)"
Write-Host "  content mentions folder: $($null -ne $content)"
Write-Host "  checkbox: $($chk.Count -gt 0) | buttons: $($btns -join ' | ')"
# --- act ---
$want = if ($Action -eq 'cancel') { '^Cancel$' } else { '^Allow access$' }
$btn = @(FindPat $inner $want 'ControlType\.Button$')
if (-not $btn.Count) { Write-Host "NO-$($Action.ToUpper())-BUTTON"; exit 1 }
$btn[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
Write-Host "clicked: $($btn[0].Current.Name)"
Start-Sleep -Seconds 3
$gone = $null -eq (FindDialogHwnd)
Write-Host "dialog closed: $gone"
# --- outcome ---
$L2 = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$msg = @($L2 | Where-Object { try { $_.Current.Name -match 'declined|couldn|is ready to select' } catch { $false } } | ForEach-Object { $_.Current.Name }) | Select-Object -First 2
foreach ($m in $msg) { Write-Host "  app: $($m.Substring(0, [Math]::Min(140, $m.Length)))" }
$ev = [ordered]@{
    at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); folder = $Folder; action = $Action
    dialog_title = $title; instruction = if ($instr.Count) { $instr[0].Current.Name } else { '' }
    buttons = $btns; checkbox_present = ($chk.Count -gt 0); dialog_closed = $gone; app_messages = @($msg)
}
$file = if ($Action -eq 'cancel') { 'LIVE-BUILD-DENIAL.json' } else { 'LIVE-BUILD-ALLOW.json' }
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\$file" -Value ($ev | ConvertTo-Json -Depth 4) -Encoding UTF8
Write-Host "evidence -> custody\ZONES\RC13\$file"
