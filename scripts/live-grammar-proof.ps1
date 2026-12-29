<#
  GRAMMAR PROOF per ask.rs:941/953: sovereign scoped-read tools attach ONLY when
  the message starts with read|review|inspect + a project-relative file name,
  chat pinned, plan/build mode. Send the exact shape and see whether she reads.
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Runtime.InteropServices;
public class MCE {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,IntPtr e);
  public static void Click(int x,int y){ SetCursorPos(x,y); System.Threading.Thread.Sleep(150); mouse_event(2,0,0,0,IntPtr.Zero); mouse_event(4,0,0,0,IntPtr.Zero); }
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
function MainNodes { WalkH $rootEl.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond) }
function FindPat($list, $pattern, $types = 'ControlType\.') {
    @($list | Where-Object { try { $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -match $types } catch { $false } })
}
$chip = @(FindPat (MainNodes) 'desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 40 } | Select-Object -First 1
Write-Host "chip: '$($chip.Current.Name)'"
$edit = @(FindPat (MainNodes) '^Message Ask PAIGE' 'ControlType\.Edit$') | Select-Object -First 1
$vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue('read paige-live/INSTRUCTIONS.md')
Start-Sleep -Milliseconds 900
$s = @(FindPat (MainNodes) 'Send message' 'ControlType\.Button$') | Select-Object -First 1
try { $s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { $r = $s.Current.BoundingRectangle; [MCE]::Click([int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2)) }
Write-Host 'grammar request sent'
$deadline = (Get-Date).AddSeconds(200)
$outcome = $null
while ((Get-Date) -lt $deadline -and -not $outcome) {
    Start-Sleep -Seconds 5
    $L = MainNodes
    if (@(FindPat $L 'preparing the answer').Count) { continue }
    $read = @(FindPat $L 'operating area|Work here|Never touch|proposals' 'ControlType\.Text$')
    $ref = @(FindPat $L "text-only|can't read|no file" 'ControlType\.Text$' | Where-Object { $_.Current.Name -match 'paige-live|INSTRUCTIONS|read' } | Select-Object -Last 1)
    # the NEWEST assistant text containing actual file content markers
    $all = @(FindPat $L 'PAIGE — Your Operating Area|Owner has authorized|propose, don' 'ControlType\.Text$')
    if ($all.Count) { $outcome = @{ kind='READ-SUCCEEDED'; texts=@($all | ForEach-Object { $_.Current.Name } | Select-Object -First 2) } }
    elseif ($ref.Count -and $ref[0].Current.Name -notmatch 'Both blocked|from here — this is a text-only session with no filesystem access, so I won.t guess at what') { $outcome = @{ kind='STILL-REFUSED'; texts=@($ref[0].Current.Name) } }
}
if (-not $outcome) { $outcome = @{ kind='TIMEOUT-or-unclassified'; texts=@() } }
Write-Host "OUTCOME: $($outcome.kind)"
foreach ($t in $outcome.texts) { Write-Host "  | $($t.Substring(0, [Math]::Min(230, $t.Length)))" }
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-GRAMMAR-PROOF.json" -Value ([ordered]@{
    at=(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); kind=$outcome.kind; texts=$outcome.texts
    hypothesis='ask.rs:953 named_sources - scoped read only when message starts read|review|inspect + relative file'
} | ConvertTo-Json -Depth 4) -Encoding UTF8
