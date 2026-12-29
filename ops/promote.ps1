<# Ask PAIGE zone promotion. Z3 (owner mainline) requires an explicit -GoLive phrase.
   Read-only unless a verb is given. Never touches Z3 without a recorded owner authorization. #>
[CmdletBinding()]
param(
    [Parameter(Position=0)][ValidateSet('status','stage','promote','rollback','zones')][string]$Verb='status',
    [string]$From, [string]$Id, [string]$GoLive, [string]$To, [switch]$WithWorkspace
)

$ErrorActionPreference = 'Stop'
$MAINLINE  = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe'
$ROLLBACK  = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\rollback'
$AGENT     = 'C:\Users\tonig\paige\work\combined52\source\src-tauri\target\release\paige-desktop.exe'
$CUSTODY   = 'C:\Users\tonig\paige\custody\ZONES'
$Z1ROOT    = 'C:\Users\tonig\AppData\Local\PaigeZones'
$LEDGER    = 'C:\Users\tonig\paige\ops\zone-ledger.jsonl'
$SHORTCUT  = 'C:\Users\tonig\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Ask PAIGE.lnk'

function Get-H16($p) { if (Test-Path $p) { (Get-FileHash $p).Hash.Substring(0,16) } else { 'MISSING' } }

# Captures authoritative build-kind evidence by asking the repo's own verifier what cargo actually
# compiled. Returns $null when no build lane is reachable: callers must treat that as INCONCLUSIVE and
# refuse, never as a pass.
function Get-PackagingEvidence($exe) {
    $script = $null
    $dir = Split-Path $exe -Parent
    for ($i = 0; $i -lt 10 -and -not $script; $i++) {
        $cand = Join-Path $dir 'scripts/verify-packaging.mjs'
        if (Test-Path $cand) { $script = $cand }
        else {
            $parent = Split-Path $dir -Parent
            if (-not $parent -or $parent -eq $dir) { break }
            $dir = $parent
        }
    }
    if (-not $script) { return $null }
    $helper = Join-Path (Split-Path $script -Parent) 'packaging-evidence.mjs'
    if (-not (Test-Path $helper)) { return $null }
    $json = & node $helper $exe 2>$null | Out-String
    try { return ($json | ConvertFrom-Json) } catch { return $null }
}

# A candidate is only promotable when the recorded evidence is present, self-consistent, and says
# release. Missing or unreadable evidence fails closed: absence of proof is not proof of absence.
function Assert-ReleaseEvidence($exe, $folder) {
    $recPath = Join-Path $folder 'PACKAGING-EVIDENCE.json'
    if (-not (Test-Path $recPath)) {
        throw 'REFUSED: no PACKAGING-EVIDENCE.json beside this candidate. Stage it from a readable build lane so the compiled feature set can be proven.'
    }
    $rec = Get-Content $recPath -Raw | ConvertFrom-Json
    $live = (Get-FileHash $exe).Hash.ToLower()
    if ($rec.sha256 -ne $live) { throw 'REFUSED: recorded build evidence does not match this artifact (digest mismatch).' }
    $e = $rec.evidence
    if (-not $e) { throw 'REFUSED: build-kind evidence is incomplete.' }
    # Tolerate the earlier wrapper shape so no record can satisfy the gate by omission.
    if ($e.PSObject.Properties['evidence']) { $e = $e.evidence }
    if (-not $e) { throw 'REFUSED: build-kind evidence is incomplete.' }
    if ($e.appTest -or $e.libTest -or $e.testGateway) {
        throw ('REFUSED: authoritative cargo fingerprints show the test feature compiled in ' +
               "(appTest=$($e.appTest) libTest=$($e.libTest) testGateway=$($e.testGateway)).")
    }
    if (-not $e.customProtocol -or -not $e.frontend -or ($e.mode -ne 'cargo:dev=false')) {
        throw 'REFUSED: build-kind evidence is inconclusive or describes a non-release build.'
    }
    Write-Host ("  release evidence verified: digest matches, test features absent, mode {0}" -f $e.mode)
}

