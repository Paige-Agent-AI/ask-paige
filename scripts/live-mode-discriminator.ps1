<#
  Discriminator: is chat-only a MODE gate (by design) or a BINDING defect?
  1. read active mode segment
  2. if not Build, activate Build (coord click)
  3. confirm chip still says desktop-recovery
  4. re-send minimal read request
  5. capture outcome: filename listing => mode-gate; text-only while Build+bound => DEFECT
#>
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type @"
using System; using System.Runtime.InteropServices;
public class MCB {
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
$L = MainNodes
$segs = @($L | Where-Object { try { $_.Current.Name -match '^(Auto|Plan|Build)$' } catch { $false } } | ForEach-Object { "$($_.Current.Name)[$($_.Current.ClassName)]" })
Write-Host "segments: $($segs -join '  ')"
$active = @($L | Where-Object { try { $_.Current.Name -match '^(Auto|Plan|Build)$' -and $_.Current.ClassName -match 'active' } catch { $false } })
Write-Host "active: $(($active | ForEach-Object { $_.Current.Name }) -join ',')"
if (-not (@($active | ForEach-Object { $_.Current.Name }) -contains 'Build')) {
    $b = @($L | Where-Object { try { $_.Current.Name -eq 'Build' } catch { $false } }) | Select-Object -First 1
    $r = $b.Current.BoundingRectangle
    [MCB]::Click([int]($r.X+$r.Width/2), [int]($r.Y+$r.Height/2))
    Start-Sleep 2
    $L = MainNodes
    $active2 = @($L | Where-Object { try { $_.Current.Name -match '^(Auto|Plan|Build)$' -and $_.Current.ClassName -match 'active' } catch { $false } } | ForEach-Object { $_.Current.Name })
    Write-Host "active after Build click: $($active2 -join ',')"
}
# chip check
$chip = @(FindPat (MainNodes) 'desktop-recovery' 'ControlType\.Button$') | Where-Object { $_.Current.Name.Length -lt 40 } | Select-Object -First 1
Write-Host "chip: '$($chip.Current.Name)'"
if (-not $chip) { Write-Host 'CHIP-GONE'; exit 1 }
# resend minimal read request
$L = MainNodes
$edit = @(FindPat $L '^Message Ask PAIGE' 'ControlType\.Edit$') | Select-Object -First 1
$vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue('List the file names in the paige-live folder.')
Start-Sleep -Milliseconds 900
$s = @(FindPat (MainNodes) 'Send message' 'ControlType\.Button$') | Select-Object -First 1
try { $s.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { $r2 = $s.Current.BoundingRectangle; [MCB]::Click([int]($r2.X+$r2.Width/2),[int]($r2.Y+$r2.Height/2)) }
Write-Host 'request sent'
# outcome
$deadline = (Get-Date).AddSeconds(200)
$landed = $null
while ((Get-Date) -lt $deadline -and -not $landed) {
    Start-Sleep -Seconds 5
    $L = MainNodes
    if (@(FindPat $L 'preparing the answer').Count) { continue }
    # assistant texts containing expected filenames OR text-only confession
    $cand = @(FindPat $L 'ASSIGNMENT-ANT-174|ASSIGNMENT-ANT-175|INSTRUCTIONS\.md' 'ControlType\.Text$' | ForEach-Object { $_.Current.Name })
    $refus = @(FindPat $L "can't list|text-only|no file access|I can't see" 'ControlType\.Text$' | ForEach-Object { $_.Current.Name })
    if ($cand.Count -or $refus.Count) {
        # take the LAST matching texts (most recent turn)
        if ($refus.Count) { $landed = @{ kind='REFUSAL'; texts=@($refus | Select-Object -Last 2) } } else { $landed = @{ kind='LISTING'; texts=@($cand | Select-Object -Last 3) } }
    }
}
if (-not $landed) { $landed = @{ kind='TIMEOUT'; texts=@() } }
Write-Host "OUTCOME KIND: $($landed.kind)"
foreach ($t in $landed.texts) { Write-Host "  | $($t.Substring(0, [Math]::Min(200, $t.Length)))" }
Set-Content -Path "C:\Users\tonig\paige\custody\ZONES\RC13\LIVE-MODE-DISCRIMINATOR.json" -Value ([ordered]@{
    at=(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    outcome=$landed.kind; texts=$landed.texts
    note='Build+bound: LISTING means mode-gate by design; REFUSAL means binding does not deliver tools = defect'
} | ConvertTo-Json -Depth 4) -Encoding UTF8
