<#
  Bind the approved build-sandbox project to the chat, send the Build task,
  watch for the native per-file-edit approval dialog and report it.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class NW6 {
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
# 1. click the build-sandbox project row (exact name, not sandbox2..7)
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$row = @(FindPat $L '^build-sandbox$' 'ControlType\.(Text|Button)$')
Write-Host "row matches: $($row.Count)"
$clicked = $false
foreach ($r in $row) {
    try { $r.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $clicked = $true; Write-Host 'row invoked'; break } catch { }
}
if (-not $clicked) {
    # fallback: the project chip 'No project' -> picker -> row
    $chip = @(FindPat $L '^.\s*No project\s*.$' 'ControlType\.Button$')
    if (-not $chip.Count) { $chip = @(FindPat $L 'No project' 'ControlType\.Button$') }
    if ($chip.Count) {
        try { $chip[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Write-Host 'chip opened'; Start-Sleep 2
            $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
            $row2 = @(FindPat $L '^build-sandbox$')
            foreach ($r in $row2) { try { $r.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $clicked = $true; Write-Host 'picker row invoked'; break } catch { } }
        } catch { Write-Host "chip failed: $($_.Exception.Message)" }
    } else { Write-Host 'NO CHIP EITHER' }
}
Start-Sleep -Seconds 2
# 2. verify chip state then send task
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$chipNow = @(FindPat $L 'No project|^build-sandbox$' 'ControlType\.Button$') | ForEach-Object { $_.Current.Name } | Select-Object -First 3
Write-Host "chip now: $($chipNow -join ' / ')"
$edit = @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$')
if (-not $edit.Count) { Write-Host 'NO-COMPOSER'; exit 1 }
$vp = $edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue('Create RC13-LIVE.txt in this project containing exactly governed-build-ok, then commit it with the message "RC13 live acceptance".')
Start-Sleep -Milliseconds 900
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$s = @(FindPat $L 'Send message' 'ControlType\.Button$')
$s[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
Write-Host 'task sent with project bound; watching 240s for per-edit approval dialog'
$script:target = [uint32]$proc.Id
$deadline = (Get-Date).AddSeconds(240)
$hit = [IntPtr]::Zero
while ((Get-Date) -lt $deadline -and $hit -eq [IntPtr]::Zero) {
    Start-Sleep -Milliseconds 250
    $script:dlgH = [IntPtr]::Zero
    $cb = [NW6+EnumProc] {
        param($h, $l)
        $wp = [uint32]0; $null = [NW6]::GetWindowThreadProcessId($h, [ref]$wp)
        if ($wp -eq $script:target -and [NW6]::IsWindowVisible($h)) {
            $t = New-Object Text.StringBuilder 512; $null = [NW6]::GetWindowTextW($h, $t, 512)
            if ($t.Length -and $t.ToString() -notmatch '^Ask PAIGE$' -and $t.ToString() -notmatch 'Thread Event') { $script:dlgH = $h; $script:dlgTitle = $t.ToString() }
        }
        return $true
    }
    $null = [NW6]::EnumWindows($cb, [IntPtr]::Zero)
    if ($script:dlgH -ne [IntPtr]::Zero) { $hit = $script:dlgH; break }
}
if ($hit -ne [IntPtr]::Zero) {
    Write-Host "NATIVE DIALOG PRESENT: '$($script:dlgTitle)' hwnd=$hit"
    Write-Host 'OWNER: click Allow/Approve to authorize the file edit'
    Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-EDITDIALOG.json" -Value ([ordered]@{
        at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); title = $script:dlgTitle; hwnd = "$hit"; state = 'open-awaiting-owner'
    } | ConvertTo-Json) -Encoding UTF8
} else { Write-Host 'no dialog appeared in 240s (check chat text outcome)' }