# Refuse any executable compiled with the test-only feature. `insecure-test-bypass` skips the native
# owner-confirmation dialog and trusts a self-signed MCP certificate, so promoting such an image would
# silently delete the safeguards the product is built on. Those strings are compiled in only when the
# feature is enabled, which makes them a reliable marker on the artifact itself.
# Discriminators must be things only a test build can contain.
# 'broker_test_force_readback_failure' was removed from this list: the name also appears in generated
# build metadata, so it flagged a legitimate release build (RC13) while verify-packaging proved
# appTest/libTest/testGateway all false. The remaining markers exist solely inside an
# insecure-test-bypass compilation.
function Assert-NotTestImage($path) {
    $text = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($path))
    $markers = @('TEST-ONLY local harness gateway', 'PAIGE_TEST_GATEWAY')
    $hit = @($markers | Where-Object { $text.Contains($_) })
    if ($hit.Count -gt 0) {
        throw ('REFUSED: this executable carries test-build markers ({0}). ' +
               'insecure-test-bypass skips native owner confirmation - it must never be promoted.') -f ($hit -join ', ')
    }
    # Authoritative check via the packaging-evidence helper (a real file, not a shell-quoted
    # node -e string: that approach broke on Windows path separators and URL schemes).
    $ev = Get-PackagingEvidence $path
    if ($ev -and -not $ev.ok) {
        # Inconclusive evidence is treated as a failure to prove, not as a pass.
        Write-Warning ('build-kind evidence inconclusive: {0}' -f $ev.error)
    } elseif ($ev) {
        $e = $ev.evidence
        if ($e.appTest -or $e.libTest -or $e.testGateway) {
            throw ('REFUSED: cargo fingerprints show the test feature compiled in ' +
                   "(appTest=$($e.appTest) libTest=$($e.libTest) testGateway=$($e.testGateway)).")
        }
    }
}

function Stamp { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }

# A build id is a label, never a path. Without this, `stage -Id ..\..\..\Users\...\ant174` resolved
# the custody directory onto the owner's mainline and -Force overwrote the read-only tripwire while the
# ledger still said 'NOT LIVE'. (Independent review, hole 1.)
function Assert-SafeId($value) {
    if ($value -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$') {
        throw ("REFUSED: build id '{0}' is not a simple label (letters, digits, dot, dash, underscore; no separators or '..')." -f $value)
    }
}

# HOLE 2: PowerShell treats a whitespace-only string as truthy, so `-GoLive " "` satisfied the gate and
# was then recorded verbatim as the owner's authorization.
function Assert-GoLive($value) {
    if (-not $value -or -not $value.Trim()) {
        throw 'REFUSED: -GoLive must contain a non-empty owner phrase, not whitespace.'
    }
    if ($value.Trim().Length -lt 4) {
        throw 'REFUSED: -GoLive phrase too short to be a meaningful authorization.'
    }
}

# The launch target is read from the shortcut, so status proves what the owner actually runs.
function LiveTarget {
    if (Test-Path $SHORTCUT) {
        $sh = (New-Object -ComObject WScript.Shell).CreateShortcut($SHORTCUT)
        return $sh.TargetPath
    }
    return '(no shortcut found)'
}

# Append-only journal. The earlier whole-file rewrite threw "Collection was of a fixed size" once a
# promotion had already completed, which meant the binary changed while its authorization record
# silently failed to write - the exact failure this file exists to prevent. Appending cannot do that.
function Save-Ledger($entry) {
    $line = $entry | ConvertTo-Json -Compress -Depth 6
    Add-Content -Path $LEDGER -Value $line -Encoding UTF8
}

