$ErrorActionPreference = 'Stop'
$MAIN   = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe'
$ROLL   = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\rollback'
$REC    = 'C:\Users\tonig\paige\ops\MAINLINE-ROLLBACK.json'

$h = (Get-FileHash $MAIN).Hash
$h16 = $h.Substring(0, 16)
Write-Host "current mainline hash : $h16"
Write-Host "current mainline size : $([Math]::Round((Get-Item $MAIN).Length/1MB,2)) MB"
Write-Host "current mainline time : $((Get-Item $MAIN).LastWriteTime)"
Write-Host "owner app running     : $($null -ne (Get-Process paige-desktop -EA SilentlyContinue))"

# Hash-named verified image, so a rollback never depends on a guessed timestamp filename.
$img = Join-Path $ROLL "paige-desktop.$h16.exe"
Copy-Item $MAIN $img -Force
$verify = (Get-FileHash $img).Hash.Substring(0, 16)
Write-Host "rollback image        : $img  verified=$($verify -eq $h16)"

# Known lineage, by hash, from the rollback store.
$known = @{
    '6FE35D8380A55424' = 'RC1'; '33B8D6973534B60C' = 'RC2'; '79DF1271056B5CF9' = 'RC3'
    'A9E50342FF47F196' = 'RC5'; '5F77F1696BA0E53E' = 'RC6'; '4740ABDA57891CA9' = 'RC7'
    '60363095A302FE18' = 'RC8'
}
$chain = @()
foreach ($f in Get-ChildItem $ROLL -Filter 'paige-desktop.*.exe' -EA SilentlyContinue) {
    $k = (Get-FileHash $f.FullName).Hash.Substring(0, 16)
    if ($known.ContainsKey($k)) {
        $chain += [pscustomobject]@{ build = $known[$k]; hash = $k; image = $f.Name;
                                     bytes = $f.Length; utc = $f.LastWriteTime.ToUniversalTime().ToString('u') }
    }
}

# Tripwire: make the owner's binary read-only so no agent copy can silently replace it.
try {
    Set-ItemProperty -Path $MAIN -Name IsReadOnly -Value $true -EA Stop
    Write-Host "mainline write guard    : READ-ONLY set (undo: Set-ItemProperty -Path `$MAIN -Name IsReadOnly -Value `$false)"
} catch {
    Write-Host "mainline write guard    : FAILED to set read-only - $($_.Exception.Message)"
}

$record = [pscustomobject]@{
    captured_utc  = (Get-Date).ToUniversalTime().ToString('u')
    mainline_path = $MAIN
    mainline_hash = $h16
    mainline_sha  = $h
    launch_target = (New-Object -ComObject WScript.Shell).CreateShortcut(
        'C:\Users\tonig\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Ask PAIGE.lnk').TargetPath
    rollback_image = $img
    rollback_verified = ($verify -eq $h16)
    write_guard   = 'read-only'
    lineage       = ($chain | Sort-Object utc -Descending | Select-Object -First 12)
    policy        = 'Agent promotion to mainline is prohibited. Only promote.ps1 with an explicit owner -GoLive phrase may write here.'
    incidents     = @('RC6 promoted 2026-12-28 14:39 without owner go-live',
                      'RC7 promoted 2026-12-28 14:57 without owner go-live',
                      'RC8 promoted 2026-12-28 15:04 without owner go-live, process killed mid-session')
}
$record | ConvertTo-Json -Depth 6 | Set-Content $REC -Encoding UTF8
Write-Host ""
Write-Host "record written: $REC"
Write-Host "verified lineage images:"
foreach ($c in ($chain | Sort-Object utc -Descending | Select-Object -First 8)) {
    Write-Host ("  {0,-4} {1}  {2}" -f $c.build, $c.hash, $c.utc)
}
