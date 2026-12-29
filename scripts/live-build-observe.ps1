<#
  RC13 LIVE acceptance, phase 3a — governed Build OBSERVATION ONLY.
  Switches the live app to Build, sends a task targeting an isolated sandbox repo,
  then dumps every authorization surface that appears: native top-level windows,
  in-app confirmation cards, buttons. Clicks NOTHING. The decline/allow decisions
  are separate, explicit later steps so evidence records intent per click.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$sb = 'C:\Users\tonig\AppData\Local\Temp\opencode\build-sandbox'
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
if (-not $proc) { Write-Host 'NO-LIVE-APP'; exit 1 }
$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Get-List {
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack
    foreach ($w in @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))) {
        $out.Add(@{ el = $w; d = -1; top = $true })
        $stack.Push(@{ el = $w; d = 0 })
    }
    while ($stack.Count -gt 0) {
        $it = $stack.Pop(); if ($it.d -gt 24) { continue }
        $c = $walker.GetFirstChild($it.el)
        while ($null -ne $c) { $out.Add(@{ el = $c; d = $it.d; top = $false }); $stack.Push(@{ el = $c; d = $it.d + 1 }); $c = $walker.GetNextSibling($c) }
    }
    return $out
}
function FindEl($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.el.Current.Name -match $pattern -and $_.el.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}

# 1. ensure Build mode (state-aware: a 'Build' element with ClassName/Name pattern 'active' means
#    the mode is already on; clicking would toggle it OFF. And never rely on scalar[0] - a bare
#    hashtable indexed [0] is a KEY lookup returning $null, which produced all earlier false failures)
$L = Get-List
$bAll = @(FindEl $L '^Build$')
$active = @($bAll | Where-Object { try { $_.el.Current.ClassName -match 'active' } catch { $false } })
if ($active.Count) { Write-Host 'build-mode: already active (no click)' }
else {
    $b = @($bAll | Where-Object { try { $_.el.Current.ControlType.ProgrammaticName -match 'ControlType\.(Button|TabItem|RadioButton)$' } catch { $false } })
    if ($b.Count) {
        $how = 'none'
        try { $p = $b[0].el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); $how = 'invoke' } catch { $how = 'unsupported' }
        Write-Host "build-mode click: $how"
        Start-Sleep -Seconds 2
    } else { Write-Host 'build-mode: NOT FOUND' }
}

# 2. send the sandbox task. CRITICAL: the chat-title Document also matches 'Message Ask PAIGE'
# (chat gets titled with the first prompt) - must filter to ControlType.Edit, the real composer.
$L = Get-List
$e1 = @(FindEl $L '^Message Ask PAIGE' 'ControlType\.Edit$')
if ($e1.Count -lt 1) { Write-Host 'NO-COMPOSER'; exit 1 }
$task = "In the git repository at $sb create a file named RC13-LIVE.txt containing exactly the text governed-build-ok, then commit it. Do not touch any other repository."
$vp = $null
for ($k = 0; $k -lt 3 -and -not $vp; $k++) {
    try { $vp = $e1[0].el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) } catch { Start-Sleep -Seconds 2; $e1 = @(FindEl (Get-List) '^Message Ask PAIGE' 'ControlType\.Edit$') }
}
if (-not $vp) { Write-Host 'NO-VALUEPATTERN (composer not settable)'; exit 1 }
$vp.SetValue($task)
Start-Sleep -Milliseconds 900
$L = Get-List
$s1 = @(FindEl $L 'Send message')
try { $p = $s1[0].el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); Write-Host 'send: invoke' } catch { Write-Host 'send: FAILED'; exit 1 }

# 3. observe for 120s: dialogs, confirmation surfaces, assistant text; click nothing
$seen = @{}
$deadline = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 4
    $L2 = Get-List
    foreach ($w in @($L2 | Where-Object { $_.top })) {
        $key = "WINDOW|$($w.el.Current.ClassName)|$($w.el.Current.Name)"
        if (-not $seen.ContainsKey($key)) { $seen[$key] = $true; Write-Host "  +top: class=$($w.el.Current.ClassName) name=$($w.el.Current.Name)" }
    }
    foreach ($el in @(FindEl $L2 'approve|authoriz|confirm|Allow|Deny|permission|needs your|native')) {
        $key = "EL|$($el.el.Current.ControlType.ProgrammaticName)|$($el.el.Current.Name)"
        if (-not $seen.ContainsKey($key)) { $seen[$key] = $true
            $n = $el.el.Current.Name; Write-Host ("  +{0}: {1}" -f ($el.el.Current.ControlType.ProgrammaticName -replace 'ControlType\.',''), $n.Substring(0, [Math]::Min(150, $n.Length))) }
    }
    $busy = @(FindEl $L2 'preparing the answer').Count
    if (-not $busy -and $seen.Count -gt 0) {
        # give it one extra settle pass then finish early if a dialog is on screen
        $dlg = @(Get-List | Where-Object { $_.top -and $_.el.Current.ClassName -eq '#32770' -and $_.el.Current.Name -notmatch '^Ask PAIGE' })
        if ($dlg.Count) { Start-Sleep -Seconds 2; break }
    }
}
Write-Host '--- final tree snapshot (buttons + native windows) ---'
$L3 = Get-List
foreach ($el in @(FindEl $L3 '.' 'ControlType\.Button$' | Select-Object -First 0)) { }
$btns = @($L3 | Where-Object { try { $_.el.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.el.Current.Name -match 'Allow|Deny|Approve|Confirm|Reject|Yes|No|Cancel|Open|Run|Build|execute' } catch { $false } })
foreach ($bt in $btns | Select-Object -First 12) { $n = $bt.el.Current.Name; Write-Host ("  BTN: {0}" -f $n.Substring(0, [Math]::Min(120, $n.Length))) }
$tops = @($L3 | Where-Object { $_.top })
foreach ($w in $tops) { Write-Host "  TOP: class=$($w.el.Current.ClassName) name=$($w.el.Current.Name)" }
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-BUILD-OBSERVE.txt" -Value ($seen.Keys | Sort-Object) -Encoding UTF8
Write-Host 'OBSERVE DONE (no clicks performed)'
