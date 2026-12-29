<#
  RC13 LIVE acceptance, phase 3b — governed Build native DENIAL.
  Uses the real UI: expand 'Add local project' (ExpandCollapse, not Invoke),
  set the path field, submit; catch the native TaskDialog and click Cancel.
  Verifies from the app's own storage that nothing was granted afterwards
  (projects.json + project-access.v1.dpapi unchanged) and the sandbox untouched.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$sb = 'C:\Users\tonig\AppData\Local\Temp\opencode\build-sandbox'
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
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
function MainList { $out = @(); foreach ($w in Get-Windows) { if ($w.Current.ClassName -eq 'Tauri Window') { $out += Walk $w } }; return $out }
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
function Snap($path) { $fi = Get-Item $path; "$($fi.LastWriteTime.Ticks)|$((Get-FileHash $path).Hash)" }
$projSnap = Snap "$env:APPDATA\paige-desktop\projects.json"
$accSnap = Snap "$env:APPDATA\paige-desktop\project-access.v1.dpapi"

# on Projects screen?
$L = MainList
if (-not @(FindPat $L '^Add local project$').Count) {
    $nav = @(FindPat $L '^Projects$' 'ControlType\.(Button|TabItem)$')
    if ($nav.Count) { $p = $nav[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); Start-Sleep -Seconds 2; $L = MainList }
}
# 1. expand the form (ExpandCollapse-aware)
$alp = @(FindPat $L '^Add local project$')
if (-not $alp.Count) { Write-Host 'NO-ADD-LOCAL-PROJECT'; exit 1 }
try { $ec = $alp[0].GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($ec.Current.ExpandCollapseState -ne 'Expanded') { $ec.Expand(); Write-Host 'form expanded' } else { Write-Host 'form already expanded' } } catch { Write-Host "expand failed: $($_.Exception.Message)"; exit 1 }
Start-Sleep -Seconds 2
# 2. set path
$L = MainList
$fe = @(FindPat $L 'Project folder|Choose or enter a folder path' 'ControlType\.Edit$')
if (-not $fe.Count) { Write-Host 'NO-PATH-FIELD'; exit 1 }
$vp = $fe[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue($sb); Write-Host 'path set'
Start-Sleep -Milliseconds 900
# 3. submit
$L = MainList
$sub = @(FindPat $L '^(Add project|Waiting for approval)' 'ControlType\.Button$')
if (-not $sub.Count) { Write-Host 'NO-SUBMIT'; exit 1 }
$sp = $sub[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $sp.Invoke()
Write-Host "submitted ($($sub[0].Current.Name))"
# 4. catch the native TaskDialog
$td = $null
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline -and -not $td) {
    Start-Sleep -Milliseconds 500
    $c = @(Get-Windows | Where-Object { $_.Current.Name -match 'Authorize project folder' })
    if ($c.Count) { $td = $c[0] }
}
if (-not $td) { Write-Host 'NO-TASKDIALOG'; exit 1 }
$inner = Walk $td
$btnNames = @(FindPat $inner '.' 'ControlType\.Button$' | ForEach-Object { $_.Current.Name })
$instr = @(FindPat $inner 'Allow access to this project' 'ControlType\.(Text|Hyperlink)$' | ForEach-Object { $_.Current.Name }) | Select-Object -First 1
Write-Host "TASKDIALOG: title='$($td.Current.Name)' buttons=$($btnNames -join '/')"
# 5. DENY via Cancel
$cancel = @($btnNames.IndexOf('Cancel'))
$cel = @(FindPat $inner '^Cancel$' 'ControlType\.Button$')
if (-not $cel.Count) { Write-Host 'NO-CANCEL-IN-DIALOG'; exit 1 }
$cp = $cel[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $cp.Invoke()
Write-Host 'DENIED: Cancel clicked on native TaskDialog'
Start-Sleep -Seconds 4
# 6. verify nothing granted anywhere
$gone = @( @(Get-Windows) | Where-Object { $_.Current.Name -match 'Authorize project folder' } ).Count -eq 0
$projSnap2 = Snap "$env:APPDATA\paige-desktop\projects.json"
$accSnap2 = Snap "$env:APPDATA\paige-desktop\project-access.v1.dpapi"
$L2 = MainList
$msg = @(FindPat $L2 'declined|couldn') | ForEach-Object { $_.Current.Name } | Select-Object -First 1
$sbx = @(Get-ChildItem $sb -Force | Where-Object { $_.Name -ne '.git' }).Name
$pass = $gone -and ($projSnap -eq $projSnap2) -and ($accSnap -eq $accSnap2) -and ($sbx -join ',' -eq 'README.md')
Write-Host "dialog closed=$gone | projects.json unchanged=$($projSnap -eq $projSnap2) | access store unchanged=$($accSnap -eq $accSnap2)"
Write-Host "in-app: $msg"
Write-Host "sandbox: $($sbx -join ', ')"
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-DENIAL.json" -Value ([ordered]@{
    verdict = $(if ($pass) { 'PASS' } else { 'FAIL' }); at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    native_dialog_title = $td.Current.Name; dialog_buttons = $btnNames; main_instruction = "$instr"
    action = 'cancel'; dialog_closed = $gone; projects_json_unchanged = ($projSnap -eq $projSnap2)
    access_store_unchanged = ($accSnap -eq $accSnap2); in_app_message = "$msg"; sandbox_files = $sbx
} | ConvertTo-Json -Depth 4) -Encoding UTF8
Write-Host "DENIAL VERDICT: $(if ($pass) { 'PASS' } else { 'FAIL' })"
