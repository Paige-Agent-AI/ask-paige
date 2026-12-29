<#
  Controlled DENIAL, executed by the harness (owner asked to observe).
  Creates a never-seen folder, submits it, waits for the native TaskDialog,
  polls until its buttons enumerate (earlier empty-button reads were a
  timing issue right after creation), clicks Cancel, then verifies:
  - dialog closes
  - app reports the decline
  - the folder was NOT granted (no 'ready' notice, stores unchanged)
  Escape semantics: TDF_ALLOW_DIALOG_CANCELLATION + nDefaultButton=CANCEL.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class NW5 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@
$sb = 'C:\Users\tonig\AppData\Local\Temp\opencode\build-sandbox7'
if (-not (Test-Path $sb)) { New-Item -ItemType Directory $sb | Out-Null; Set-Content "$sb\README.md" "seventh sandbox - harness-executed denial" }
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
function Snap($p) { $fi = Get-Item $p; "$($fi.LastWriteTime.Ticks)|$((Get-FileHash $p).Hash)" }
$store0 = Snap "$env:APPDATA\paige-desktop\projects.json"
$acc0 = Snap "$env:APPDATA\paige-desktop\project-access.v1.dpapi"

# submit via the real UI form
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not @(FindPat $L '^Add local project$').Count) {
    $nav = @(FindPat $L '^Projects$' 'ControlType\.(Button|TabItem)$')
    if ($nav.Count) { $nav[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 2; $L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond) }
}
$alp = @(FindPat $L '^Add local project$')
try { $ec = $alp[0].GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($ec.Current.ExpandCollapseState -ne 'Expanded') { $ec.Expand() } } catch { Write-Host "expand failed"; exit 1 }
Start-Sleep 2
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$fe = @(FindPat $L 'Project folder|Choose or enter a folder path' 'ControlType\.Edit$')
$fe[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($sb)
Start-Sleep -Milliseconds 700
$sp = @(FindPat (WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)) '^Add project$' 'ControlType\.Button$')
$sp[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
Write-Host 'submitted sandbox7; waiting for dialog'

# wait for the native dialog hwnd
$script:target = [uint32]$proc.Id
$dlgH = [IntPtr]::Zero
$cb = [NW5+EnumProc] {
    param($h, $l)
    $wp = [uint32]0; $null = [NW5]::GetWindowThreadProcessId($h, [ref]$wp)
    if ($wp -eq $script:target -and [NW5]::IsWindowVisible($h)) {
        $t = New-Object Text.StringBuilder 512; $null = [NW5]::GetWindowTextW($h, $t, 512)
        if ($t.ToString() -eq 'Ask PAIGE - Authorize project folder') { $script:dlgH = $h }
    }
    return $true
}
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and $dlgH -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 200; $script:dlgH = [IntPtr]::Zero; $null = [NW5]::EnumWindows($cb, [IntPtr]::Zero); $dlgH = $script:dlgH }
if ($dlgH -eq [IntPtr]::Zero) { Write-Host 'NO-DIALOG'; exit 1 }
Write-Host "dialog hwnd=$dlgH"
$d = [System.Windows.Automation.AutomationElement]::FromHandle($dlgH)
# poll up to 12s for buttons to enumerate
$cancel = $null
$poll = (Get-Date).AddSeconds(12)
while ((Get-Date) -lt $poll -and -not $cancel) {
    $inner = WalkH $d
    $c2 = @(FindPat $inner '^Cancel$' 'ControlType\.Button$')
    if ($c2.Count) { $cancel = $c2[0] } else { Start-Sleep -Milliseconds 400 }
}
if (-not $cancel) {
    # fallback: Escape = Cancel (TDF_ALLOW_DIALOG_CANCELLATION, default button CANCEL)
    Write-Host 'buttons did not enumerate; using Escape (Cancel semantics)'
    [System.Windows.Forms.SendKeys]::SendWait('{ESC}') 2>$null
    if ($LASTEXITCODE -ne 0) { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('{ESC}') }
}
if ($cancel) {
    $cancel.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Write-Host 'CLICKED: Cancel (harness)'
}
Start-Sleep -Seconds 4
$script:dlgH = [IntPtr]::Zero; $null = [NW5]::EnumWindows($cb, [IntPtr]::Zero)
Write-Host "dialog gone: $($script:dlgH -eq [IntPtr]::Zero)"
$L2 = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$msgs = @($L2 | Where-Object { try { $_.Current.Name -match 'declined|couldn|is ready' } catch { $false } } | ForEach-Object { $_.Current.Name }) | Select-Object -First 3
foreach ($m in $msgs) { Write-Host "  app: $($m.Substring(0, [Math]::Min(140, $m.Length)))" }
$store1 = Snap "$env:APPDATA\paige-desktop\projects.json"
$acc1 = Snap "$env:APPDATA\paige-desktop\project-access.v1.dpapi"
$denied = ($msgs -join ' ') -match 'declined' -and -not (($msgs -join ' ') -match 'sandbox7 is ready')
Write-Host "stores unchanged: $([bool]($store0 -eq $store1 -and $acc0 -eq $acc1))"
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-DENIAL.json" -Value ([ordered]@{
    verdict = $(if ($denied) { 'PASS' } else { 'CHECK' }); at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    folder = $sb; executor = 'harness-clicked-Cancel' ; dialog_closed = ($script:dlgH -eq [IntPtr]::Zero)
    app_messages = @($msgs); projects_json_unchanged = ($store0 -eq $store1); access_store_unchanged = ($acc0 -eq $acc1)
    note = 'Owner previously approved six dialogs personally; this seventh is the controlled denial they requested.'
} | ConvertTo-Json -Depth 4) -Encoding UTF8
Write-Host "DENIAL VERDICT: $(if ($denied) { 'PASS' } else { 'CHECK' })"
