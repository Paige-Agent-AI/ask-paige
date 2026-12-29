<#
  UIA-driven customer-experience journey for the packaged app.

  Drives real rendered controls through Windows UI Automation. No debug endpoint, no CDP, no new
  architecture. Uses the repo's own isolated fixture contract (scripts/dump-fixture.mjs wraps
  packaged-test-fixture.isolatedFixture) and the local harness gateway, so no live provider is contacted
  and no owner credential is read. Runs against the test-feature build in a disposable profile; native
  confirmation behaviour is NOT asserted here (the feature bypasses it by design) and stays covered by L4.

  Assertions target rendered assistant content and model attribution, not window titles - an earlier
  revision of this script produced a false PASS by matching the title text.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$ErrorActionPreference = 'Continue'

$root = 'C:\Users\tonig\paige\work\combined52\source'
$exe = Join-Path $root 'src-tauri\target-test\release\paige-desktop.exe'
if (-not (Test-Path $exe)) { Write-Host "test image missing: $exe"; exit 1 }
$env:PATH = "C:\Program Files\nodejs;$env:PATH"

$fx = (& node (Join-Path $root 'scripts\dump-fixture.mjs') 2>$null | Out-String) | ConvertFrom-Json
foreach ($p in $fx.env.PSObject.Properties) { Set-Item -Path ('Env:' + $p.Name) -Value $p.Value }
Set-Item -Path 'Env:PAIGE_TEST_GATEWAY' -Value '1'
Set-Item -Path 'Env:PAIGE_BROKER_TEST_MODE' -Value '1'

$results = [System.Collections.Generic.List[object]]::new()
function Check($id, $name, $ok, $detail) {
    $results.Add([pscustomobject]@{ id = $id; name = $name; pass = [bool]$ok; detail = [string]$detail })
    Write-Host ("  {0}  {1}  {2}{3}" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $id, $name, $(if ($detail) { "   [$($detail.Substring(0,[Math]::Min(90,$detail.Length)))]" } else { '' }))
}

$gw = Start-Process node -ArgumentList (Join-Path $root 'scripts\test-harness-gateway.mjs') -WindowStyle Hidden -PassThru
$bound = $false; for ($i = 0; $i -lt 20 -and -not $bound; $i++) { Start-Sleep -Seconds 1; $bound = [bool](Get-NetTCPConnection -State Listen -LocalPort 41011 -EA SilentlyContinue) }
$app = Start-Process $exe -PassThru
Start-Sleep -Seconds 20
Write-Host "fixture: $($fx.root)  gateway bound: $bound  app pid: $($app.Id)"

$rootEl = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $app.Id)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

function Get-Tree {
    $w = $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
    if (-not $w) { return @() }
    $out = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Stack
    $stack.Push(@{ el = $w; d = 0 })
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
function Invoke($tree, $pattern) {
    $el = Names $tree $pattern | Where-Object { try { $null = $_.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $true } catch { $false } } | Select-Object -First 1
    if (-not $el) { return $false }
    try { ($el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)).Invoke(); return $true } catch { return $false }
}
function Wait-AssistantReply($tree) {
    # Assistant content plus its model attribution line - never the window title.
    $body = Names $tree 'scripted route|Inspection complete' '\.(Text|Document)$' | Select-Object -First 1
    $attr = Names $tree '^(harness/[a-z-]+)' '\.(Text|Document)$' | Select-Object -First 1
    if ($body -and $attr) { return @{ body = $body.Current.Name; attr = $attr.Current.Name } }
    return $null
}

# --- J1 startup ---------------------------------------------------------------------
$tree = Get-Tree
Check 'J1' 'startup renders composer, send, mode and model controls' (
    $tree.Count -gt 20 -and (Names $tree 'Message Ask PAIGE').Count -gt 0 -and
    (Names $tree 'Send message').Count -gt 0 -and (Names $tree '^Plan$').Count -gt 0 -and
    (Names $tree '^Build$').Count -gt 0) "nodes=$($tree.Count)"

