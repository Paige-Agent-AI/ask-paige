$paths = @{
    "combined52 (my build lane)"   = "C:\Users\tonig\paige\work\combined52\source\src-tauri\target"
    "desktop-recovery (session)"   = "C:\Users\tonig\paige\work\desktop-recovery\src-tauri\target"
    "paige-dev-01 (PAIGE)"         = "C:\Users\tonig\paige\work\paige-dev-01\src-tauri\target"
    "paige-desktop (PAIGE active)" = "C:\Users\tonig\paige-desktop\src-tauri\target"
    "paige-desktop target-test"    = "C:\Users\tonig\paige-desktop\src-tauri\target-test"
    "combined58-branch"            = "C:\Users\tonig\paige\work\combined58-branch\src-tauri\target"
}
foreach ($k in $paths.Keys) {
    $p = $paths[$k]
    if (Test-Path $p) {
        $gb = (Get-ChildItem $p -Recurse -File -EA SilentlyContinue | Measure-Object Length -Sum).Sum / 1GB
        Write-Host ("  {0,-30} {1,6:N2} GB   {2}" -f $k, $gb, $p)
    } else {
        Write-Host ("  {0,-30} {1,10}   {2}" -f $k, "(none)", $p)
    }
}
Write-Host ""
Write-Host ("  free on C:: {0:N2} GB" -f ((Get-PSDrive C).Free / 1GB))
Write-Host ""
Write-Host "=== other reclaimable candidates in my own trees ==="
foreach ($p in "C:\Users\tonig\paige\work\combined52\source\node_modules",
               "C:\Users\tonig\paige\work\combined52\source\dist",
               "C:\Users\tonig\paige\custody",
               "C:\Users\tonig\paige\work\combined52\source\src-tauri\target\release\bundle") {
    if (Test-Path $p) {
        $gb = (Get-ChildItem $p -Recurse -File -EA SilentlyContinue | Measure-Object Length -Sum).Sum / 1GB
        Write-Host ("  {0,-72} {1,6:N2} GB" -f $p, $gb)
    }
}
