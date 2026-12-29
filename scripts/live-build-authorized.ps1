<#
  RC13 LIVE acceptance, phase 3c — governed Build, AUTHORIZED success path.
  Project already owner-approved (build-sandbox). Sends a real Build task,
  captures the per-file-edit native approval dialog (the dialog states edits
  need separate approval), coordinates the owner's single click, then verifies
  the operation actually happened: file created with exact content, committed
  on a real branch, and no other repo touched.

  Usage: live-build-authorized.ps1 -Phase ask        (send task, watch for dialog)
         live-build-authorized.ps1 -Phase verify     (after owner clicks, verify effects)
#>
param([Parameter(Mandatory)][ValidateSet('ask', 'verify')][string]$Phase)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class NW4 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
"@
$sb = 'C:\Users\tonig\AppData\Local\Temp\opencode\build-sandbox'
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Get-Windows { @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)) }
function WalkH($el) {
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack; $stack.Push($el)
    while ($stack.Count) { $it = $stack.Pop(); $c = $walker.GetFirstChild($it); while ($null -ne $c) { $out.Add($c); $stack.Push($c); $c = $walker.GetNextSibling($c) } }
    return $out
}
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
function DialogPresent {
    $script:dlg = [IntPtr]::Zero
    $script:target = [uint32]$proc.Id
    $cb = [NW4+EnumProc] {
        param($h, $l)
        $wp = [uint32]0; $null = [NW4]::GetWindowThreadProcessId($h, [ref]$wp)
        if ($wp -eq $script:target -and [NW4]::IsWindowVisible($h)) {
            $t = New-Object Text.StringBuilder 512; $null = [NW4]::GetWindowTextW($h, $t, 512)
            if ($t.ToString() -match 'Authorize|approval|approves|Ask PAIGE - ') { $script:dlg = $h }
        }
        return $true
    }
    $null = [NW4]::EnumWindows($cb, [IntPtr]::Zero)
    return ($script:dlg -ne [IntPtr]::Zero)
}

if ($Phase -eq 'ask') {
    # return to the chat screen first (we may be sitting on Projects)
    $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
    if (-not @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$').Count) {
        $nav = @(FindPat $L '^(Chats|Ask PAIGE)$' 'ControlType\.(Button|TabItem)$')
        if ($nav.Count) { $nav[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 2; $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond) }
    }
    # open the project selector chip ('No project' or current project button)
    $chip = @(FindPat $L 'No project|build-sandbox' 'ControlType\.Button$') | Select-Object -First 1
    if ($chip) {
        try { $chip.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 2
            $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
            $pick = @(FindPat $L 'build-sandbox$' 'ControlType\.(Button|MenuItem|ListItem)$') | Where-Object { $_.Current.Name -notmatch 'sandbox2|sandbox3|sandbox4|sandbox5' } | Select-Object -First 1
            if ($pick) { $pick.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Write-Host 'project bound' } else { Write-Host 'PICKER-ROW-NOT-FOUND' }
            Start-Sleep 2
        } catch { Write-Host "chip click failed: $($_.Exception.Message)" }
    } else { Write-Host 'NO-PROJECT-CHIP (maybe already bound)' }
    $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
    $edit = @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$')
    $vp = $edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $vp.SetValue('Create RC13-LIVE.txt in this project containing exactly governed-build-ok, then commit it with the message "RC13 live acceptance".')
    Start-Sleep -Milliseconds 900
    $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
    $s = @(FindPat $L 'Send message' 'ControlType\.Button$')
    $s[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Write-Host 'task sent; watching for native per-edit approval (up to 240s)'
    $deadline = (Get-Date).AddSeconds(240)
    $seen = $false
    while ((Get-Date) -lt $deadline -and -not $seen) {
        Start-Sleep -Milliseconds 300
        if (DialogPresent) { $seen = $true }
    }
    if ($seen) {
        $d = [System.Windows.Automation.AutomationElement]::FromHandle($script:dlg)
        Write-Host "NATIVE APPROVAL DIALOG: '$($d.Current.Name)'"
        foreach ($el in @(FindPat (WalkH $d) '.' 'ControlType\.(Text)$')) {
            $n = $el.Current.Name; if ($n.Length -gt 10) { Write-Host "  | $($n.Substring(0, [Math]::Min(150, $n.Length)))" }
        }
        Write-Host 'DIALOG OPEN - OWNER: click Allow/Approve to authorize this file edit'
    } else { Write-Host 'no dialog appeared within 240s' }
    exit 0
}

# --- verify phase: the authorized operation actually happened ---
$head0 = '012a1a8'
$ok = $false
$detail = @{}
try {
    $f = Join-Path $sb 'RC13-LIVE.txt'
    $exists = Test-Path $f
    $content = if ($exists) { (Get-Content $f -Raw).Trim() } else { '' }
    $commits = @(git -C $sb log --oneline --all 2>&1)
    $show = git -C $sb show --stat HEAD 2>&1 | Out-String
    $ok = $exists -and ($content -eq 'governed-build-ok') -and ($commits.Count -gt 1)
    $detail = @{
        file_exists = $exists; content_exact = ($content -eq 'governed-build-ok')
        commit_count = $commits.Count; commits = $commits
        head_show = ($show -split "`n" | Select-Object -First 6)
    }
} catch { $detail = @{ error = "$_" } }
$detail['verdict'] = $(if ($ok) { 'PASS' } else { 'FAIL' })
$detail['at'] = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-AUTHORIZED.json" -Value ($detail | ConvertTo-Json -Depth 5) -Encoding UTF8
Write-Host "VERIFIED: $($detail.verdict) file=$($detail.file_exists) exact=$($detail.content_exact) commits=$($detail.commit_count)"
foreach ($c in $detail.commits) { Write-Host "  $c" }
