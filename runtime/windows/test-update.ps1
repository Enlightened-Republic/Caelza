# CI (windows-latest, Inno Setup on the runner): caelza.iss compiles, and a silent
# update over an install behaves the way Update now relies on (api_update.rs):
#   - the newer Setup replaces the program files in place (same AppId, same folder);
#   - files Setup does not ship (the Mind's folder, caelza-mind.cmd, anything the user
#     put there) stay;
#   - /RELAUNCH=1 starts Caelza again through caelza-launch.cmd /updated, and a plain
#     silent install does not.
# A stand-in caelza.exe (hostname.exe) is installed; nothing real runs.
$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
$work = Join-Path ([IO.Path]::GetTempPath()) ("caelza-iss-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $work | Out-Null

# What the relaunch leaves running (the launcher, and the Mind stand-in it starts with
# start, i.e. cmd /K): anything whose command line points into the install folder.
function Stop-Leftovers {
    $dir = Join-Path $env:LOCALAPPDATA 'Caelza'
    Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like "*$dir*" } |
        ForEach-Object { Write-Host "  stopping leftover $($_.Name) $($_.ProcessId)"; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Fail($msg) { Write-Host "FAIL: $msg"; Stop-Leftovers; exit 1 }

# Setup itself, not its children: Start-Process -Wait also waits for everything the
# relaunch starts (the launcher polling for a gateway the stand-in never starts, the Mind
# window), which is what hung this job until the 20-minute timeout.
function Run-Setup($exe, [string[]]$arguments, $log) {
    Write-Host "running $exe $($arguments -join ' ')"
    $p = Start-Process -FilePath $exe -ArgumentList $arguments -PassThru
    if (-not $p.WaitForExit(180000)) {
        if (Test-Path $log) { Get-Content $log -Tail 30 | ForEach-Object { Write-Host "  log: $_" } }
        $p.Kill(); Fail "$exe did not finish in 3 minutes"
    }
    Write-Host "  exit $($p.ExitCode)"
    return $p.ExitCode
}

foreach ($v in '0.0.1', '0.0.2') {
    $stage = Join-Path $work "stage-$v"
    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    Copy-Item "$env:SystemRoot\System32\hostname.exe" (Join-Path $stage 'caelza.exe')
    "build $v" | Set-Content -Encoding ascii (Join-Path $stage 'VERSION.txt')
    Write-Host "compiling Setup $v"
    & $iscc /Q "/DAppVersion=$v" "/DSourceDir=$stage" "/DOutDir=$work\out-$v" (Join-Path $repo 'runtime\windows\caelza.iss')
    if ($LASTEXITCODE -ne 0) { Fail "ISCC $v exited $LASTEXITCODE" }
}

$app = Join-Path $env:LOCALAPPDATA 'Caelza'
$silent = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS')

# 1. The first install, silent, no relaunch asked.
$log1 = Join-Path $work 'install-1.log'
if ((Run-Setup (Join-Path $work 'out-0.0.1\Caelza-Setup.exe') ($silent + "/LOG=`"$log1`"") $log1) -ne 0) { Fail 'first install failed' }
if ((Get-Content (Join-Path $app 'VERSION.txt')) -ne 'build 0.0.1') { Fail 'first install did not put 0.0.1 in place' }
if (-not (Get-ChildItem $app -Filter 'unins*.exe')) { Fail 'no uninstaller beside caelza.exe (api_update.rs looks for it)' }
if (Select-String -Path $log1 -Pattern '/updated' -SimpleMatch -Quiet) { Fail 'a silent install without /RELAUNCH=1 started Caelza' }

# 2. What Setup does not ship: the Mind, its launcher, a file of the user's.
New-Item -ItemType Directory -Force -Path (Join-Path $app 'mind') | Out-Null
'mind data' | Set-Content -Encoding ascii (Join-Path $app 'mind\keep.txt')
# The launcher starts this with start (cmd /K), so the stand-in has to exit by itself.
@('@echo off', 'exit') | Set-Content -Encoding ascii (Join-Path $app 'caelza-mind.cmd')

# 3. The update, the way Update now runs it.
$log2 = Join-Path $work 'install-2.log'
if ((Run-Setup (Join-Path $work 'out-0.0.2\Caelza-Setup.exe') ($silent + '/RELAUNCH=1' + "/LOG=`"$log2`"") $log2) -ne 0) { Fail 'the update failed' }
if ((Get-Content (Join-Path $app 'VERSION.txt')) -ne 'build 0.0.2') { Fail 'the update did not replace the program files' }
if ((Get-Content (Join-Path $app 'mind\keep.txt')) -ne 'mind data') { Fail 'the update touched the Mind folder' }
if (-not (Test-Path (Join-Path $app 'caelza-mind.cmd'))) { Fail 'the update removed caelza-mind.cmd' }
if (-not (Select-String -Path $log2 -Pattern 'caelza-launch.cmd' -SimpleMatch -Quiet)) { Fail 'the update with /RELAUNCH=1 did not start Caelza again' }
if (-not (Select-String -Path $log2 -Pattern '/updated' -SimpleMatch -Quiet)) { Fail 'the relaunch did not pass /updated' }
if (@(Get-ChildItem $app -Filter 'unins*.exe').Count -ne 1) { Fail 'the update left a second uninstaller (a second install?)' }

Write-Host "--- update log, the Run entries"
Select-String -Path $log2 -Pattern 'Run entry|Filename:|Parameters:' | ForEach-Object { $_.Line }
# The relaunched launcher is still waiting for a gateway; it is not part of the test.
Stop-Leftovers
Write-Host 'OK: caelza.iss compiles; a silent update replaces the program files, keeps the rest, and relaunches only when asked.'
exit 0