# --- J2 conversation with verified assistant content ---------------------------------
$edit = Names $tree 'Message Ask PAIGE' 'ControlType.Edit$' | Select-Object -First 1
$ok = $false
if ($edit) { try { ($edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)).SetValue('Say the word PINEAPPLE only.'); $ok = $true } catch { } }
if ($ok) { Start-Sleep -Milliseconds 700; $tree = Get-Tree; Write-Host "  send invoked: $(Invoke $tree 'Send message')" }
$reply = $null; for ($i = 0; $i -lt 45 -and -not $reply; $i++) { Start-Sleep -Seconds 1; $reply = Wait-AssistantReply (Get-Tree) }
Check 'J2' 'a sent message renders assistant content with model attribution' ($null -ne $reply) $(if ($reply) { "$($reply.attr) :: $($reply.body)" } else { 'no assistant body/attribution pair found' })

# --- J5 affordance truthfulness (only meaningful on a rendered tree) ------------------
$tree = Get-Tree
Check 'J5' 'no document export control under a plain reply, while reply actions do render' (
    $tree.Count -gt 20 -and (Names $tree 'Reply actions').Count -gt 0 -and
    (Names $tree 'Download Word copy|Open document').Count -eq 0) "nodes=$($tree.Count)"

# --- J3 model switching through Models & Connections ---------------------------------
$openedNav = Invoke $tree 'Models & Connections'
Start-Sleep -Seconds 3
$tree = Get-Tree
$onPage = (Names $tree 'PAIGE Sovereign|Connect|Models').Count -gt 0
Check 'J3a' 'model surface is reachable from the app chrome' ($openedNav -and $onPage) "nav=$openedNav page=$onPage"
Invoke $tree 'Ask PAIGE' | Out-Null      # back to the workspace
Start-Sleep -Seconds 2
$tree = Get-Tree
Check 'J3b' 'model control reports the active route' ((Names $tree '^Model: ').Count -gt 0) (
    (Names $tree '^Model: ' | Select-Object -First 1).Current.Name)

# --- J6 continuity across a new chat and back ---------------------------------------
$firstBody = if ($reply) { $reply.body } else { '' }
$madeNew = Invoke $tree 'New chat'
Start-Sleep -Seconds 2
$tree = Get-Tree
$composerStill = (Names $tree 'Message Ask PAIGE').Count -gt 0
# reopen the previous conversation from the list
$reopened = Invoke $tree 'PINEAPPLE'
Start-Sleep -Seconds 3
$tree = Get-Tree
$persisted = (Names $tree ([regex]::Escape($firstBody.Substring(0, [Math]::Min(24, $firstBody.Length))))).Count -gt 0
Check 'J6' 'conversation survives a new chat and reopening it (context preserved)' (
    $madeNew -and $composerStill -and $reopened -and $persisted) "new=$madeNew composer=$composerStill reopen=$reopened persisted=$persisted"

# --- J7 receipt visibility ------------------------------------------------------------
$tree = Get-Tree
Check 'J7' 'turn activity is surfaced to the user as an expandable receipt' ((Names $tree 'What PAIGE did \(\d+\)').Count -gt 0) ''

# --- teardown -------------------------------------------------------------------------
Stop-Process -Id $app.Id -Force -EA SilentlyContinue
Stop-Process -Id $gw.Id -Force -EA SilentlyContinue
Remove-Item (Split-Path $fx.root -Parent) -Recurse -Force -EA SilentlyContinue

$pass = @($results | Where-Object { $_.pass }).Count
Write-Host ""
Write-Host ("UIA journey: {0}/{1} passed" -f $pass, $results.Count)
$results | ConvertTo-Json -Depth 3 | Set-Content 'C:\Users\tonig\paige\custody\UIA-JOURNEY-LATEST.json' -Encoding UTF8
if ($pass -ne $results.Count) { exit 1 }
