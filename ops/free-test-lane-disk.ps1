$src = 'C:\Users\tonig\paige\work\desktop-recovery\src-tauri\target'
$keep = 'C:\Users\tonig\paige\custody\DESKTOP-RECOVERY-TARGET-EVIDENCE-20261229'

if (-not (Test-Path $src)) { Write-Host "lane already absent"; exit 0 }

# Confirm it is the stale Dec-27 artifact and not something currently in use.
$exe = Join-Path $src 'release\paige-desktop.exe'
if (Test-Path $exe) {
    $h = (Get-FileHash $exe).Hash.Substring(0, 16)
    Write-Host "  exe in this lane: $h (BE1CEE6E9EC34258 = the superseded Dec 27 build)"
}
if (Get-Process paige-desktop -ErrorAction SilentlyContinue) {
    Write-Host "  ABORT: an app instance is running; do not remove a lane under use."
    exit 1
}

New-Item -ItemType Directory -Force -Path $keep | Out-Null
$moved = 0
Get-ChildItem $src -Recurse -Include *.log, *.json, *.txt -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Length -lt 8MB -and $_.FullName -notmatch 'release\\build|debug\\build' } |
    Select-Object -First 40 | ForEach-Object {
        Copy-Item $_.FullName -Destination (Join-Path $keep $_.Name) -Force
        $moved++
    }
Write-Host "  evidence files preserved: $moved -> $keep"

$before = [math]::Round((Get-PSDrive C).Free / 1GB, 2)
Remove-Item $src -Recurse -Force -ErrorAction SilentlyContinue
$after = [math]::Round((Get-PSDrive C).Free / 1GB, 2)
Write-Host ("  free before {0:N2} GB -> after {1:N2} GB" -f $before, $after)
