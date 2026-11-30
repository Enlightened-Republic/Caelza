@echo off
rem Start menu "Caelza": starts the agent if it is not running, then opens the dashboard.
rem The first run is Cael's setup in the browser: until an agent exists the dashboard
rem lands on /setup (two doors, a provider wheel, a model wheel, one key box), and the
rem pairing screen before it shows its code already filled in, so pairing is one click.
rem No console wizard: the agent's own window stays minimised in the taskbar.
rem After Update now the installer runs this with /updated: the dashboard tab that asked for
rem the update reloads itself once Caelza is back, so no second tab is opened.
setlocal
set "HERE=%~dp0"
set "NOOPEN="
if /i "%~1"=="/updated" set "NOOPEN=1"
set "URL=http://127.0.0.1:42617"

rem The Mind (long-term memory), when mind\windows-install.ps1 put its launcher here:
rem started minimised before the agent unless its service already answers.
if exist "%HERE%caelza-mind.cmd" (
  curl.exe -s -f -o nul "http://127.0.0.1:18790/health" >nul 2>&1 || start "Caelza Mind" /min "%HERE%caelza-mind.cmd" serve
)

curl.exe -s -f -o nul "%URL%/health" >nul 2>&1 && goto open

start "Caelza agent" /min "%HERE%caelza.exe" daemon
set /a tries=0
:wait
curl.exe -s -f -o nul "%URL%/health" >nul 2>&1 && goto open
set /a tries+=1
if %tries% geq 30 goto slow
timeout /t 1 /nobreak >nul
goto wait

:slow
echo Caelza is taking a while to start. This window keeps waiting (up to two more minutes)
echo and opens the dashboard at %URL% as soon as it answers; the agent's own window is
echo minimised in the taskbar and says what it is doing.
:wait2
curl.exe -s -f -o nul "%URL%/health" >nul 2>&1 && goto open
set /a tries+=1
if %tries% geq 150 goto open
timeout /t 1 /nobreak >nul
goto wait2

:open
if not defined NOOPEN start "" "%URL%/"
endlocal