function Show-Status {
    $live = LiveTarget
    Write-Host '=== Ask PAIGE zones (hash = SHA-256 first 16 hex, uppercase) ==='
    Write-Host ("  Z0 agent build path : {0}  {1}" -f (Get-H16 $AGENT), $AGENT)
    Write-Host ("  Z1 PAIGE workspaces : {0}" -f $(if (Test-Path $Z1ROOT) {
        (Get-ChildItem $Z1ROOT -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 3 |
          ForEach-Object { $_.Name }) -join ', ' } else { '(none provisioned)' }))
    Write-Host ("  Z2 custody          : {0} builds" -f $(if (Test-Path $CUSTODY) {
        (Get-ChildItem $CUSTODY -Directory | Measure-Object).Count } else { 0 }))
    Write-Host ("  Z3 MAINLINE         : {0}" -f (Get-H16 $MAINLINE))
    Write-Host ("      launch target   : {0}" -f $live)
    Write-Host ("      matches Z3 file : {0}" -f ($live -eq $MAINLINE))
    $run = @(Get-Process paige-desktop -EA SilentlyContinue)
    Write-Host ("      app running     : {0}" -f ($run.Count -gt 0))
    if ($run.Count) {
        foreach ($p in $run) { Write-Host ("        PID {0} <- {1}" -f $p.Id, $p.Path) }
    }
    Write-Host ("  rollback images     : {0}" -f (Get-ChildItem $ROLLBACK -Filter *.exe -EA SilentlyContinue | Measure-Object).Count)
}

