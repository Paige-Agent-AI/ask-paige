<#
  RC13 LIVE acceptance, phase 1 — drives the owner's ACTUAL running release app
  (mainline binary, sovereign route) through Windows UI Automation.
  Nothing here launches a test image; $cond binds to the live paige-desktop process.
  Evidence-only: sends one novel conversational probe and records what the real
  27B answers. No provider substitution is acceptable: the attribution must be the
  sovereign model, never 'harness/'.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$ErrorActionPreference = 'Continue'

$proc = Get-Process paige-desktop -EA SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Ask PAIGE' } | Select-Object -First 1
if (-not $proc) { Write-Host 'NO-LIVE-APP'; exit 1 }
Write-Host "live app pid=$($proc.Id) path=$($proc.Path)"
$liveExpected = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe'
if ($proc.Path -ine $liveExpected) { Write-Host "NOT-MAINLINE: $($proc.Path)"; exit 1 }

$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

function Get-Tree {
    $tops = @($rootEl.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack
    foreach ($w in @($tops)) { $stack.Push(@{ el = $w; d = 0 }) }
    while ($stack.Count -gt 0) {
        $it = $stack.Pop(); if ($it.d -gt 24) { continue }
        $c = $walker.GetFirstChild($it.el)
        while ($null -ne $c) { $out.Add($c); $stack.Push(@{ el = $c; d = $it.d + 1 }); $c = $walker.GetNextSibling($c) }
    }
    return $out
}
function Names($tree, $pattern, $typePattern = 'ControlType\.') {
    @($tree | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $typePattern } catch { $false } })
}
function Click-Any($el) {
    if (-not $el) { return 'no-element' }
    try { $p = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); return 'invoke' } catch { }
    try { $p = $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern); $p.Expand(); return 'expand' } catch { }
    try { $p = $el.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern); $p.DoDefaultAction(); return 'legacy' } catch { }
    return 'unsupported'
}

$tree = Get-Tree
$render = ($tree.Count -gt 20) -and (@(Names $tree 'Message Ask PAIGE' 'ControlType.Edit$').Count -gt 0) -and (@(Names $tree 'Send message').Count -gt 0)
Write-Host "L1 startup: nodes=$($tree.Count) composer=$(@(Names $tree 'Message Ask PAIGE' 'ControlType.Edit$').Count) send=$(@(Names $tree 'Send message').Count) render=$render"

# fresh conversation if the control exists, so we do not pollute an owner thread
$new = @(Names $tree 'New chat|New conversation|Start a new') | Select-Object -First 1
if ($new) { Write-Host "new-chat: clicked $(Click-Any $new)"; Start-Sleep -Seconds 2; $tree = Get-Tree }

$needle = 'kelp' + (Get-Random -Maximum 9999)
Write-Host "needle: $needle"
$edit = Names $tree 'Message Ask PAIGE' 'ControlType.Edit$' | Select-Object -First 1
if (-not $edit) { Write-Host 'NO-COMPOSER'; exit 1 }
($edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)).SetValue("Remember the invented word '$needle'. Reply in one short sentence that uses it.")
Start-Sleep -Milliseconds 900
$send = @(Names (Get-Tree) 'Send message' | Select-Object -First 1)
Write-Host "send: $(Click-Any ($send | Select-Object -First 1))"

$bodies = @(); $attr = @()
$deadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 5
    $t2 = Get-Tree
    # never assert while generation is still running
    if (@($t2 | Where-Object { try { $_.Current.Name -match 'preparing the answer' } catch { $false } }).Count) { continue }
    $attr = @(Names $t2 'PAIGE Sovereign' '\.Text$' | ForEach-Object { $_.Current.Name })
    # an assistant body is text that CONTAINS the needle but IS NOT an echo of the prompt,
    # the window title, or a chat-list item. An earlier revision matched the echo and PASSed falsely.
    $bodies = @(Names $t2 $needle '\.(Text|Document)$' | ForEach-Object { $_.Current.Name } |
        Where-Object { $_ -notmatch 'Remember the invented|Ask PAIGE$' -and $_.Length -lt 400 })
    if ($bodies.Count) { break }
}
$sovereign = @($attr | Where-Object { $_ -match 'qwen|27B' })
$verdict = if ($bodies.Count -and $sovereign.Count) { 'PASS' } elseif ($bodies.Count) { 'PASS-NOATTR' } else { 'FAIL' }
$out = [ordered]@{
    phase = 'live-conversation'; verdict = $verdict; at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    needle = $needle; reply_bodies = @($bodies | Select-Object -First 2)
    attribution_candidates = @($attr | Select-Object -First 6); render = $render
}
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-CONVERSATION.json" -Value ($out | ConvertTo-Json -Depth 5) -Encoding UTF8
Write-Host "VERDICT: $verdict"
$out.reply_bodies | ForEach-Object { Write-Host "  reply: $($_.Substring(0, [Math]::Min(160, $_.Length)))" }
$out.attribution_candidates | ForEach-Object { Write-Host "  attr: $($_.Substring(0, [Math]::Min(100, $_.Length)))" }
