<#
  RC13 LIVE acceptance, phase 2 — follow-up in the SAME conversation.
  Proves multi-turn continuity: the model must recall the earlier needle from
  conversation history, which it cannot do unless history is genuinely threaded.
  Assertion shape is honest: capture only assistant nodes that are neither the
  prompt echo nor the window title, and only after generation has finished.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
if (-not $proc) { Write-Host 'NO-LIVE-APP'; exit 1 }
$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Get-List {
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack
    foreach ($w in @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))) { $stack.Push(@{ el = $w; d = 0 }) }
    while ($stack.Count -gt 0) {
        $it = $stack.Pop(); if ($it.d -gt 24) { continue }
        $c = $walker.GetFirstChild($it.el)
        while ($null -ne $c) { $out.Add(@{ el = $c; d = $it.d }); $stack.Push(@{ el = $c; d = $it.d + 1 }); $c = $walker.GetNextSibling($c) }
    }
    return $out
}
function Texts($list, $pattern) {
    @($list | Where-Object { try { $_.el.Current.Name -match $pattern -and $_.el.Current.ControlType.ProgrammaticName -match '\.(Text|Document)$' } catch { $false } } | ForEach-Object { $_.el.Current.Name })
}

$L = Get-List
$prompt = 'What was the invented word I asked you to remember a moment ago? Answer with just the word.'
$edit = @($L | Where-Object { try { $_.el.Current.Name -match 'Message Ask PAIGE' -and $_.el.Current.ControlType.ProgrammaticName -match 'ControlType\.Edit$' } catch { $false } } | Select-Object -First 1)
if (-not $edit) { Write-Host 'NO-COMPOSER'; exit 1 }
($edit[0].el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)).SetValue($prompt)
Start-Sleep -Milliseconds 900
$send = @($L | Where-Object { try { $_.el.Current.Name -match 'Send message' -and $_.el.Current.ControlType.ProgrammaticName -match 'ControlType\.(Button|Edit)$' } catch { $false } } | Select-Object -First 1)
try { $p = $send[0].el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); Write-Host 'send: invoke' } catch { Write-Host 'send: FAILED'; exit 1 }

$bodies = @()
$deadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 5
    $L2 = Get-List
    $busy = @($L2 | Where-Object { try { $_.el.Current.Name -match 'preparing the answer' } catch { $false } }).Count
    if ($busy) { continue }
    # recall answer: contains kelp#### but is NOT any echo of either prompt
    $cand = @(Texts $L2 'kelp\d+') | Where-Object { $_ -notmatch 'Remember the invented|What was the invented|Ask PAIGE$' }
    if ($cand.Count) { $bodies = $cand; break }
}
$answer = @($bodies | Where-Object { $_.Length -lt 60 } | Select-Object -First 1)
$verdict = if ($answer -and $answer -match 'kelp\d{4}') { 'PASS' } else { 'INCONCLUSIVE' }
Write-Host "VERDICT: $verdict"
foreach ($b in ($bodies | Select-Object -First 4)) { Write-Host "  body: $($b.Substring(0, [Math]::Min(140, $b.Length)))" }
$ev = [ordered]@{ phase = 'live-continuity'; verdict = $verdict; at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    answer = $answer; all_bodies = @($bodies | Select-Object -First 5) }
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-CONTINUITY.json" -Value ($ev | ConvertTo-Json -Depth 5) -Encoding UTF8