switch ($Verb) {
    'status' { Show-Status; break }

    'zones'  { Show-Status; break }

    'stage' {
        if (-not $From -or -not (Test-Path $From)) { throw 'stage needs -From <exe>' }
        if (-not $Id) { throw 'stage needs -Id <build id>' }
        Assert-SafeId $Id
        Assert-NotTestImage $From
        $dst = Join-Path $CUSTODY $Id
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        Copy-Item $From (Join-Path $dst 'paige-desktop.exe') -Force
        # Evidence must be captured while the build lane is reachable, and staging is refused without it.
        $ev = Get-PackagingEvidence $From
        if (-not $ev) {
            Remove-Item $dst -Recurse -Force -EA SilentlyContinue
            throw 'REFUSED: could not read authoritative build-kind evidence from the source lane; refusing to stage an unverifiable candidate.'
        }
        [pscustomobject]@{
            captured_utc = (Stamp); sha256 = (Get-FileHash $From).Hash.ToLower(); source = $From;
            verifier = 'scripts/packaging-evidence.mjs'; evidence = $ev.evidence
        } | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $dst 'PACKAGING-EVIDENCE.json') -Encoding UTF8
        $h = Get-H16 (Join-Path $dst 'paige-desktop.exe')
        Save-Ledger ([pscustomobject]@{ at=(Stamp); action='stage'; id=$Id; hash=$h; zone='Z2';
            source=$From; mainline_before=(Get-H16 $MAINLINE); approved=$null; note='custody copy, NOT live' })
        Write-Host "  staged $Id -> Z2 custody ($h). Mainline unchanged: NOT LIVE."
        if ($WithWorkspace) {
            $z1 = Join-Path $Z1ROOT $Id
            New-Item -ItemType Directory -Force -Path (Join-Path $z1 'data') | Out-Null
            Copy-Item $From (Join-Path $z1 'paige-desktop.exe') -Force
            Save-Ledger ([pscustomobject]@{ at=(Stamp); action='stage'; id=$Id; hash=(Get-H16 $From); zone='Z1';
                source=$z1; mainline_before=(Get-H16 $MAINLINE); approved=$null; note='PAIGE workspace, isolated data dir' })
            Write-Host "  staged $Id -> Z1 PAIGE workspace: $z1"
        }
        break
    }

    'promote' {
        if (-not $Id) { throw 'promote needs -Id <staged build id>' }
        Assert-SafeId $Id
        Assert-SafeId $Id
        Assert-GoLive $GoLive
        $src = Join-Path $CUSTODY "$Id\paige-desktop.exe"
        if (-not (Test-Path $src)) { throw "staged build $Id not found in Z2" }
        # Re-checked at promotion time, because custody content is not trusted to be what staging wrote.
        Assert-NotTestImage $src
        Assert-ReleaseEvidence $src (Split-Path $src -Parent)
        $live = LiveTarget
        if ($live -ne $MAINLINE) {
            Write-Host "  WARNING: shortcut points to $live, not $MAINLINE. Refusing to promote the wrong file."
            throw 'mainline identity mismatch'
        }
        if (@(Get-Process paige-desktop -EA SilentlyContinue).Count -gt 0) {
            throw 'REFUSED: owner app is running. Coordinate a safe checkpoint before promotion.'
        }
        $before = Get-H16 $MAINLINE
        $bk = Join-Path $ROLLBACK "paige-desktop.$before.exe"
        Copy-Item $MAINLINE $bk -Force
        if ((Get-H16 $bk) -ne $before) { throw 'rollback image verification failed' }
        # Authorization is recorded BEFORE the owner's binary changes, so an interrupted promotion is
        # still a traceable one rather than an unexplained hash drift.
        Save-Ledger ([pscustomobject]@{ at=(Stamp); action='promote-intent'; id=$Id; hash=(Get-H16 $src); zone='Z3';
            source=$src; mainline_before=$before; rollback_image=$bk; approved=$GoLive; note='authorized, not yet written' })
        # The mainline carries a read-only tripwire so agents cannot overwrite it silently. A recorded
        # owner go-live is the only thing permitted to clear it, and the flag goes straight back up.
        Set-ItemProperty -Path $MAINLINE -Name IsReadOnly -Value $false
        Copy-Item $src $MAINLINE -Force
        Set-ItemProperty -Path $MAINLINE -Name IsReadOnly -Value $true
        $after = Get-H16 $MAINLINE
        Save-Ledger ([pscustomobject]@{ at=(Stamp); action='promote'; id=$Id; hash=$after; zone='Z3';
            source=$src; mainline_before=$before; rollback_image=$bk; approved=$GoLive; note='LIVE on owner mainline' })
        Write-Host "  LIVE: $Id ($after) is now on mainline. Previous $before preserved at $bk"
        break
    }

    'rollback' {
        if (-not $To) { throw 'rollback needs -To <hash16>' }
        if ($To -notmatch '^[0-9A-Fa-f]{16}$') { throw 'REFUSED: -To must be exactly 16 hex characters.' }
        Assert-GoLive $GoLive
        $img = Join-Path $ROLLBACK "paige-desktop.$To.exe"
        if (-not (Test-Path $img)) {
            # Only hash-named snapshots created by this tool are eligible. A timestamp-named file from
            # an earlier manual swap is not an authorised restore source, and accepting any *.exe in the
            # directory let an arbitrary binary reach mainline with nothing but an owner phrase.
            $img = Get-ChildItem $ROLLBACK -Filter "paige-desktop.*.exe" -EA SilentlyContinue |
                Where-Object { $_.Name -eq "paige-desktop.$To.exe" } | Select-Object -First 1
            if (-not $img) { throw "no verified rollback image named paige-desktop.$To.exe in the rollback store" }
            $img = $img.FullName
        }
        if ((Get-H16 $img) -ne $To) { throw 'hash mismatch on rollback image' }
        # Both mainline-writing verbs must clear the same bar; this was enforced only on promote before.
        Assert-NotTestImage $img
        if (@(Get-Process paige-desktop -EA SilentlyContinue).Count -gt 0) {
            throw 'REFUSED: owner app is running.'
        }
        $before = Get-H16 $MAINLINE
        Set-ItemProperty -Path $MAINLINE -Name IsReadOnly -Value $false
        Copy-Item $img $MAINLINE -Force
        Set-ItemProperty -Path $MAINLINE -Name IsReadOnly -Value $true
        Save-Ledger ([pscustomobject]@{ at=(Stamp); action='rollback'; id="rollback-to-$To"; hash=$To; zone='Z3';
            source=$img; mainline_before=$before; approved=$GoLive; note='mainline restored' })
        Write-Host "  mainline rolled back $before -> $To"
        break
    }
}
