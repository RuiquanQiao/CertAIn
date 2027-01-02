# Rebuild CertAIn and update the installed copy.
#
#   npm run app:update
#
# Order matters and every step stops the run on failure, so a broken build
# never touches the installed app and nothing is installed without a verified
# backup first:
#   1. build the NSIS installer          (fail -> installed app untouched)
#   2. close the running app gracefully   (won't close -> abort, never force-kill:
#                                          an in-flight IndexedDB write could be lost)
#   3. save the libraries to their private git repository (scripts/save-libraries.ps1);
#      if the remote does not hold everything, copy the raw database and verify hashes
#   4. silent per-user install over the old version (data folder is untouched by it)
#   5. reopen the app if it was open before
#   6. keep the newest 5 raw copies, delete older ones (scripts/prune-backups.ps1)
#
# The installed app's data lives in the WebView2 origin http://tauri.localhost,
# i.e. %LOCALAPPDATA%\ai.certain.app\EBWebView\Default\IndexedDB\http_tauri.localhost_0...
# Reinstalling keeps it. See CLAUDE.md "桌面版 = 用户的真实数据".
#
# The installer and the relaunch are started through WMI (Win32_Process.Create), NOT
# Start-Process. This script usually runs inside the Claude desktop app, which is an
# MSIX package: anything it spawns inherits its file virtualization, and a NEW folder
# under AppData silently lands in ...\Packages\Claude_*\LocalCache\Local\ instead of
# the real AppData (that is how the 2026-09-25 install ended up there). A process
# created by WMI runs outside the package, so it writes the real paths.

$ErrorActionPreference = 'Stop'
$root      = Split-Path -Parent $PSScriptRoot
$installed = Join-Path $env:LOCALAPPDATA 'CertAIn\app.exe'
$profile_  = Join-Path $env:LOCALAPPDATA 'ai.certain.app\EBWebView\Default'
$runStart  = Get-Date
$stamp     = $runStart.ToString('yyyy-MM-dd_HHmmss')

function Step($msg) { Write-Host "[app:update] $msg" -ForegroundColor Cyan }

# Start a process outside any MSIX container and optionally wait for it.
function Start-Unpackaged([string]$cmdLine, [switch]$Wait) {
  $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine }
  if ($r.ReturnValue -ne 0) { throw "Win32_Process.Create failed ($($r.ReturnValue)): $cmdLine" }
  if ($Wait) {
    $deadline = (Get-Date).AddMinutes(5)
    while (Get-Process -Id $r.ProcessId -ErrorAction SilentlyContinue) {
      if ((Get-Date) -gt $deadline) { throw "timed out waiting for: $cmdLine" }
      Start-Sleep -Milliseconds 500
    }
  }
  $r.ProcessId
}

# Closing and reopening a window would throw the user out of a game. Checked before
# the build and again right before the window is touched.
function Assert-NoGame {
  $probe = Join-Path $env:USERPROFILE '.claude\scripts\game_running.ps1'
  if (-not (Test-Path $probe)) { return }
  $why = powershell -NoProfile -ExecutionPolicy Bypass -File $probe
  if ($LASTEXITCODE -eq 1) { throw "a game is running - installed app NOT touched: $why" }
}
Assert-NoGame

# ── 1. build ────────────────────────────────────────────────────────────────
Step 'building installer (nsis only)...'
Push-Location $root
try {
  # The compiler takes every core: below whatever the user is doing. The installer and
  # the app are started through WMI, so they do not take this over.
  (Get-Process -Id $PID).PriorityClass = 'BelowNormal'
  npx tauri build --bundles nsis
  (Get-Process -Id $PID).PriorityClass = 'Normal'
  if ($LASTEXITCODE -ne 0) { throw "build failed (exit $LASTEXITCODE) - installed app NOT touched" }
} finally { Pop-Location }
$setup = Get-ChildItem (Join-Path $root 'src-tauri\target\release\bundle\nsis') -Filter '*-setup.exe' |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $setup) { throw 'no *-setup.exe produced' }
Step "installer: $($setup.Name)"

# ── 2. close the running app ────────────────────────────────────────────────
# Match any installed copy (a stray one inside a package folder included), never the
# tauri:dev build in src-tauri\target.
function Get-Running { @(Get-Process app -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*\CertAIn\app.exe' }) }
$wasRunning = $false
# Never in front of the user: while CertAIn is the window in use, wait.
Add-Type -Namespace CertAIn -Name Front -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
'@
# It may be opened again from the desktop while the libraries are being saved: then
# the database is in use and what was copied is not whole, so all of it is done again.
foreach ($round in 1..3) {
Assert-NoGame
$running = Get-Running
if (@($running | Where-Object { $_.MainWindowHandle -ne 0 }).Count) { $wasRunning = $true }
$until = (Get-Date).AddMinutes(8)
while ($running) {
  $front = [uint32]0
  [void][CertAIn.Front]::GetWindowThreadProcessId([CertAIn.Front]::GetForegroundWindow(), [ref]$front)
  if ($running.Id -notcontains $front) { break }
  if ((Get-Date) -gt $until) { throw 'CertAIn is in use - nothing installed; run again later' }
  Start-Sleep -Seconds 2
}
# A change reaches the library folder within 15 s (src/lib/library/sync.ts).
if ($running) { Start-Sleep -Seconds 16; Assert-NoGame }
foreach ($p in $running) {
  Step "closing CertAIn (pid $($p.Id))..."
  [void]$p.CloseMainWindow()
  if (-not $p.WaitForExit(45000)) {
    # Seen 2026-12-29: window and WebView2 gone, app.exe still there. The database is
    # held by WebView2 alone, so with that gone the shell can be ended. Otherwise: abort.
    $p.Refresh()
    $web = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.ParentProcessId -eq $p.Id })
    if ($p.MainWindowHandle -ne 0 -or $web.Count) { throw 'CertAIn did not close within 45s - aborting, nothing installed' }
    Step 'window and database are closed; ending the leftover process'
    Stop-Process -Id $p.Id -Force
    [void]$p.WaitForExit(5000)
  }
}
# its WebView2 helpers hold the LevelDB files; wait until they are gone too
$deadline = (Get-Date).AddSeconds(15)
while (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match 'ai\.certain\.app' }) {
  if ((Get-Date) -gt $deadline) { throw 'WebView2 processes of CertAIn still alive - aborting, nothing installed' }
  Start-Sleep -Milliseconds 500
}

