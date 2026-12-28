param([int]$ProcessNumber,[string]$Phase)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$p=Get-Process -Id $ProcessNumber
if ($p.Path -ne $env:PAIGE_EXE -or $p.Path -notmatch 'portable-rehearsal-[^\\]+\\Local\\PaigeDesktop\\ant174\\paige-desktop.exe$') {throw 'Unexpected test image'}
for ($i=0;$i -lt 40 -and !$p.MainWindowHandle;$i++) {Start-Sleep -Milliseconds 200; $p.Refresh()}
if (!$p.MainWindowHandle) {throw 'No test window'}
$e=[Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
if ($e.Current.ProcessId -ne $ProcessNumber) {throw 'Window owner mismatch'}
$tree=[Windows.Automation.TreeScope]::Descendants
$any=[Windows.Automation.Condition]::TrueCondition
function Find-FixtureId([string]$key) {
 $e.FindFirst($tree,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$key))
}
function Read-Fixture {
 $rows=0;$paused=$false;$active=$false;$focus=$false;$bench=$false;$first=-1;$offset=0;$scroll=$null;$height=0;$welcome=$false
 $items=$e.FindAll($tree,$any)
 foreach($n in $items) {
   $c=$n.Current
   if($c.Name -eq 'Winter survey' -or $c.Name -like 'Winter survey*') {$active=$true}
   if($c.Name -like '*Offline fixture paused for manual review*') {$paused=$true}
   if($c.AutomationId -eq 'ask-focus-toggle') {$focus=$true}
   if($c.Name -eq 'Workbench') {$bench=$true}
   if($c.Name -match 'What can I help|How can I help|What are we|What would you|What can we|How can PAIGE') {$welcome=$true}
   if($c.AutomationId -eq 'ask-transcript') {$top=$c.BoundingRectangle.Top;$height=$c.BoundingRectangle.Height
    $pattern=$null
    if($n.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern,[ref]$pattern)) {$scroll=$pattern.Current.VerticalScrollPercent}
   }
   if($c.Name -match '^Reading marker (\d+)\.' -and $c.ControlType.ProgrammaticName -eq 'ControlType.Text'){
    $rows++
    if ($height -gt 0 -and $first -lt 0 -and $c.BoundingRectangle.Bottom -gt $top+1 -and $c.BoundingRectangle.Top -lt $top+$height) {
      $first=[int]$Matches[1];$offset=$c.BoundingRectangle.Top-$top
    }
   }
 }
 [pscustomobject]@{title=$e.Current.Name -eq 'Ask PAIGE';count=$items.Count;rows=$rows;active=$active;paused=$paused;focus=$focus;workbench=$bench;scroll=$scroll;first=$first;offset=$offset;view=$height;welcome=$welcome}
}
for($j=0;$j -lt 45;$j++) {
 Start-Sleep -Milliseconds 100
 $facts=Read-Fixture
 if($facts.view -gt 0 -and ($facts.rows -gt 0 -or $Phase -eq 'fresh')) {break}
}
if ($Phase -eq 'before' -and $facts.rows -gt 0) {
 $view=Find-FixtureId 'ask-transcript'
 if ($null -ne $facts.scroll) {
  $pattern=$view.GetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern)
  $pattern.SetScrollPercent(-1,50)
  Start-Sleep -Milliseconds 850
  $facts=Read-Fixture
 }
}
function Invoke-FixtureControl([string]$key) {
 $n=Find-FixtureId $key
 if(!$n) { throw "Missing test control $key" }
 $pattern=$null
 if ($n.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)) {$pattern.Invoke()}
 elseif ($n.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) {$pattern.Toggle()}
 elseif ($n.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$pattern)) {
  if ($pattern.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded) {$pattern.Collapse()}
  else {$pattern.Expand()}
 }
 else {throw "Unsupported control $key $($n.GetSupportedPatterns().ProgrammaticName -join ',')"} 
 Start-Sleep -Milliseconds 450
}
if($Phase -eq 'after') {
 $initial=$facts
 $maxShift=0
 for($n=0;$n -lt 6;$n++){
  Start-Sleep -Milliseconds 90
  $facts=Read-Fixture
  $maxShift=[Math]::Max([double]$maxShift,[double][Math]::Abs($initial.offset-$facts.offset))
  if ($facts.first -ne $initial.first) {throw "Moved $($initial.first) to $($facts.first), rows $($facts.rows), height $($facts.view), closed=$($p.HasExited)"}
 }
 $facts|Add-Member -NotePropertyName maxObservedShift -NotePropertyValue $maxShift
 $facts|Add-Member -NotePropertyName observations -NotePropertyValue 7
}
function Wait-Panel([string]$key,[bool]$expected) {
 for ($attempt=0;$attempt -lt 20;$attempt++) {
  if ([bool](Find-FixtureId $key) -eq $expected) {return}
  Start-Sleep -Milliseconds 100
 }
 throw "Control $key did not reach $expected"
}
if ($Phase -eq 'fresh') {
 Start-Sleep -Milliseconds 4300
 if (!(Find-FixtureId 'ask-left-toggle')) {throw 'Missing initial history control'}
 Invoke-FixtureControl 'ask-focus-toggle'
 Wait-Panel 'ask-left-toggle' $false
 Invoke-FixtureControl 'ask-focus-toggle'
 Wait-Panel 'ask-left-toggle' $true
 Invoke-FixtureControl 'ask-right-toggle'
 Wait-Panel 'ask-right-panel' $true
 $panel=Find-FixtureId 'ask-right-panel'
 if (!$panel) {throw 'Workbench did not open'}
 $tabs=$panel.FindAll($tree,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::TabItem))
 if($tabs.Count -ne 7) {throw "Expected seven Workbench tabs. Found $($tabs.Count)"}
 foreach ($name in @('Plan','Changes','Versions','Outputs','Files','Terminal','Activity')) {
  if (!(Find-FixtureId "workbench-tab-$name")) {throw "Missing Workbench tab $name"}
 }
 Invoke-FixtureControl 'ask-right-toggle'
 Wait-Panel 'ask-right-panel' $false
 $facts|Add-Member -NotePropertyName workbenchTabs -NotePropertyValue $tabs.Count
 $facts|Add-Member -NotePropertyName focusRoundTrip -NotePropertyValue $true
}
$facts|ConvertTo-Json -Compress
