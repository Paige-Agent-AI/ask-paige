@echo off
rem PAIGE Native runtime launcher - Customer Zero Essential Intelligence lane
rem Idempotent: verifies the baseline artifact identity (not just any 200) before reporting healthy.
rem Safe defaults: loopback serving per Magnitude config; pinned-version installed via approved installer.
setlocal
set "MAG=%LOCALAPPDATA%\Programs\Magnitude CLI\magnitude.exe"
if not exist "%MAG%" (
  echo PAIGE Native runtime not installed. Contact Research - lane disabled.
  exit /b 1
)
powershell -NoProfile -Command "$ok=$false; try { $ok = ((Invoke-WebRequest -Uri 'http://127.0.0.1:10100/inference/v1/models' -UseBasicParsing -TimeoutSec 5).Content -match 'Qwen3.5-0.8B-Q4_K_M') } catch {}; exit ([int](-not $ok))"
if %errorlevel%==0 (
  powershell -NoProfile -Command "$c = $null; try { $c = Get-Content '%USERPROFILE%\.magnitude\config.json' -Raw -ErrorAction SilentlyContinue } catch {}; if ($c -match '\""enabled\""\\s*:\\s*true' -and $c -notmatch '\""bind\""\\s*:\\s*\""127.0.0.1\""' ) { exit 1 } else { exit 0 }"
if errorlevel 1 echo WARNING: Magnitude config enables network binding - verify this is intended.
echo PAIGE Native runtime: ready and identity-verified on http://127.0.0.1:10100.
  exit /b 0
)
start "PAIGE Native" /min cmd /c ""%MAG%" serve"
echo Starting PAIGE Native runtime...
set TRIES=0
:wait
set /a TRIES+=1
if %TRIES% GTR 40 (
  echo PAIGE Native runtime failed to become ready in 120s. See %USERPROFILE%\.magnitude\logs
  exit /b 1
)
timeout /t 3 /nobreak >nul
powershell -NoProfile -Command "$ok=$false; try { $ok = ((Invoke-WebRequest -Uri 'http://127.0.0.1:10100/inference/v1/models' -UseBasicParsing -TimeoutSec 3).Content -match 'Qwen3.5-0.8B-Q4_K_M') } catch {}; exit ([int](-not $ok))"
if %errorlevel%==0 (
  powershell -NoProfile -Command "$c = $null; try { $c = Get-Content '%USERPROFILE%\.magnitude\config.json' -Raw -ErrorAction SilentlyContinue } catch {}; if ($c -match '\""enabled\""\\s*:\\s*true' -and $c -notmatch '\""bind\""\\s*:\\s*\""127.0.0.1\""' ) { exit 1 } else { exit 0 }"
if errorlevel 1 echo WARNING: Magnitude config enables network binding - verify this is intended.
echo PAIGE Native runtime: ready and identity-verified on http://127.0.0.1:10100.
  exit /b 0
)
goto wait
