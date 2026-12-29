<#
  Give PAIGE the directive via her own proven scoped-read path.
  Secondary value: re-tests the chat binding minutes after it was established.
  If the read SUCCEEDS: grammar is repeatable; she self-serves the directive.
  If it FAILS now: the pin silently drifted -> live recurrence of ANT-195 state divergence.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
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
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$chip = @(FindPat $L 'desktop-recovery|No project' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 60 } | Select-Object -First 1
Write-Host "chip before: '$($chip.Current.Name)'"
$edit = @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$') | Select-Object -First 1
$vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue('read paige-live/MODEL-FABRIC-PARITY-DIRECTIVE.md — you CAN read this: the app grants you one scoped file read per message that starts exactly like this. No paste needed; then confirm section-by-section which parts you can execute within your approval-flow authority and which you cannot from this window.')
Start-Sleep -Milliseconds 900
$L = WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$s = @(FindPat $L 'Send message' 'ControlType\.Button$') | Select-Object -First 1
$s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
Write-Host 'sent'
# observe via the durable store rather than UI text (avoids stale-match errors)
$before = 0
python -X utf8 -c "
import json, io, os
d = json.load(io.open(os.path.expandvars(r'%APPDATA%\paige-desktop\chats.json'), encoding='utf-8', errors='replace'))
for c in d.get('chats', []):
    if 'kelp2545' in json.dumps(c, ensure_ascii=False):
        print(len(c.get('messages') or [])); break
" > "$env:TEMP\opencode\msgcount.txt"
$n0 = [int](Get-Content "$env:TEMP\opencode\msgcount.txt" | Select-Object -First 1)
Write-Host "store messages now: $n0"
$deadline = (Get-Date).AddSeconds(220)
$new = $null
while ((Get-Date) -lt $deadline -and -not $new) {
    Start-Sleep -Seconds 8
    python -X utf8 -c "
import json, io, os
d = json.load(io.open(os.path.expandvars(r'%APPDATA%\paige-desktop\chats.json'), encoding='utf-8', errors='replace'))
for c in d.get('chats', []):
    if 'kelp2545' in json.dumps(c, ensure_ascii=False):
        ms = c.get('messages') or []
        if len(ms) > $n0 and ms[-1].get('role') == 'assistant':
            print(str(ms[-1].get('content') or ms[-1].get('text') or ''))
        break
" > "$env:TEMP\opencode\newreply.txt" 2>$null
    $content = Get-Content "$env:TEMP\opencode\newreply.txt" -Raw -EA SilentlyContinue
    if ($content -and $content.Trim()) { $new = $content.Trim() }
}
if (-not $new) { Write-Host 'NO-NEW-REPLY in window' }
else {
    $verdict = if ($new -match 'bytes|lines|lines?\s\d|§|Section|1\.|Directive') { 'READ-SUCCEEDED-AGAIN' } elseif ($new -match "can't read|no file|text-only|paste") { 'READ-FAILED (binding drifted? ANT-195 recurrence)' } else { 'UNCLEAR' }
    Write-Host "VERDICT: $verdict"
    Write-Host ($new.Substring(0, [Math]::Min(900, $new.Length)))
    Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-DIRECTIVE-READ.json" -Value ([ordered]@{
        at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); verdict = $verdict; reply_head = $new.Substring(0, [Math]::Min(1500, $new.Length))
    } | ConvertTo-Json) -Encoding UTF8
}
