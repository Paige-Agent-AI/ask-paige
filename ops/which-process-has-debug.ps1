$procs = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
    Where-Object { $_.CommandLine -match 'ask-founder-reopen' }
foreach ($p in $procs) {
    $has = $p.CommandLine -match '--remote-debugging-port'
    $type = if ($p.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'BROWSER(primary)' }
    $len = $p.CommandLine.Length
    Write-Output ("pid={0}  type={1,-18} remote-debugging={2}  cmdlineLen={3}" -f $p.ProcessId, $type, $has, $len)
    if ($has) {
        $m = [regex]::Matches($p.CommandLine, '--remote-debugging-[a-z-]+(=\S+)?')
        foreach ($x in $m) { Write-Output ("      flag: " + $x.Value) }
    }
}
if (-not $procs) { Write-Output "NO MATCHING PROCESSES (app not running with the fixture profile)" }
Write-Output ""
Write-Output "=== full browser-process tail (last 260 chars) ==="
$b = $procs | Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object -First 1
if ($b) { Write-Output $b.CommandLine.Substring([Math]::Max(0, $b.CommandLine.Length - 260)) }
