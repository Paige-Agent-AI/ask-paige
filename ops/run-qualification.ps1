$root = 'C:\Users\tonig\paige\work\combined52\source'
Set-Location $root
$exe = Join-Path $root 'src-tauri\target-test\release\paige-desktop.exe'
$sha = (Get-FileHash $exe).Hash.ToLower()

$env:PAIGE_TEST_IMAGE_SHA256 = $sha
$env:PAIGE_EXE = $exe
$env:PAIGE_CONTINUATION_TEST_EXE = $exe
$env:PAIGE_JOURNEY_EXE = $exe
$env:PAIGE_JOURNEY_JSON = 'C:\Users\tonig\paige\custody\EXPERIENCE-JOURNEY-LATEST.json'

$results = [System.Collections.Generic.List[object]]::new()
$suites = 'test:ask:runtime', 'test:continuation:runtime', 'test:workspace:runtime',
          'test:broker:runtime', 'test:mcp:runtime', 'test:toolchain',
          'test:security', 'test:security:runtime'

foreach ($s in $suites) {
    $log = Join-Path $env:TEMP ('opencode\' + ($s -replace ':', '_') + '.log')
    & npm run $s *>&1 | Out-File -FilePath $log -Encoding utf8
    $code = $LASTEXITCODE
    $txt = Get-Content $log -Raw -ErrorAction SilentlyContinue
    $passedMatch = [regex]::Matches($txt, '(\d+)/(\d+)\s+\w+\s+checks? passed|(\d+)/(\d+)\s+passed')
    $summary = ''
    if ($passedMatch.Count) { $summary = $passedMatch[$passedMatch.Count - 1].Value }
    $failLines = (Get-Content $log -ErrorAction SilentlyContinue | Where-Object { $_ -match '^FAIL|Error:|HOLD' } | Select-Object -First 2) -join ' // '
    if ($failLines.Length -gt 150) { $failLines = $failLines.Substring(0, 150) }
    $results.Add([pscustomobject]@{ suite = $s; exit = $code; summary = $summary; firstFailures = $failLines })
    Write-Host ("{0,-30} exit={1} {2}" -f $s, $code, $summary)
    if ($failLines) { Write-Host ("      {0}" -f $failLines) }
}

$results | ConvertTo-Json -Depth 4 | Set-Content 'C:\Users\tonig\paige\ops\RC13-QUALIFICATION.json' -Encoding UTF8
Write-Host ""
Write-Host ("suites passing: {0}/{1}" -f (@($results | Where-Object { $_.exit -eq 0 }).Count), $results.Count)