# ── 3. backup ───────────────────────────────────────────────────────────────
# The history of the libraries is the backup. A raw copy is taken only when that
# history is not safely on the remote, or the folder is behind the database (its
# saving had failed: the database was written to long after the folder was).
$libraries = Join-Path (Split-Path -Parent $root) 'certain-data'
$history = & (Join-Path $PSScriptRoot 'save-libraries.ps1') -Dir $libraries | Select-Object -Last 1
$folderAt = (Get-ChildItem "$libraries\*\library.json" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime
$dbAt = (Get-ChildItem (Join-Path $profile_ 'IndexedDB\http_tauri.localhost_0.indexeddb.leveldb') -Filter '*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime
if ($history -eq 'saved' -and (-not $folderAt -or $dbAt -gt $folderAt.AddMinutes(2))) { $history = "folder last saved $folderAt, database $dbAt" }
$raw = $history -ne 'saved'
Step "libraries: $history"
if ($raw) {
try {
# A user's data never lives in the source folder. CERTAIN_BACKUP_DIR, or beside it.
$backups = $env:CERTAIN_BACKUP_DIR
if (-not $backups) { $backups = Join-Path (Split-Path -Parent $root) 'certain-data\backups' }
$dest = Join-Path $backups $stamp
$items = @(
  @{ src = Join-Path $profile_ 'IndexedDB\http_tauri.localhost_0.indexeddb.leveldb'; dst = 'IndexedDB' },
  @{ src = Join-Path $profile_ 'Local Storage\leveldb';                              dst = 'Local Storage' }
)
if (-not (Test-Path $items[0].src)) { throw "installed app's database not found at $($items[0].src) - aborting" }
foreach ($it in $items) {
  if (-not (Test-Path $it.src)) { continue }
  $to = Join-Path $dest $it.dst
  New-Item -ItemType Directory -Force $to | Out-Null
  Copy-Item $it.src $to -Recurse
  $copied = Join-Path $to (Split-Path $it.src -Leaf)
  foreach ($f in Get-ChildItem $it.src -File) {
    if ((Get-FileHash $f.FullName).Hash -ne (Get-FileHash (Join-Path $copied $f.Name)).Hash) { throw "backup hash mismatch on $($f.Name) - aborting" }
  }
}
Step "raw copy verified: $dest"
} catch {
  if (-not (Get-Running)) { throw }
  # Only what this run has just begun to copy.
  if ($dest -and (Split-Path $dest -Leaf) -eq $stamp -and (Test-Path $dest)) { Remove-Item $dest -Recurse -Force }
}
}
if (-not (Get-Running)) { break }
if ($round -eq 3) { throw 'CertAIn keeps being opened - nothing installed; run again later' }
Step 'CertAIn was opened again; waiting until it is not in use'
}

# ── 4. install ──────────────────────────────────────────────────────────────
# A silent install skips a file that is in use and reports nothing (2026-12-29:
# app.exe was still held just after the app had closed). Wait until it is free.
function Wait-Free([string]$file) {
  $deadline = (Get-Date).AddSeconds(30)
  while (Test-Path $file) {
    try { [IO.File]::Open($file, 'Open', 'ReadWrite', 'None').Close(); return } catch {
      if ((Get-Date) -gt $deadline) { Write-Warning "$file is still in use"; return }
      Start-Sleep -Milliseconds 500
    }
  }
}
Step 'installing...'
foreach ($try in 1, 2) {
  Wait-Free $installed
  [void](Start-Unpackaged "`"$($setup.FullName)`" /S" -Wait)
  if ((Test-Path $installed) -and (Get-Item $installed).LastWriteTime -ge $runStart) { break }
}
# NSIS keeps the source file's mtime, and tauri re-patches target\release\app.exe on
# every build (and again AFTER bundling, so a hash compare against it never matches).
# An installed exe stamped during this run is therefore proof the new build landed.
if (-not (Test-Path $installed) -or (Get-Item $installed).LastWriteTime -lt $runStart) {
  if ($wasRunning -and (Test-Path $installed)) { [void](Start-Unpackaged "`"$installed`""); Step 'reopened the version that was there' }
  throw "install did not update $installed"
}

# ── 5. reopen ───────────────────────────────────────────────────────────────
if ($wasRunning) { [void](Start-Unpackaged "`"$installed`""); Step 'reopened CertAIn' }
# ── 6. prune old backups ────────────────────────────────────────────────────
# Last, so it only ever runs once the new version is in and its backup verified.
# A failure here is not a failed update.
try { if ($raw) { & (Join-Path $PSScriptRoot 'prune-backups.ps1') -Dir $backups -Keep 5 } }
catch { Write-Warning "old backups not pruned: $_" }
Step "done - installed $($setup.Name)"
