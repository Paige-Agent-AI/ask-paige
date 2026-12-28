<# Verifies each retained rollback image actually runs, in strict fixture isolation so the owner's
   real store is never touched. Launch + window + liveness only: this is a rollback readiness test,
   not a functional acceptance of old builds. #>
$ErrorActionPreference = 'Continue'
$root = Join-Path $env:TEMP ("ask-founder-reopen-rollback-" + (Get-Date -Format 'HHmmss'))
$live = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe'
$roll = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\rollback'
$store = Join-Path $env:APPDATA 'paige-desktop'
$out = 'C:\Users\tonig\paige\ops\ROLLBACK-TESTS.json'

# Images are discovered by hashing what is actually retained, because rollback files are named by
# timestamp, not build. Guessing filenames is how a "verified rollback" turns out to be fiction.
$known = @{
    '6FE35D8380A55424' = 'RC1'; '33B8D6973534B60C' = 'RC2'; '79DF1271056B5CF9' = 'RC3'
    'A9E50342FF47F196' = 'RC5'; '5F77F1696BA0E53E' = 'RC6'; '4740ABDA57891CA9' = 'RC7'
    '60363095A302FE18' = 'RC8'
}
$images = [System.Collections.Generic.List[object]]::new()
$search = @((Get-ChildItem $roll -Filter *.exe -EA SilentlyContinue),
            (Get-ChildItem 'C:\Users\tonig\paige\custody' -Recurse -Filter paige-desktop.exe -EA SilentlyContinue))
foreach ($group in $search) {
    foreach ($f in $group) {
        $h = (Get-FileHash $f.FullName).Hash.Substring(0,16)
        if ($known.ContainsKey($h) -and -not ($images | Where-Object { $_.hash -eq $h })) {
            $images.Add([pscustomobject]@{ build=$known[$h]; hash=$h; path=$f.FullName })
        }
    }
}
$images = @($images | Sort-Object build)
Write-Host "retained images located: $($images.Count) -> $(($images | ForEach-Object { $_.build }) -join ', ')"

function Snap-Store {
    $h = @{}
    foreach ($f in Get-ChildItem $store -File -EA SilentlyContinue) { $h[$f.Name] = (Get-FileHash $f.FullName).Hash.Substring(0,16) }
    return $h
}

# Prove before/after that the owner's real conversations and secrets were not modified.
$before = Snap-Store
Write-Host "owner store files: $($before.Count)  chats.json: $($before['chats.json'])"

New-Item -ItemType Directory -Force -Path $root | Out-Null
foreach ($leaf in 'settings','roaming','local','user','webview') {
    New-Item -ItemType Directory -Force -Path (Join-Path $root $leaf) | Out-Null
}
Set-Content -Path (Join-Path $root '.fixture') -Value 'ask-founder-v1' -NoNewline -Encoding ascii

$results = [System.Collections.Generic.List[object]]::new()
foreach ($img in $images) {
    if (-not (Test-Path $img.path)) {
        $results.Add([pscustomobject]@{ build=$img.build; hash=$img.hash; result='ABSENT'; detail='image not found'; path=$img.path })
        Write-Host ("{0,-4} {1}  ABSENT (no image)" -f $img.build, $img.hash)
        continue
    }
    $h = (Get-FileHash $img.path).Hash.Substring(0,16)
    if ($h -ne $img.hash) {
        $results.Add([pscustomobject]@{ build=$img.build; hash=$img.hash; result='HASH-MISMATCH'; detail="actual $h"; path=$img.path })
        Write-Host ("{0,-4}  HASH-MISMATCH $h" -f $img.build)
        continue
    }

    # Fresh fixture per build, so no image inherits another's state.
    $fx = Join-Path $root ("b-" + $img.build)
    foreach ($leaf in 'settings','roaming','local','user','webview') {
        New-Item -ItemType Directory -Force -Path (Join-Path $fx $leaf) | Out-Null
    }
    Set-Content -Path (Join-Path $fx '.fixture') -Value 'ask-founder-v1' -NoNewline -Encoding ascii
    $err = Join-Path $root ($img.build + '.stderr.txt')

    $env:PAIGE_OFFLINE_FIXTURE   = $fx
    $env:PAIGE_TEST_CONFIG_DIR   = Join-Path $fx 'settings'
    $env:APPDATA                 = Join-Path $fx 'roaming'
    $env:LOCALAPPDATA            = Join-Path $fx 'local'
    $env:USERPROFILE             = Join-Path $fx 'user'
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $fx 'webview'

    $p = Start-Process -FilePath $img.path -WorkingDirectory $fx -PassThru `
        -RedirectStandardError $err -WindowStyle Normal
    Start-Sleep -Seconds 22
    $alive = $null -ne (Get-Process -Id $p.Id -EA SilentlyContinue)
    $title = ''
    if ($alive) {
        $proc = Get-Process -Id $p.Id -EA SilentlyContinue
        $title = [string]$proc.MainWindowTitle
        if (-not $title) { Start-Sleep -Seconds 8
            $proc = Get-Process -Id $p.Id -EA SilentlyContinue; $title = [string]$proc.MainWindowTitle }
        $alive = $null -ne $proc
    }
    $bytes = if (Test-Path $err) { (Get-Item $err).Length } else { 0 }
    $note = if ($alive -and $title) { 'PASS launch + window + liveness' }
            elseif ($alive) { 'PARTIAL process alive, no window handle yet' }
            else { 'FAIL process exited' }
    $results.Add([pscustomobject]@{ build=$img.build; hash=$h; result=$note;
        window=$title; pid=$p.Id; stderr_bytes=$bytes; fixture=$fx; path=$img.path })
    Write-Host ("{0,-4} {1}  {2}  window='{3}'  stderr={4}B" -f $img.build, $h, $note, $title, $bytes)

    Stop-Process -Id $p.Id -Force -EA SilentlyContinue
    Get-Process paige-desktop -EA SilentlyContinue | Stop-Process -Force -EA SilentlyContinue
    Start-Sleep -Seconds 3
}

# Restore env for this shell and verify the owner's store is bit-identical.
foreach ($v in 'PAIGE_OFFLINE_FIXTURE','PAIGE_TEST_CONFIG_DIR','APPDATA','LOCALAPPDATA','USERPROFILE','WEBVIEW2_USER_DATA_FOLDER') {
    Remove-Item "env:$v" -EA SilentlyContinue
}
$after = Snap-Store
$drift = @()
foreach ($k in $before.Keys) { if ($after[$k] -ne $before[$k]) { $drift += $k } }
Write-Host ""
Write-Host "owner store drift: $(if ($drift.Count) { $drift -join ', ' } else { 'NONE - store untouched' })"

[pscustomobject]@{
    tested_utc   = (Get-Date).ToUniversalTime().ToString('u')
    method       = 'strict fixture isolation (PAIGE_OFFLINE_FIXTURE); launch + window + 22s liveness'
    scope_note   = 'Rollback readiness only. Not a functional acceptance of older builds, and not a T3 customer outcome.'
    mainline_now = (Get-FileHash $live).Hash.Substring(0,16)
    store_drift  = $drift
    results      = $results
} | ConvertTo-Json -Depth 5 | Set-Content $out -Encoding UTF8
Write-Host "record: $out"
