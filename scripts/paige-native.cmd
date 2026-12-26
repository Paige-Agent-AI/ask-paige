@echo off
rem PAIGE Native runtime launcher - Customer Zero Essential Intelligence lane
rem Idempotent: if the Magnitude inference API already answers on loopback, does nothing.
rem Safe defaults: loopback-only serving, pinned version installed via approved installer.
setlocal
set "MAG=%LOCALAPPDATA%\Programs\Magnitude CLI\magnitude.exe"
if not exist "%MAG%" (
  echo PAIGE Native runtime not installed. Contact Research - lane disabled.
  exit /b 1
)
powershell -NoProfile -Command "try { (Invoke-WebRequest -Uri 'http://127.0.0.1:10100/inference/v1/models' -UseBasicParsing -TimeoutSec 5) | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  echo PAIGE Native runtime: already running and healthy.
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
powershell -NoProfile -Command "try { (Invoke-WebRequest -Uri 'http://127.0.0.1:10100/inference/v1/models' -UseBasicParsing -TimeoutSec 3) | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  echo PAIGE Native runtime: ready on http://127.0.0.1:10100 (loopback only).
  exit /b 0
)
goto wait
